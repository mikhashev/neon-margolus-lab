#!/usr/bin/env node
/**
 * Builds `lean-core/` (`NeonCore` library + `margolus-oracle` binary), verifies all
 * baseline theorems in `NeonCore/VerifyAxioms.lean` AND every theorem listed in
 * `public/formal-spec.json` via `#print axioms` use zero `sorry` and only standard
 * Lean axioms, computes canonical LF-normalized SHA-256 `formalSpecHash`, and writes
 * or checks `public/formal-spec.json`.
 *
 * Usage:
 *   node scripts/verify-lean.ts --write-spec
 *   node scripts/verify-lean.ts --check-spec
 *   node scripts/verify-lean.ts --kernel-recheck-only   (after a successful --check-spec build)
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { scanTheoremModulesDir, stripLeanCommentsAndStrings } from './lean-pr-gate.ts';

export const ALLOWED_AXIOMS = ['propext', 'Classical.choice', 'Quot.sound'] as const;
const ALLOWED_AXIOM_SET = new Set<string>(ALLOWED_AXIOMS);
const VALID_THEOREM_NAME_REGEX = /^NeonCore\.[A-Za-z_][A-Za-z0-9_.]*$/;

export interface VerifiedTheoremRecord {
  name: string;
  axioms: string[];
}

export interface FormalSpecManifest {
  schemaVersion: 1;
  version: string;
  leanToolchain: string;
  leanVersion: string;
  mathlibFree: boolean;
  oracleBinaryName: string;
  formalSpecHash: string;
  sorryCount: number;
  customAxioms: string[];
  allowedAxioms: string[];
  theorems: VerifiedTheoremRecord[];
}

function resolveElanTool(name: string): string {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const elanPath = path.join(os.homedir(), '.elan', 'bin', exe);
  if (fs.existsSync(elanPath)) {
    return elanPath;
  }
  return exe;
}

export function scanLeanFilesForSorry(leanDir: string): Array<{ file: string; token: string }> {
  const coreDir = path.join(leanDir, 'NeonCore');
  const files = fs.readdirSync(coreDir).filter((f) => f.endsWith('.lean')).sort();
  const hits: Array<{ file: string; token: string }> = [];

  for (const file of files) {
    const raw = fs.readFileSync(path.join(coreDir, file), 'utf-8');
    const stripped = stripLeanCommentsAndStrings(raw);
    const match = stripped.match(/\b(sorry|admit)\b/);
    if (match) {
      hits.push({ file: `NeonCore/${file}`, token: match[1] });
    }
  }
  return hits;
}

export function computeFormalSpecHash(leanDir: string): string {
  const relFiles = ['lean-toolchain', 'lakefile.toml', 'NeonCore.lean'];
  const coreDir = path.join(leanDir, 'NeonCore');
  const moduleFiles = fs
    .readdirSync(coreDir)
    .filter((f) => f.endsWith('.lean'))
    .sort()
    .map((f) => `NeonCore/${f}`);

  const allFiles = [...relFiles, ...moduleFiles];
  const hash = crypto.createHash('sha256');
  for (const rel of allFiles) {
    const raw = fs.readFileSync(path.join(leanDir, rel), 'utf-8').replace(/\r\n/g, '\n');
    hash.update(`FILE:${rel}\n`);
    hash.update(raw);
    hash.update('\n');
  }
  return hash.digest('hex');
}

export function parseAxiomsOutput(stdout: string): {
  theorems: VerifiedTheoremRecord[];
  disallowedAxioms: string[];
} {
  const theorems: VerifiedTheoremRecord[] = [];
  const disallowed = new Set<string>();
  const lines = stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines) {
    const noneMatch = line.match(/^'([^']+)' does not depend on any axioms$/);
    if (noneMatch) {
      theorems.push({ name: noneMatch[1], axioms: [] });
      continue;
    }

    const depMatch = line.match(/^'([^']+)' depends on axioms: \[([^\]]+)\]$/);
    if (depMatch) {
      const axioms = depMatch[2]
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
      for (const ax of axioms) {
        if (!ALLOWED_AXIOM_SET.has(ax)) {
          disallowed.add(ax);
        }
      }
      theorems.push({ name: depMatch[1], axioms });
      continue;
    }

    throw new Error(`Unexpected axiom-check output: ${line}`);
  }

  return {
    theorems,
    disallowedAxioms: [...disallowed].sort(),
  };
}

/**
 * Audits an explicit list of theorems directly via `lake env lean --stdin` so PRs
 * adding theorems to `public/formal-spec.json` cannot skip axiom auditing when
 * `VerifyAxioms.lean` is read-only.
 */
