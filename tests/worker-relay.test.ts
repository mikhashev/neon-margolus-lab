import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LAB_VERSION } from '../src/core/version.ts';
import { parseDeployArgs, resolveCommitSha } from '../scripts/deploy-worker.ts';
import {
  MAX_BODY_BYTES,
  type RelayEnv,
  createRateLimiter,
  handleRelayRequest,
} from '../worker/src/index.ts';

const GOLOVA_PATH = path.resolve(
  process.cwd(),
  'public/experiments/community/2026-12-06-conservative-cluster-entropy-decreases-l-3e230dfe.json',
);

/**
 * The published record as its author submitted it: a maintainer's corrections and obsoletion link
 * are added after publication (ADR-001 D4), and the relay refuses them on a new submission.
 */
function readGolovaSubmission(): string {
  const record = JSON.parse(fs.readFileSync(GOLOVA_PATH, 'utf8')) as Record<string, unknown>;
  delete record.corrections;
  delete record.isObsoletedBy;
  return JSON.stringify(record, null, 2);
}

const BASE_ENV: RelayEnv = {
  GITHUB_TOKEN: 'ghp_test_token_only',
  REPO_OWNER: 'mikhashev',
  REPO_NAME: 'neon-margolus-lab',
  ALLOWED_ORIGIN: '*',
  RATE_LIMIT_MAX: '5',
  RATE_LIMIT_WINDOW_SEC: '600',
};

