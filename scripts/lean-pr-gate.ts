#!/usr/bin/env node
/**
 * Pre-build security gate for Lean 4 theorem PRs (ADR-002 D5):
 * 1. Enforces a fixed file allowlist so theorem PRs cannot touch build configs,
 *    the oracle entrypoint (Main.lean), verification scripts, or workflows.
 * 2. Strips `--` comments, nested block comments, and string literals from
 *    theorem modules before rejecting meta-programming, axiom, or evaluation bypass tokens.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORBIDDEN_THEOREM_TOKENS = [
  'sorry',
  'admit',
  'axiom',
  'opaque',
  'unsafe',
  'extern',
  'implemented_by',
  'native_decide',
  'partial',
  'elab',
  'macro',
] as const;

const FORBIDDEN_TOKEN_REGEX = new RegExp(`\\b(${FORBIDDEN_THEOREM_TOKENS.join('|')})\\b`, 'g');
const THEOREM_SUBPATH_REGEX = /^lean-core\/NeonCore\/[A-Za-z0-9_]+(?:\/[A-Za-z0-9_]+)*\.lean$/;
const ORACLE_MAIN_PATH = 'lean-core/NeonCore/Main.lean';
const FIXED_ALLOWED_PATHS = new Set<string>(['lean-core/NeonCore.lean', 'public/formal-spec.json']);

export interface ForbiddenTokenHit {
  file: string;
  token: string;
}

export interface TheoremPrPathCheckResult {
  ok: boolean;
  checkedPaths: string[];
  disallowedPaths: string[];
}

/**
 * Normalizes a repository-relative path with forward slashes cleanly.
 */
export function normalizeRepoPath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Returns true iff `filePath` is inside the ADR-002 D5 theorem PR allowlist.
 * Explicitly excludes `NeonCore/Main.lean`, `lakefile.toml`, `lean-toolchain`,
 * `lake-manifest.json`, `scripts/**`, and `.github/**`.
 */
export function isAllowedTheoremPrPath(rawPath: string): boolean {
  const norm = normalizeRepoPath(rawPath);
  if (!norm || norm.startsWith('/') || norm.includes('..')) {
    return false;
  }
  if (FIXED_ALLOWED_PATHS.has(norm)) {
    return true;
  }
  if (norm === ORACLE_MAIN_PATH) {
    return false;
  }
  return THEOREM_SUBPATH_REGEX.test(norm);
}

/**
 * Validates every changed path in a candidate Lean theorem PR against the allowlist.
 */
export function checkTheoremPrPaths(changedPaths: readonly string[]): TheoremPrPathCheckResult {
  const checkedPaths = changedPaths.map((p) => normalizeRepoPath(p)).filter((p) => p.length > 0);
  if (checkedPaths.length === 0) {
    return {
      ok: false,
      checkedPaths: [],
      disallowedPaths: ['<empty diff>'],
    };
  }
  const disallowedPaths = checkedPaths.filter((p) => !isAllowedTheoremPrPath(p));
  return {
    ok: disallowedPaths.length === 0,
    checkedPaths,
    disallowedPaths,
  };
}

/**
 * Removes Lean line comments (`-- ...`), arbitrarily nested block comments
 * (`/- ... -/`), and string literals (`"..."`) prior to token scanning.
 */
export function stripLeanCommentsAndStrings(src: string): string {
  let out = '';
  let i = 0;
  let blockDepth = 0;
  let inLineComment = false;
  let inString = false;

  while (i < src.length) {
    const ch = src[i];
    const next = i + 1 < src.length ? src[i + 1] : '';

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += '\n';
      }
      i += 1;
      continue;
    }

    if (blockDepth > 0) {
      if (ch === '/' && next === '-') {
        blockDepth += 1;
        i += 2;
        continue;
      }
      if (ch === '-' && next === '/') {
        blockDepth -= 1;
        i += 2;
        continue;
      }
      if (ch === '\n') out += '\n';
      i += 1;
      continue;
    }

    if (inString) {
      if (ch === '\\' && i + 1 < src.length) {
        i += 2;
        continue;
      }
      if (ch === '"') {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i += 2;
      continue;
    }
    if (ch === '/' && next === '-') {
      blockDepth = 1;
      i += 2;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ' "" ';
      i += 1;
      continue;
    }

    out += ch;
    i += 1;
  }

  return out;
}