export function auditTheoremListWithLean(
  lakeCmd: string,
  leanDir: string,
  envWithElan: NodeJS.ProcessEnv,
  theoremNames: readonly string[],
): VerifiedTheoremRecord[] {
  if (theoremNames.length === 0) {
    throw new Error('Expected at least 1 theorem name to audit.');
  }

  const seen = new Set<string>();
  const commands = ['import NeonCore'];
  for (const name of theoremNames) {
    if (!VALID_THEOREM_NAME_REGEX.test(name)) {
      throw new Error(`Invalid Lean theorem name in formal-spec.json: "${name}".`);
    }
    if (seen.has(name)) {
      throw new Error(`Duplicate Lean theorem name in formal-spec.json: "${name}".`);
    }
    seen.add(name);
    commands.push(`#print axioms ${name}`);
  }

  const stdout = execFileSync(lakeCmd, ['env', 'lean', '--stdin'], {
    cwd: leanDir,
    env: envWithElan,
    input: `${commands.join('\n')}\n`,
    encoding: 'utf-8',
  });

  const { theorems, disallowedAxioms } = parseAxiomsOutput(stdout);
  if (disallowedAxioms.length > 0) {
    throw new Error(`Disallowed / custom Lean axioms detected: ${disallowedAxioms.join(', ')}`);
  }
  if (theorems.length !== theoremNames.length) {
    throw new Error(
      `Axiom audit count mismatch: expected ${theoremNames.length} theorem(s), got ${theorems.length}.`,
    );
  }
  for (let i = 0; i < theoremNames.length; i += 1) {
    if (theorems[i]?.name !== theoremNames[i]) {
      throw new Error(
        `Axiom audit mismatch at index ${i}: expected "${theoremNames[i]}", got "${theorems[i]?.name}".`,
      );
    }
  }
  return theorems;
}

function sameStringArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function collectTheoremModuleRelPaths(leanDir: string): string[] {
  const files: string[] = [];
  const rootFile = path.join(leanDir, 'NeonCore.lean');
  if (fs.existsSync(rootFile)) {
    files.push('NeonCore.lean');
  }
  const coreDir = path.join(leanDir, 'NeonCore');
  if (fs.existsSync(coreDir)) {
    for (const name of fs.readdirSync(coreDir).sort((a, b) => a.localeCompare(b))) {
      const full = path.join(coreDir, name);
      const stat = fs.lstatSync(full);
      if (stat.isFile() && name.endsWith('.lean') && name !== 'Main.lean' && name !== 'VerifyAxioms.lean') {
        files.push(`NeonCore/${name}`);
      }
    }
  }
  return files;
}

/**
 * Runs the trusted Lean 4.36 syntax-only AST gate (`scripts/lean-ast-gate.lean`)
 * on theorem modules BEFORE `lake build`, enforcing command/modifier/attribute
 * allowlists and zero parse errors using `Lean.Parser` without elaboration.
 */
