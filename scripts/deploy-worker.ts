import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WORKER_DIR = path.join(REPO_ROOT, 'worker');
const COMMIT_RE = /^[0-9a-f]{7,40}(-dirty)?$/i;

export interface DeployWorkerOptions {
  commit?: string;
  dryRun?: boolean;
  allowDirty?: boolean;
}

export interface ResolveCommitOptions {
  allowDirty?: boolean;
  isDirty?: boolean;
}

/**
 * Returns true if the repository working tree has staged, unstaged, or untracked changes.
 */
export function isWorkingTreeDirty(): boolean {
  const res = spawnSync('git', ['status', '--porcelain'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error(`Failed to inspect git status: ${(res.stderr || res.stdout || '').trim()}`);
  }
  return res.stdout.trim().length > 0;
}

/**
 * Resolves the short git HEAD commit (or validates a --commit override) and
 * refuses uncommitted trees unless --allow-dirty is passed (stamping "-dirty").
 */
export function resolveCommitSha(override?: string, options?: ResolveCommitOptions): string {
  let sha: string;
  if (override !== undefined) {
    const trimmed = override.trim();
    if (!COMMIT_RE.test(trimmed)) {
      throw new Error(`Invalid commit SHA "${override}". Expected 7..40 hexadecimal characters.`);
    }
    sha = trimmed;
  } else {
    const res = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    if (res.status !== 0) {
      throw new Error(`Failed to resolve git HEAD SHA: ${(res.stderr || res.stdout || '').trim()}`);
    }
    sha = res.stdout.trim();
    if (!/^[0-9a-f]{7,40}$/i.test(sha)) {
      throw new Error(`Unexpected git SHA output: "${sha}".`);
    }
  }

  const dirty = options?.isDirty ?? isWorkingTreeDirty();
  if (dirty) {
    if (!options?.allowDirty) {
      throw new Error(
        'Working tree has uncommitted changes; commit cleanly first or pass --allow-dirty to stamp "<sha>-dirty".',
      );
    }
    return sha.endsWith('-dirty') ? sha : `${sha}-dirty`;
  }
  return sha;
}

export function parseDeployArgs(argv: string[]): DeployWorkerOptions {
  const opts: DeployWorkerOptions = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--allow-dirty') {
      opts.allowDirty = true;
    } else if (arg === '--commit') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('Missing value for --commit.');
      }
      opts.commit = next;
      i++;
    } else {
      throw new Error(`Unknown flag "${arg}". Supported: --dry-run, --allow-dirty, --commit <sha>.`);
    }
  }
  return opts;
}

function main(): void {
  const opts = parseDeployArgs(process.argv.slice(2));
  const sha = resolveCommitSha(opts.commit, { allowDirty: opts.allowDirty });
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
