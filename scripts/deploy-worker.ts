import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_DIR = path.join(REPO_ROOT, 'worker');
const COMMIT_RE = /^[0-9a-f]{7,40}$/i;

export interface DeployWorkerOptions {
  commit?: string;
  dryRun?: boolean;
}

/**
 * Resolves the short git HEAD commit (or validates a --commit override) and
 * deploys the Cloudflare Worker with BUILD_COMMIT injected via --var.
 */
export function resolveCommitSha(override?: string): string {
  if (override !== undefined) {
    const trimmed = override.trim();
    if (!COMMIT_RE.test(trimmed)) {
      throw new Error(`Invalid commit SHA "${override}". Expected 7..40 hexadecimal characters.`);
    }
    return trimmed;
  }

  const res = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error(`Failed to resolve git HEAD SHA: ${(res.stderr || res.stdout || '').trim()}`);
  }
  const sha = res.stdout.trim();
  if (!COMMIT_RE.test(sha)) {
    throw new Error(`Unexpected git SHA output: "${sha}".`);
  }
  return sha;
}

export function parseDeployArgs(argv: string[]): DeployWorkerOptions {
  const opts: DeployWorkerOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--commit') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --commit.');
      }
      opts.commit = next;
      i++;
    } else {
      throw new Error(`Unknown flag "${arg}". Supported: --dry-run, --commit <sha>.`);
    }
  }
  return opts;
}

function main(): void {
  const opts = parseDeployArgs(process.argv.slice(2));
  const sha = resolveCommitSha(opts.commit);
  const deployArgs = ['wrangler', 'deploy', '--var', `BUILD_COMMIT:${sha}`];

  if (opts.dryRun) {
    console.log(`[dry-run] cwd=${WORKER_DIR} cmd=npx ${deployArgs.join(' ')}`);
    return;
  }

  const result = spawnSync('npx', deployArgs, {
    cwd: WORKER_DIR,
    shell: process.platform === 'win32',
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  process.exit(result.status ?? 1);
}

const isEntrypoint =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  try {
    main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