/**
 * Scans a single Lean source string for forbidden bypass tokens after stripping comments/strings.
 */
export function scanLeanSourceForForbiddenTokens(src: string, fileLabel: string): ForbiddenTokenHit[] {
  const stripped = stripLeanCommentsAndStrings(src);
  const hits: ForbiddenTokenHit[] = [];
  const seen = new Set<string>();
  FORBIDDEN_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FORBIDDEN_TOKEN_REGEX.exec(stripped)) !== null) {
    const token = match[1];
    if (!seen.has(token)) {
      seen.add(token);
      hits.push({ file: fileLabel, token });
    }
  }
  return hits;
}

function collectLeanFilesRecursive(dir: string, relBase: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    const rel = `${relBase}/${entry.name}`;
    if (entry.isDirectory()) {
      collectLeanFilesRecursive(full, rel, out);
    } else if (entry.isFile() && entry.name.endsWith('.lean')) {
      out.push(rel);
    }
  }
}

/**
 * Scans all theorem modules under `leanDir` (`NeonCore.lean` and `NeonCore/**\/*.lean`
 * excluding `NeonCore/Main.lean`, which hosts the CLI oracle loop) before any `lake build`.
 */
export function scanTheoremModulesDir(leanDir: string): ForbiddenTokenHit[] {
  const filesToScan: string[] = [];
  const rootEntry = path.join(leanDir, 'NeonCore.lean');
  if (fs.existsSync(rootEntry)) {
    filesToScan.push('NeonCore.lean');
  }
  collectLeanFilesRecursive(path.join(leanDir, 'NeonCore'), 'NeonCore', filesToScan);

  const hits: ForbiddenTokenHit[] = [];
  for (const rel of filesToScan) {
    if (rel === 'NeonCore/Main.lean') continue;
    const raw = fs.readFileSync(path.join(leanDir, rel), 'utf-8');
    hits.push(...scanLeanSourceForForbiddenTokens(raw, rel));
  }
  return hits;
}

function main(): void {
  const argv = process.argv.slice(2);
  let checkTokens = false;
  let leanDir = path.join(process.cwd(), 'lean-core');
  let prRange: string | undefined;
  let explicitFiles: string[] | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check-tokens') {
      checkTokens = true;
    } else if (arg === '--lean-dir') {
      const next = argv[i + 1];
      if (!next) throw new Error('Missing value for --lean-dir.');
      leanDir = path.resolve(next);
      i += 1;
    } else if (arg === '--check-pr-paths') {
      const next = argv[i + 1];
      if (!next) throw new Error('Missing git revision range for --check-pr-paths.');
      prRange = next;
      i += 1;
    } else if (arg === '--files') {
      explicitFiles = argv.slice(i + 1);
      break;
    } else {
      throw new Error(
        `Unknown flag "${arg}". Supported: --check-tokens, --lean-dir <dir>, --check-pr-paths <range>, --files <p1>...`,
      );
    }
  }

  if (!checkTokens && prRange === undefined && explicitFiles === undefined) {
    checkTokens = true;
  }

  if (prRange !== undefined || explicitFiles !== undefined) {
    const paths =
      explicitFiles !== undefined
        ? explicitFiles
        : execFileSync('git', ['diff', '--name-only', prRange!], {
            cwd: process.cwd(),
            encoding: 'utf-8',
          })
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);

    const pathResult = checkTheoremPrPaths(paths);
    if (!pathResult.ok) {
      throw new Error(
        `Lean theorem PR path gate rejected disallowed path(s): ${pathResult.disallowedPaths.join(', ')}`,
      );
    }
    console.log(`Lean PR path allowlist passed (${pathResult.checkedPaths.length} file(s)).`);
  }

  if (checkTokens) {
    if (!fs.existsSync(leanDir)) {
      throw new Error(`Missing Lean directory at ${leanDir}`);
    }
    const hits = scanTheoremModulesDir(leanDir);
    if (hits.length > 0) {
      throw new Error(
        `Lean theorem token gate rejected forbidden token(s): ${hits.map((h) => `${h.file}:${h.token}`).join(', ')}`,
      );
    }
    console.log(`Lean theorem pre-build token gate passed (${leanDir}).`);
  }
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