describe('Cloudflare Worker anonymous submission relay', () => {
  it('handles GET /health, OPTIONS /submit CORS, and GET /submit 405', async () => {
    const healthRes = await handleRelayRequest(
      new Request('https://relay.example.com/health', { method: 'GET' }),
      BASE_ENV,
    );
    expect(healthRes.status).toBe(200);
    const healthJson = (await healthRes.json()) as {
      ok: boolean;
      configured: boolean;
      version: string;
      buildCommit: string;
    };
    expect(healthJson.ok).toBe(true);
    expect(healthJson.configured).toBe(true);
    expect(healthJson.version).toBe(LAB_VERSION);
    expect(healthJson.buildCommit).toBe('unknown');
    expect(healthRes.headers.get('Access-Control-Allow-Origin')).toBe('*');

    const stampedHealthRes = await handleRelayRequest(
      new Request('https://relay.example.com/health', { method: 'GET' }),
      { ...BASE_ENV, BUILD_COMMIT: '2630eda' },
    );
    expect(stampedHealthRes.status).toBe(200);
    const stampedHealthJson = (await stampedHealthRes.json()) as { buildCommit: string };
    expect(stampedHealthJson.buildCommit).toBe('2630eda');

    const headSha = resolveCommitSha(undefined, { isDirty: false });
    const dryRunOut = execFileSync(
      process.execPath,
      ['scripts/deploy-worker.ts', '--dry-run', '--allow-dirty', '--commit', headSha],
      {
        cwd: process.cwd(),
        encoding: 'utf8',
      },
    );
    expect(dryRunOut).toMatch(new RegExp(`--var BUILD_COMMIT:${headSha}(-dirty)?`));
    expect(() => resolveCommitSha(undefined, { isDirty: true })).toThrow(/uncommitted changes/);
    expect(resolveCommitSha(undefined, { isDirty: true, allowDirty: true })).toBe(`${headSha}-dirty`);
    expect(resolveCommitSha(headSha, { isDirty: false })).toBe(headSha);
    expect(() => resolveCommitSha(headSha, { isDirty: true })).toThrow(/uncommitted changes/);
    expect(resolveCommitSha(headSha, { isDirty: true, allowDirty: true })).toBe(`${headSha}-dirty`);
    expect(resolveCommitSha(`${headSha}-dirty`, { isDirty: true, allowDirty: true })).toBe(`${headSha}-dirty`);
    expect(parseDeployArgs(['--commit', '2630eda', '--dry-run', '--allow-dirty'])).toEqual({
      commit: '2630eda',
      dryRun: true,
      allowDirty: true,
    });
    expect(() => resolveCommitSha('not-a-sha!')).toThrow(/Invalid commit SHA/);

    const optRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', { method: 'OPTIONS' }),
      BASE_ENV,
    );
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get('Access-Control-Allow-Methods')).toContain('POST');

    const getSubmit = await handleRelayRequest(
      new Request('https://relay.example.com/submit', { method: 'GET' }),
      BASE_ENV,
    );
    expect(getSubmit.status).toBe(405);
  });

  it('rejects unconfigured token, oversized body, invalid JSON, excessive compute, and tampered metrics', async () => {
    const golovaRaw = readGolovaSubmission();
    const golovaObj = JSON.parse(golovaRaw) as Record<string, unknown>;

    const noToken = await handleRelayRequest(
      new Request('https://relay.example.com/submit', { method: 'POST', body: golovaRaw }),
      { ...BASE_ENV, GITHUB_TOKEN: '' },
      { rateLimiter: createRateLimiter() },
    );
    expect(noToken.status).toBe(503);
    expect(((await noToken.json()) as { code: string }).code).toBe('E_RELAY_NOT_CONFIGURED');

    const tooBig = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: 'x'.repeat(MAX_BODY_BYTES + 10),
      }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(tooBig.status).toBe(413);
    expect(((await tooBig.json()) as { code: string }).code).toBe('E_PAYLOAD_TOO_LARGE');

    const badJson = await handleRelayRequest(
      new Request('https://relay.example.com/submit', { method: 'POST', body: '{not-json' }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(badJson.status).toBe(400);
    expect(((await badJson.json()) as { code: string }).code).toBe('E_JSON_SYNTAX');

    const heavy = structuredClone(golovaObj) as {
      reproduction: { width: number; height: number };
      reversibilityCheckSteps: number;
    };
    heavy.reproduction.width = 512;
    heavy.reproduction.height = 512;
    heavy.reversibilityCheckSteps = 2000;
    const heavyRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(heavy),
      }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(heavyRes.status).toBe(422);
    expect(((await heavyRes.json()) as { code: string }).code).toBe('E_COMPUTE_LIMIT');

    const tampered = structuredClone(golovaObj) as { claimed: { liveCells: number } };
    tampered.claimed.liveCells = 9999;
    const tamperedRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(tampered),
      }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(tamperedRes.status).toBe(422);
    expect(((await tamperedRes.json()) as { code: string }).code).toBe('E_INVALID_SUBMISSION');
  });

  it('returns 409 when submission id already exists in community catalog', async () => {
    const golovaRaw = readGolovaSubmission();
    const mockFetch: typeof fetch = async () => new Response('{}', { status: 200 });

    const dupRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: golovaRaw,
        headers: { 'CF-Connecting-IP': '1.2.3.4' },
      }),
      BASE_ENV,
      { fetchImpl: mockFetch, rateLimiter: createRateLimiter() },
    );
    expect(dupRes.status).toBe(409);
    const body = (await dupRes.json()) as { ok: boolean; code: string };
    expect(body.ok).toBe(false);
    expect(body.code).toBe('E_ALREADY_EXISTS');
  });

  it('verifies Golova submission cleanly and opens GitHub Issue with expected payload', async () => {
    const golovaRaw = readGolovaSubmission();
    const capturedCalls: Array<{ url: string; method: string; body?: string; auth?: string | null }> = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      capturedCalls.push({
        url,
        method,
        body: typeof init?.body === 'string' ? init.body : undefined,
        auth: headers.get('Authorization'),
      });

      if (url.includes('/contents/')) {
        return new Response('Not found', { status: 404 });
      }
      if (url.endsWith('/issues') && method === 'POST') {
        return new Response(
          JSON.stringify({
            number: 42,
            html_url: 'https://github.com/mikhashev/neon-margolus-lab/issues/42',
          }),
          { status: 201 },
        );
      }
      return new Response('Unexpected URL', { status: 500 });
    };

    const res = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: golovaRaw,
        headers: { 'CF-Connecting-IP': '203.0.113.10' },
      }),
      BASE_ENV,
      { fetchImpl: mockFetch, rateLimiter: createRateLimiter() },
    );

    expect(res.status).toBe(201);
    const json = (await res.json()) as {
      ok: boolean;
      id: string;
      stateHash: string;
      issueNumber: number;
      issueUrl: string;
    };
    expect(json.ok).toBe(true);
    expect(json.id).toBe('2026-12-06-conservative-cluster-entropy-decreases-l-3e230dfe');
    expect(json.stateHash).toBe('fnv1a64:3e230dfec8c59122');
    expect(json.issueNumber).toBe(42);
    expect(json.issueUrl).toBe('https://github.com/mikhashev/neon-margolus-lab/issues/42');

    expect(capturedCalls).toHaveLength(2);
    expect(capturedCalls[0].auth).toBe('Bearer ghp_test_token_only');
    expect(capturedCalls[1].method).toBe('POST');
    const issuePayload = JSON.parse(capturedCalls[1].body!) as {
      title: string;
      labels: string[];
      body: string;
    };
    expect(issuePayload.title).toBe('[Submission]: Conservative cluster entropy decreases locally');
    expect(issuePayload.labels).toEqual(['experiment', 'community-submission', 'relay-submitted']);
    expect(issuePayload.body).toContain('```json neon-margolus-submission');
    expect(issuePayload.body).toContain('fnv1a64:3e230dfec8c59122');
  });

  it('enforces per-IP rate limiting with 429 and Retry-After', async () => {
    const limiter = createRateLimiter();
    const env: RelayEnv = { ...BASE_ENV, RATE_LIMIT_MAX: '2', RATE_LIMIT_WINDOW_SEC: '120' };
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/contents/')) return new Response('Not found', { status: 404 });
      return new Response(JSON.stringify({ number: 1, html_url: 'https://github.com/issues/1' }), {
        status: 201,
      });
    };
    const golovaRaw = readGolovaSubmission();

    for (let i = 0; i < 2; i += 1) {
      const ok = await handleRelayRequest(
        new Request('https://relay.example.com/submit', {
          method: 'POST',
          body: golovaRaw,
          headers: { 'CF-Connecting-IP': '198.51.100.7' },
        }),
        env,
        { fetchImpl: mockFetch, rateLimiter: limiter },
      );
      expect(ok.status).toBe(201);
    }

    const blocked = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: golovaRaw,
        headers: { 'CF-Connecting-IP': '198.51.100.7' },
      }),
      env,
      { fetchImpl: mockFetch, rateLimiter: limiter },
    );
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(((await blocked.json()) as { code: string }).code).toBe('E_RATE_LIMITED');
  });

  it('enforces non-placeholder hypothesis, accepts v2.1 dynamical claims, rejects tampered dynamical/radial/reference claims, and enforces dynamical compute limit', async () => {
    const golovaRaw = readGolovaSubmission();
    const badHyp = JSON.parse(golovaRaw) as { hypothesis: string };
    badHyp.hypothesis = 'too short';

    const hypRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(badHyp),
      }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(hypRes.status).toBe(422);
    const hypJson = (await hypRes.json()) as { code: string; error: string };
    expect(hypJson.code).toBe('E_INVALID_SUBMISSION');
    expect(hypJson.error).toContain('hypothesis');

    // Accepts valid v2.1 dynamical submission (with tracking + radialBins + references)
    const physStudyPath = path.resolve(
      process.cwd(),
      'public/experiments/community/2026-12-07-bbm-ca-elastic-collision-gate-audit-step-4001259e.json',
    );
    const v21Raw = fs.readFileSync(physStudyPath, 'utf8');
    const mockFetch: typeof fetch = async (input) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/contents/')) return new Response('Not found', { status: 404 });
      return new Response(JSON.stringify({ number: 77, html_url: 'https://github.com/issues/77' }), {
        status: 201,
      });
    };
    const okV21Res = await handleRelayRequest(
      new Request('https://relay.example.com/submit', { method: 'POST', body: v21Raw }),
      BASE_ENV,
      { fetchImpl: mockFetch, rateLimiter: createRateLimiter() },
    );
    expect(okV21Res.status).toBe(201);

    // Rejects tampered claimed.physics, tracking, radialBins, and references
    const badPhys = JSON.parse(v21Raw) as { claimed: { physics: { canonicalPx: number } } };
    badPhys.claimed.physics.canonicalPx = 999;
    const physRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(badPhys),
      }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(physRes.status).toBe(422);
    expect(((await physRes.json()) as { error: string }).error).toContain('physics.canonicalPx');

    const badTrack = JSON.parse(v21Raw) as {
      claimed: { physics: { tracking: { matchedCount: number } } };
    };
    badTrack.claimed.physics.tracking.matchedCount = 99;
    const trackRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(badTrack),
      }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(trackRes.status).toBe(422);
    expect(((await trackRes.json()) as { error: string }).error).toContain('tracking.matchedCount');

    const badRef = JSON.parse(v21Raw) as { references: Array<{ openAlexId: string }> };
    badRef.references[0].openAlexId = 'INVALID';
    const refRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(badRef),
      }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(refRes.status).toBe(422);
    expect(((await refRes.json()) as { error: string }).error).toContain('openAlexId');

    // Compute guard includes dynamical modeRelaxationDiffusion work (128x128 * (200 + 2000*16) >> 25M)
    const heavyDiff = JSON.parse(v21Raw) as {
      reproduction: { width: number; height: number };
      claimed: { physics: { modeRelaxationDiffusion?: { steps: number; trials: number } } };
    };
    heavyDiff.reproduction.width = 128;
    heavyDiff.reproduction.height = 128;
    heavyDiff.claimed.physics.modeRelaxationDiffusion = { steps: 1000, trials: 4 };
    const heavyDiffRes = await handleRelayRequest(
      new Request('https://relay.example.com/submit', {
        method: 'POST',
        body: JSON.stringify(heavyDiff),
      }),
      BASE_ENV,
      { rateLimiter: createRateLimiter() },
    );
    expect(heavyDiffRes.status).toBe(422);
    expect(((await heavyDiffRes.json()) as { code: string }).code).toBe('E_COMPUTE_LIMIT');
  });
});