export function runLeanAstGate(
  lakeCmd: string,
  repoRoot: string,
  leanDir: string,
  envWithElan: NodeJS.ProcessEnv,
  targetFiles?: readonly string[],
): void {
  const astScript = path.join(repoRoot, 'scripts', 'lean-ast-gate.lean');
  if (!fs.existsSync(astScript)) {
    throw new Error(`Missing trusted AST gate script at ${astScript}`);
  }
  const files = targetFiles ? [...targetFiles] : collectTheoremModuleRelPaths(leanDir);
  if (files.length === 0) {
    throw new Error(`No Lean theorem modules found under ${leanDir}`);
  }
  execFileSync(lakeCmd, ['env', 'lean', '--run', astScript, ...files], {
    cwd: leanDir,
    env: envWithElan,
    stdio: 'inherit',
  });
}

/**
 * Runs the trusted axiom audit (`scripts/lean-axiom-audit.lean`) over EVERY declaration in the
 * theorem modules after `lake build`, so a theorem that `formal-spec.json` does not list cannot rest
 * on `sorryAx` or any axiom outside propext / Classical.choice / Quot.sound either.
 */
export function runLeanAxiomAudit(
  lakeCmd: string,
  repoRoot: string,
  leanDir: string,
  envWithElan: NodeJS.ProcessEnv,
  stdio: 'inherit' | 'pipe' = 'inherit',
): void {
  const auditScript = path.join(repoRoot, 'scripts', 'lean-axiom-audit.lean');
  if (!fs.existsSync(auditScript)) {
    throw new Error(`Missing trusted axiom audit script at ${auditScript}`);
  }
  execFileSync(lakeCmd, ['env', 'lean', '--run', auditScript], {
    cwd: leanDir,
    env: envWithElan,
    stdio,
  });
}

/** The `nanoda_bin` configuration: our three axioms; any other axiom stays out of the environment. */
export function buildNanodaConfig(exportFilePath: string): Record<string, unknown> {
  return {
    export_file_path: exportFilePath,
    use_stdin: false,
    permitted_axioms: [...ALLOWED_AXIOMS],
    // `false`: an axiom such as the prelude's `sorryAx` is skipped, and a declaration that uses one
    // fails the check, so the external checker repeats the axiom audit on its own terms.
    unpermitted_axiom_hard_error: false,
    nat_extension: true,
    string_extension: true,
    print_success_message: true,
  };
}

/** The number of declarations `nanoda_bin` reports as checked without a type-checker error, or `null`. */
export function parseNanodaCheckedCount(stdout: string): number | null {
  const m = /Checked (\d+) declarations with no typechecker errors/.exec(stdout);
  return m ? Number(m[1]) : null;
}

/**
 * Phase 7, step 1 (ROADMAP): re-checks the built library outside the Lean elaborator, with the
 * checkers the pinned toolchain ships. `leanchecker` replays the `NeonCore` environment through
 * the kernel again; `leanexport` writes it out (with `Init`), and `nanoda_bin`, an independent
 * type checker written in Rust, checks every exported declaration. Run only after `lake build
 * --wfail` and the axiom audit have passed (Anti, team chat #276).
 */
