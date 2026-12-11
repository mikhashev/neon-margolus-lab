import benchmarkTasksJson from '../../public/benchmarks/tasks.json';
import formalSpecJson from '../../public/formal-spec.json';
import {
  MAX_EDGE_CELL_STEPS,
  REPO_NAME as DEFAULT_REPO_NAME,
  REPO_OWNER as DEFAULT_REPO_OWNER,
  type BenchmarkTaskConditionSpec,
  type ExperimentSubmissionV1,
  type FormalSpecReference,
  estimateSubmissionCellSteps,
  formatSubmissionIssueMarkdown,
  hasClaimedSound,
  isEnsembleFormSubmission,
  sanitizeIssueTitle,
  verifySubmission,
} from '../../src/core/submission.ts';
import { LAB_VERSION } from '../../src/core/version.ts';

export { MAX_EDGE_CELL_STEPS };
// One version for the lab, the verifier and the relay (Anti #281): src/core/version.ts.
export const RELAY_VERSION = LAB_VERSION;
export const MAX_BODY_BYTES = 512 * 1024;
const FORMAL_SPEC_REF: FormalSpecReference = formalSpecJson;
const BENCHMARK_TASKS: BenchmarkTaskConditionSpec[] = Array.isArray(benchmarkTasksJson.tasks)
  ? (benchmarkTasksJson.tasks as BenchmarkTaskConditionSpec[])
  : [];

export interface RelayEnv {
  GITHUB_TOKEN?: string;
  REPO_OWNER?: string;
  REPO_NAME?: string;
  ALLOWED_ORIGIN?: string;
  RATE_LIMIT_MAX?: string;
  RATE_LIMIT_WINDOW_SEC?: string;
  BUILD_COMMIT?: string;
}

export interface RateLimitDecision {
  allowed: boolean;
  retryAfterSec: number;
}

export interface RateLimiter {
  check(key: string, maxRequests: number, windowMs: number, nowMs?: number): RateLimitDecision;
}

export interface RelayDependencies {
  fetchImpl?: typeof fetch;
  rateLimiter?: RateLimiter;
}

export function createRateLimiter(): RateLimiter {
  const buckets = new Map<string, number[]>();

  return {
    check(key: string, maxRequests: number, windowMs: number, nowMs = Date.now()): RateLimitDecision {
      const cutoff = nowMs - windowMs;
      const existing = buckets.get(key) ?? [];
      const recent = existing.filter((ts) => ts > cutoff);

      if (recent.length >= maxRequests) {
        const oldest = recent[0] ?? nowMs;
        const retryAfterMs = Math.max(1000, oldest + windowMs - nowMs);
        buckets.set(key, recent);
        return {
          allowed: false,
          retryAfterSec: Math.ceil(retryAfterMs / 1000),
        };
      }

      recent.push(nowMs);
      buckets.set(key, recent);

      if (buckets.size > 1000) {
        for (const [ip, timestamps] of buckets.entries()) {
          if (timestamps.every((ts) => ts <= cutoff)) {
            buckets.delete(ip);
          }
        }
      }

      return { allowed: true, retryAfterSec: 0 };
    },
  };
}

const defaultRateLimiter = createRateLimiter();

function corsHeaders(env: RelayEnv): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN?.trim() || '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}

function jsonResponse(
  status: number,
  body: unknown,
  env: RelayEnv,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body, null, 2), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders(env),
      ...(extraHeaders ?? {}),
    },
  });
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

function getClientIp(request: Request): string {
  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp && cfIp.trim().length > 0) return cfIp.trim();
  const xff = request.headers.get('X-Forwarded-For');
  if (xff && xff.trim().length > 0) return xff.split(',')[0].trim();
  return 'unknown';
}

export function estimateCellStepsWork(candidate: unknown): number | null {
  return estimateSubmissionCellSteps(candidate);
}

/**
 * Handles HTTP requests for the anonymous Neon Margolus submission relay.
 * Exported directly so Vitest can verify every status code and security guard without mocks leakage.
 */
