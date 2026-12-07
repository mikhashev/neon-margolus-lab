import { estimateCommandLogCellSteps } from '../../src/core/commandReplay.ts';
import {
  REPO_NAME as DEFAULT_REPO_NAME,
  REPO_OWNER as DEFAULT_REPO_OWNER,
  type ExperimentSubmissionV1,
  formatSubmissionIssueMarkdown,
  verifySubmission,
} from '../../src/core/submission.ts';

export const RELAY_VERSION = '2.3.0';
export const MAX_BODY_BYTES = 512 * 1024;
export const MAX_EDGE_CELL_STEPS = 25_000_000;

export interface RelayEnv {
  GITHUB_TOKEN?: string;
  REPO_OWNER?: string;
  REPO_NAME?: string;
  ALLOWED_ORIGIN?: string;
  RATE_LIMIT_MAX?: string;
  RATE_LIMIT_WINDOW_SEC?: string;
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

function estimateCellStepsWork(candidate: unknown): number | null {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return null;
  }
  const obj = candidate as Record<string, unknown>;
  const repro = obj.reproduction;
  if (typeof repro !== 'object' || repro === null || Array.isArray(repro)) {
    return null;
  }
  const r = repro as Record<string, unknown>;
  let width: unknown;
  let height: unknown;
  let presetSteps = 0;

  if (r.mode === 'snapshot' && typeof r.snapshot === 'object' && r.snapshot !== null) {
    const snap = r.snapshot as Record<string, unknown>;
    width = snap.width;
    height = snap.height;
  } else {
    width = r.width;
    height = r.height;
    if (r.mode === 'preset' && typeof r.steps === 'number' && Number.isFinite(r.steps) && r.steps > 0) {
      presetSteps = r.steps;
    }
  }

  const revSteps = obj.reversibilityCheckSteps;
  if (
    typeof width !== 'number' ||
    typeof height !== 'number' ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0 ||
    typeof revSteps !== 'number' ||
    !Number.isFinite(revSteps) ||
    revSteps <= 0
  ) {
    return null;
  }

  let dynamicalSteps = 0;
  const claimed = obj.claimed;
  if (typeof claimed === 'object' && claimed !== null && !Array.isArray(claimed)) {
    const phys = (claimed as Record<string, unknown>).physics;
    if (typeof phys === 'object' && phys !== null && !Array.isArray(phys)) {
      const p = phys as Record<string, unknown>;
      if (typeof p.tracking === 'object' && p.tracking !== null && !Array.isArray(p.tracking)) {
        const ds = (p.tracking as Record<string, unknown>).deltaSteps;
        if (typeof ds === 'number' && Number.isFinite(ds) && ds > 0) {
          dynamicalSteps += ds;
        }
      }
      if (typeof p.modeDiffusion === 'object' && p.modeDiffusion !== null && !Array.isArray(p.modeDiffusion)) {
        const md = p.modeDiffusion as Record<string, unknown>;
        if (
          typeof md.steps === 'number' &&
          Number.isFinite(md.steps) &&
          md.steps > 0 &&
          typeof md.trials === 'number' &&
          Number.isFinite(md.trials) &&
          md.trials > 0
        ) {
          dynamicalSteps += md.steps * md.trials;
        }
      }
      if (typeof p.loschmidtEcho === 'object' && p.loschmidtEcho !== null && !Array.isArray(p.loschmidtEcho)) {
        const leSteps = (p.loschmidtEcho as Record<string, unknown>).steps;
        if (typeof leSteps === 'number' && Number.isFinite(leSteps) && leSteps > 0) {
          dynamicalSteps += 2 * leSteps;
        }
      }
    }
  }

  let benchCellSteps = 0;
  const bench = obj.benchmarkRun;
  if (typeof bench === 'object' && bench !== null && !Array.isArray(bench)) {
    const b = bench as Record<string, unknown>;
    const init = b.initialState;
    let initW = width;
    let initH = height;
    if (typeof init === 'object' && init !== null && !Array.isArray(init)) {
      const ir = init as Record<string, unknown>;
      if (ir.mode === 'snapshot' && typeof ir.snapshot === 'object' && ir.snapshot !== null) {
        const snap = ir.snapshot as Record<string, unknown>;
        if (typeof snap.width === 'number' && Number.isFinite(snap.width) && snap.width > 0) initW = snap.width;
        if (typeof snap.height === 'number' && Number.isFinite(snap.height) && snap.height > 0) initH = snap.height;
      } else {
        if (typeof ir.width === 'number' && Number.isFinite(ir.width) && ir.width > 0) initW = ir.width;
        if (typeof ir.height === 'number' && Number.isFinite(ir.height) && ir.height > 0) initH = ir.height;
        if (ir.mode === 'preset' && typeof ir.steps === 'number' && Number.isFinite(ir.steps) && ir.steps > 0) {
          benchCellSteps += initW * initH * ir.steps;
        }
      }
    }
    benchCellSteps += estimateCommandLogCellSteps(initW, initH, b.commandLog);
  }

  return width * height * (presetSteps + 2 * revSteps + dynamicalSteps) + benchCellSteps;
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

  const verification = verifySubmission(candidate, { requireHypothesis: true });
  if (!verification.valid || !verification.submission) {
    return jsonResponse(
      422,
      {
        ok: false,
        code: 'E_INVALID_SUBMISSION',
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
  );

  const issueLabels = ['experiment', 'community-submission', 'relay-submitted'];
  if (sub.benchmarkRun) {
    issueLabels.push('benchmark-run');
    if (sub.benchmarkRun.outcome !== 'pass') {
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
        title: `[Submission]: ${sub.title}`,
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