export function runKernelRecheck(lakeCmd: string, leanDir: string, envWithElan: NodeJS.ProcessEnv): void {
  execFileSync(lakeCmd, ['env', 'leanchecker', 'NeonCore'], { cwd: leanDir, env: envWithElan, stdio: 'inherit' });
  console.log('leanchecker: NeonCore replayed through the kernel without error.');

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-kernel-recheck-'));
  try {
    const exportPath = path.join(workDir, 'NeonCore.export');
    const configPath = path.join(workDir, 'nanoda.json');
    const fd = fs.openSync(exportPath, 'w');
    try {
      execFileSync(lakeCmd, ['env', 'leanexport', 'NeonCore'], {
        cwd: leanDir,
        env: envWithElan,
        stdio: ['ignore', fd, 'inherit'],
        maxBuffer: 1024 * 1024,
      });
    } finally {
      fs.closeSync(fd);
    }
    fs.writeFileSync(configPath, JSON.stringify(buildNanodaConfig(exportPath), null, 2));
    const stdout = execFileSync(lakeCmd, ['env', 'nanoda_bin', configPath], {
      cwd: leanDir,
      env: envWithElan,
      encoding: 'utf-8',
      maxBuffer: 64 * 1024 * 1024,
    });
    const checked = parseNanodaCheckedCount(stdout);
    if (checked === null || checked === 0) {
      throw new Error(`nanoda_bin did not report a successful check:\n${stdout.slice(0, 2000)}`);
    }
    console.log(`nanoda_bin: checked ${checked} exported declarations (NeonCore with Init) with no type-checker errors.`);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const checkAstOnly = args.has('--check-ast');
  const writeSpec = args.has('--write-spec');
  const checkSpec = args.has('--check-spec') || (!writeSpec && !checkAstOnly);

  const repoRoot = process.cwd();
  const leanDir = path.join(repoRoot, 'lean-core');
  const specPath = path.join(repoRoot, 'public', 'formal-spec.json');
  const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf-8')) as {
    version: string;
  };

  if (!fs.existsSync(leanDir)) {
    throw new Error(`Missing lean-core directory at ${leanDir}`);
  }

  const sorryHits = scanLeanFilesForSorry(leanDir);
  if (sorryHits.length > 0) {
    throw new Error(
      `Found forbidden placeholder(s) in lean-core: ${sorryHits.map((h) => `${h.file}:${h.token}`).join(', ')}`,
    );
  }
  const tokenHits = scanTheoremModulesDir(leanDir);
  if (tokenHits.length > 0) {
    throw new Error(
      `Found forbidden theorem token(s) before build: ${tokenHits.map((h) => `${h.file}:${h.token}`).join(', ')}`,
    );
  }

  const lakeCmd = resolveElanTool('lake');
  const envWithElan = {
    ...process.env,
    PATH: `${path.join(os.homedir(), '.elan', 'bin')}${path.delimiter}${process.env.PATH ?? ''}`,
  };

  if (args.has('--kernel-recheck-only')) {
    // Expects the build of a preceding --check-spec run in the same checkout.
    runKernelRecheck(lakeCmd, leanDir, envWithElan);
    return;
  }

  runLeanAstGate(lakeCmd, repoRoot, leanDir, envWithElan);
  if (checkAstOnly) {
    return;
  }

  // `--wfail`: a warning fails the build, so `declaration uses sorry` (from `stop`, `apply?`, ...)
  // cannot slip through as a mere warning.
  execFileSync(lakeCmd, ['build', '--wfail', 'NeonCore', 'margolus-oracle'], {
    cwd: leanDir,
    env: envWithElan,
    stdio: 'inherit',
  });
  runLeanAxiomAudit(lakeCmd, repoRoot, leanDir, envWithElan);

  const axiomsStdout = execFileSync(lakeCmd, ['env', 'lean', 'NeonCore/VerifyAxioms.lean'], {
    cwd: leanDir,
    env: envWithElan,
    encoding: 'utf-8',
  });

  const { theorems, disallowedAxioms } = parseAxiomsOutput(axiomsStdout);
  if (theorems.length < 20) {
    throw new Error(`Expected >= 20 audited theorems from VerifyAxioms.lean, got ${theorems.length}.`);
  }
  if (disallowedAxioms.length > 0) {
    throw new Error(`Disallowed / custom Lean axioms detected: ${disallowedAxioms.join(', ')}`);
  }

  const toolchain = fs
    .readFileSync(path.join(leanDir, 'lean-toolchain'), 'utf-8')
    .replace(/\r?\n/g, '')
    .trim();
  const versionMatch = toolchain.match(/v?(\d+\.\d+\.\d+)$/);
  const leanVersion = versionMatch ? versionMatch[1] : toolchain;
  const formalSpecHash = computeFormalSpecHash(leanDir);

  const manifest: FormalSpecManifest = {
    schemaVersion: 1,
    version: pkg.version,
    leanToolchain: toolchain,
    leanVersion,
    mathlibFree: true,
    oracleBinaryName: 'margolus-oracle',
    formalSpecHash,
    sorryCount: 0,
    customAxioms: [],
    allowedAxioms: [...ALLOWED_AXIOMS],
    theorems,
  };

  const rendered = `${JSON.stringify(manifest, null, 2)}\n`;

  if (writeSpec) {
    fs.writeFileSync(specPath, rendered, 'utf-8');
    console.log(
      `Wrote ${specPath} (${theorems.length} theorems, 0 sorry, standard axioms only, hash ${formalSpecHash.slice(0, 12)}...).`,
    );
    return;
  }

  if (checkSpec) {
    if (!fs.existsSync(specPath)) {
      throw new Error(`Missing ${specPath}. Run \`npm run verify:lean:write\` first.`);
    }
    const existingRaw = fs.readFileSync(specPath, 'utf-8').replace(/\r\n/g, '\n');
    const existing = JSON.parse(existingRaw) as FormalSpecManifest;
    if (existing.formalSpecHash !== formalSpecHash) {
      throw new Error(
        `formalSpecHash mismatch: public/formal-spec.json has ${existing.formalSpecHash}, expected ${formalSpecHash}. Run \`npm run verify:lean:write\`.`,
      );
    }
    if (existing.version !== pkg.version) {
      throw new Error(
        `formal-spec.json version mismatch: has ${existing.version}, package.json has ${pkg.version}.`,
      );
    }
    if (existing.sorryCount !== 0 || (existing.customAxioms?.length ?? 0) !== 0) {
      throw new Error('formal-spec.json records non-zero sorryCount or customAxioms.');
    }
    if (!Array.isArray(existing.theorems) || existing.theorems.length < theorems.length) {
      throw new Error(
        `formal-spec.json theorem count (${existing.theorems?.length ?? 0}) must be >= VerifyAxioms.lean baseline (${theorems.length}).`,
      );
    }

    const declaredMap = new Map<string, string[]>();
    for (const rec of existing.theorems) {
      if (!rec || typeof rec.name !== 'string' || !Array.isArray(rec.axioms)) {
        throw new Error('formal-spec.json contains a malformed theorem entry.');
      }
      if (declaredMap.has(rec.name)) {
        throw new Error(`formal-spec.json contains duplicate theorem "${rec.name}".`);
      }
      declaredMap.set(rec.name, rec.axioms);
    }

    for (const baseline of theorems) {
      const listed = declaredMap.get(baseline.name);
      if (!listed) {
        throw new Error(`formal-spec.json dropped baseline theorem "${baseline.name}".`);
      }
      if (!sameStringArray(listed, baseline.axioms)) {
        throw new Error(
          `formal-spec.json axioms mismatch for "${baseline.name}": declared [${listed.join(', ')}], baseline [${baseline.axioms.join(', ')}].`,
        );
      }
    }

    const auditedDeclared = auditTheoremListWithLean(
      lakeCmd,
      leanDir,
      envWithElan,
      existing.theorems.map((t) => t.name),
    );
    for (let i = 0; i < auditedDeclared.length; i += 1) {
      const actual = auditedDeclared[i];
      const listed = existing.theorems[i];
      if (!sameStringArray(listed.axioms, actual.axioms)) {
        throw new Error(
          `formal-spec.json axioms mismatch for "${actual.name}": declared [${listed.axioms.join(', ')}], actual [${actual.axioms.join(', ')}].`,
        );
      }
    }

    console.log(
      `Verified Lean 4 formal core (${auditedDeclared.length} theorems, ${theorems.length} baseline, 0 sorry, standard axioms only, hash ${formalSpecHash.slice(0, 12)}...).`,
    );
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