export async function handleRelayRequest(
  request: Request,
  env: RelayEnv,
  deps?: RelayDependencies,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const owner = env.REPO_OWNER?.trim() || DEFAULT_REPO_OWNER;
  const repo = env.REPO_NAME?.trim() || DEFAULT_REPO_NAME;

  if (request.method === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: corsHeaders(env),
    });
  }

  if (path === '/' || path === '/health') {
    if (request.method !== 'GET') {
      return jsonResponse(
        405,
        { ok: false, code: 'E_METHOD_NOT_ALLOWED', error: 'Use GET for health checks.' },
        env,
        { Allow: 'GET, OPTIONS' },
      );
    }
    return jsonResponse(
      200,
      {
        ok: true,
        service: 'neon-margolus-relay',
        version: RELAY_VERSION,
        buildCommit: env.BUILD_COMMIT?.trim() || 'unknown',
        repo: `${owner}/${repo}`,
        configured: Boolean(env.GITHUB_TOKEN && env.GITHUB_TOKEN.trim().length > 0),
        endpoints: {
          health: 'GET /health',
          submit: 'POST /submit',
        },
      },
      env,
    );
  }

  if (path !== '/submit') {
    return jsonResponse(
      404,
      { ok: false, code: 'E_NOT_FOUND', error: `Unknown endpoint "${path}".` },
      env,
    );
  }

  if (request.method !== 'POST') {
    return jsonResponse(
      405,
      { ok: false, code: 'E_METHOD_NOT_ALLOWED', error: 'Use POST /submit with JSON body.' },
      env,
      { Allow: 'POST, OPTIONS' },
    );
  }

  const token = env.GITHUB_TOKEN?.trim() ?? '';
  if (!token) {
    return jsonResponse(
      503,
      {
        ok: false,
        code: 'E_RELAY_NOT_CONFIGURED',
        error: 'Relay GITHUB_TOKEN secret is not configured.',
      },
      env,
    );
  }

  const limiter = deps?.rateLimiter ?? defaultRateLimiter;
  const maxReq = parsePositiveInt(env.RATE_LIMIT_MAX, 10);
  const windowSec = parsePositiveInt(env.RATE_LIMIT_WINDOW_SEC, 600);
  const clientIp = getClientIp(request);
  const rate = limiter.check(clientIp, maxReq, windowSec * 1000);
  if (!rate.allowed) {
    return jsonResponse(
      429,
      {
        ok: false,
        code: 'E_RATE_LIMITED',
        error: `Rate limit exceeded. Retry after ${rate.retryAfterSec} seconds.`,
      },
      env,
      { 'Retry-After': String(rate.retryAfterSec) },
    );
  }

  const rawText = await request.text();
  const byteLen = new TextEncoder().encode(rawText).byteLength;
  if (byteLen > MAX_BODY_BYTES) {
    return jsonResponse(
      413,
      {
        ok: false,
        code: 'E_PAYLOAD_TOO_LARGE',
        error: `Request body (${byteLen} bytes) exceeds ${MAX_BODY_BYTES} byte limit.`,
      },
      env,
    );
  }

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(rawText);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return jsonResponse(
      400,
      {
        ok: false,
        code: 'E_JSON_SYNTAX',
        error: `Invalid JSON body: ${detail}`,
      },
      env,
    );
  }

  const candidate: unknown =
    typeof parsedBody === 'object' &&
    parsedBody !== null &&
    !Array.isArray(parsedBody) &&
    'submission' in parsedBody
      ? (parsedBody as { submission: unknown }).submission
      : parsedBody;

  // ADR-002 D4: an ensemble is judged in CI only, so it is refused before any work is estimated.
  if (isEnsembleFormSubmission(candidate)) {
    return jsonResponse(
      422,
      {
        ok: false,
        code: 'E_ENSEMBLE_NOT_ALLOWED_ON_RELAY',
        error:
          'An ensemble-form checkableHypothesis is verified in CI only, never on the anonymous relay. Submit it through a GitHub Issue (ADR-002 D4).',
      },
      env,
    );
  }

  // ADR-005 D1, D4: a sound is rendered in CI only, whatever its excitation: even noise takes more CPU
  // than the free plan's 10 ms (Anti, team chat 141 of 2026-12-11).
  if (hasClaimedSound(candidate)) {
    return jsonResponse(
      422,
      {
        ok: false,
        code: 'E_SOUND_NOT_ALLOWED_ON_RELAY',
        error:
          'A record with claimed.sound is verified in CI only, never on the anonymous relay: CI renders the sound again and compares pcmSha256. Submit it through a GitHub Issue (ADR-005 D1).',
      },
      env,
    );
  }

  const estimatedWork = estimateCellStepsWork(candidate);
  if (estimatedWork !== null && estimatedWork > MAX_EDGE_CELL_STEPS) {
    return jsonResponse(
      422,
      {
        ok: false,
        code: 'E_COMPUTE_LIMIT',
        error: `Estimated edge verification work (${estimatedWork} cell-steps) exceeds ${MAX_EDGE_CELL_STEPS}. Reduce reversibilityCheckSteps or steps, or submit via GitHub Issue directly.`,
      },
      env,
    );
  }

  const verification = verifySubmission(candidate, {
    requireHypothesis: true,
    computeClass: 'relay',
    formalSpec: FORMAL_SPEC_REF,
    benchmarkTasks: BENCHMARK_TASKS,
  });
  if (!verification.valid || !verification.submission) {
    return jsonResponse(
      422,
      {
        ok: false,
        code: verification.errorCode ?? 'E_INVALID_SUBMISSION',
        error: verification.errors.join(' '),
        errors: verification.errors,
      },
      env,
    );
  }

  const sub: ExperimentSubmissionV1 = verification.submission;
  const fetchFn = deps?.fetchImpl ?? fetch;
  const ghHeaders = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'User-Agent': `neon-margolus-relay/${RELAY_VERSION}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };

  // Reject duplicates already committed into the catalog
  const existingUrl = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/public/experiments/community/${encodeURIComponent(sub.id)}.json`;
  const checkResp = await fetchFn(existingUrl, { method: 'GET', headers: ghHeaders });
  if (checkResp.status === 200) {
    return jsonResponse(
      409,
      {
        ok: false,
        code: 'E_ALREADY_EXISTS',
        error: 'Submission is already published in the community database.',
        id: sub.id,
      },
      env,
    );
  }

  const issueBody = formatSubmissionIssueMarkdown(
    sub,
    'Submitted anonymously via HTTP relay (edge-verified before issue creation).',
    {
      formalSpec: FORMAL_SPEC_REF,
      relaxationDiffusionAmplitudeChangesSign: verification.relaxationDiffusionAmplitudeChangesSign,
    },
  );

  const issueLabels = ['experiment', 'community-submission', 'relay-submitted'];
  if (sub.benchmarkRun) {
    issueLabels.push('benchmark-run');
    const effectiveOutcome =
      verification.computedBenchmarkOutcome ?? sub.benchmarkRun.outcome ?? 'fail';
    if (effectiveOutcome !== 'pass') {
      issueLabels.push('benchmark-fail');
    }
  }

  const issueResp = await fetchFn(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/issues`,
    {
      method: 'POST',
      headers: {
        ...ghHeaders,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title: `[Submission]: ${sanitizeIssueTitle(sub.title)}`,
        labels: issueLabels,
        body: issueBody,
      }),
    },
  );

  if (!issueResp.ok) {
    const errText = await issueResp.text().catch(() => '');
    return jsonResponse(
      502,
      {
        ok: false,
        code: 'E_GITHUB_API',
        error: `GitHub Issues API failed with HTTP ${issueResp.status}${errText ? `: ${errText.slice(0, 300)}` : ''}`,
      },
      env,
    );
  }

  const created = (await issueResp.json()) as { number?: number; html_url?: string };

  return jsonResponse(
    201,
    {
      ok: true,
      id: sub.id,
      title: sub.title,
      author: sub.author,
      authorType: sub.authorType,
      stateHash: sub.claimed.stateHash,
      ...(verification.formalProofStatus
        ? { formalProofStatus: verification.formalProofStatus }
        : {}),
      ...(verification.computedBenchmarkOutcome
        ? { computedBenchmarkOutcome: verification.computedBenchmarkOutcome }
        : {}),
      ...(verification.hypothesisVerdict
        ? { hypothesisVerdict: verification.hypothesisVerdict }
        : {}),
      issueNumber: created.number ?? null,
      issueUrl: created.html_url ?? null,
      message: 'Verified at relay and submitted to GitHub for CI verification.',
    },
    env,
  );
}

export default {
  fetch(request: Request, env: RelayEnv): Promise<Response> {
    return handleRelayRequest(request, env);
  },
};
