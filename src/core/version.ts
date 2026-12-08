/**
 * The lab and agent-protocol version. `src/agent/AgentProtocol.ts` re-exports it as
 * `AGENT_PROTOCOL_VERSION`; it lives in `src/core/` so the verifier can check a record's
 * `labVersion` against it without importing the agent layer (AGENTS.md section 2).
 */
export const LAB_VERSION = '2.5.0';

const SEMVER_REGEX = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** Parses `MAJOR.MINOR.PATCH` (no pre-release or build suffix); `null` for anything else. */
export function parseLabVersion(raw: string): [number, number, number] | null {
  const m = SEMVER_REGEX.exec(raw);
  if (!m) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** Negative, zero or positive as `a` is older than, equal to or newer than `b`. */
export function compareLabVersions(a: [number, number, number], b: [number, number, number]): number {
  for (let i = 0; i < 3; i += 1) {
    if (a[i] !== b[i]) return a[i] - b[i];
  }
  return 0;
}
