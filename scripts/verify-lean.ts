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
import { execFileSync, spawnSync } from 'node:child_process';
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
 * Every module of the built `NeonCore` library, read from its `.olean` files under
 * `.lake/build/lib/lean`: `NeonCore` and `NeonCore.*`, sorted. These are the modules
 * `leanchecker NeonCore` selects by prefix; a module that was not built has no `.olean` and is
 * not listed.
 */
export function listBuiltNeonCoreModules(leanDir: string): string[] {
  const libDir = path.join(leanDir, '.lake', 'build', 'lib', 'lean');
  const modules: string[] = [];
  if (fs.existsSync(path.join(libDir, 'NeonCore.olean'))) {
    modules.push('NeonCore');
  }
  const walk = (dir: string, prefix: string): void => {
    if (!fs.existsSync(dir)) {
      return;
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        walk(path.join(dir, entry.name), `${prefix}.${entry.name}`);
      } else if (entry.name.endsWith('.olean')) {
        modules.push(`${prefix}.${entry.name.slice(0, -'.olean'.length)}`);
      }
    }
  };
  walk(path.join(libDir, 'NeonCore'), 'NeonCore');
  return modules.sort();
}

/**
 * How a child process ended, in words a CI log can be read by: `exit status 0`, `killed by
 * SIGKILL`, or `exit status 139 (128 + 11, SIGSEGV)`. A shell or `lake env` reports a child killed
 * by signal N as status 128 + N, so such a status is decoded too.
 */
export function describeExit(status: number | null, signal: NodeJS.Signals | null): string {
  if (signal !== null) {
    return `killed by ${signal}`;
  }
  if (status === null) {
    return 'no exit status';
  }
  if (status > 128 && status < 160) {
    const signalNumber = status - 128;
    const name = Object.entries(os.constants.signals).find(([, n]) => n === signalNumber)?.[0];
    return `exit status ${status} (128 + ${signalNumber}${name ? `, ${name}` : ''})`;
  }
  return `exit status ${status}`;
}

/**
 * Runs `lake env <args>` and returns its stdout; on failure throws with the exit status, the
 * signal and the start of stderr, so a CI log says how the checker ended.
 */
function runLakeEnvChecker(
  lakeCmd: string,
  args: string[],
  leanDir: string,
  envWithElan: NodeJS.ProcessEnv,
  stdout: 'pipe' | number = 'pipe',
): string {
  const result = spawnSync(lakeCmd, ['env', ...args], {
    cwd: leanDir,
    env: envWithElan,
    encoding: 'utf-8',
    stdio: ['ignore', stdout, 'pipe'],
    maxBuffer: 64 * 1024 * 1024,
  });
  const command = `lake env ${args.join(' ')}`;
  if (result.error) {
    throw new Error(`${command} could not run: ${result.error.message}`);
  }
  const stderr = (result.stderr ?? '').trim();
  if (result.status !== 0) {
    throw new Error(
      `${command} failed: ${describeExit(result.status, result.signal)}${stderr ? `\n${stderr.slice(0, 2000)}` : ', no stderr'}`,
    );
  }
  if (stderr) {
    console.error(`${command} passed and wrote to stderr:\n${stderr.slice(0, 2000)}`);
  }
  return result.stdout ?? '';
}

/**
 * The `leanchecker` calls for the built modules, one module per call. A module whose name prefixes
 * another listed module gets `--fresh`, the only way to select it alone: without it, `leanchecker`
 * replays every module under that prefix in one process, each with an import of its own, which
 * can segfault (see `runKernelRecheck`).
 */
export function planLeancheckerCalls(modules: string[]): string[][] {
  return modules.map((module) =>
    modules.some((other) => other.startsWith(`${module}.`)) ? ['leanchecker', '--fresh', module] : ['leanchecker', module],
  );
}

/**
 * Phase 7, step 1 (ROADMAP): re-checks the built library outside the Lean elaborator, with the
 * checkers the pinned toolchain ships. `leanchecker` replays each `NeonCore` module through the
 * kernel again; `leanexport` writes the environment out (with `Init`), and `nanoda_bin`, an
 * independent type checker written in Rust, checks every exported declaration. Run only after
 * `lake build --wfail` and the axiom audit have passed (Anti, team chat #276).
 *
 * `leanchecker` gets one module per call, so no process imports more than once. On the pinned
 * toolchain v4.36.0 a second import in one process can segfault: `findOLean`'s root cache keeps a
 * `Name` from an `.olean` region the first import freed (lean4 issue #16267; fixed by #16320 on
 * master and in v4.37.0-rc1, not in v4.36.0). Without `--fresh`, `checkOlean` in the toolchain's
 * `LeanChecker.lean` replays every module the given name prefixes, each through
 * `replayFromImports` (an import of its own, then `freeRegions`), as parallel tasks; the crash
 * needs no parallelism (two imports in sequence on the main thread crash in 10 of 10 runs; Zcode,
 * team chat #44). The old single call crashed on Windows in 14 of 15 runs on a four-thread pool
 * (`LEAN_NUM_THREADS=4`; 10 of 10 Zcode, #18; 4 of 5 CC, #19), at random on the default pool, and
 * on Linux CI in both runs before this change (b13d20f, 0adf317). `--fresh` selects exactly one
 * module and imports once, so the root `NeonCore`, whose name prefixes the others, is checked with
 * it: all its constants, `Init` included, into an empty environment. That one call costs about as
 * much as all the others together (about 35 s of the step's 75 s in a Linux container).
 * `NeonCore.Main` is outside the root's imports, so only its own call checks it. The plan stays
 * correct on a toolchain with the fix.
 */
export function runKernelRecheck(lakeCmd: string, leanDir: string, envWithElan: NodeJS.ProcessEnv): void {
  const modules = listBuiltNeonCoreModules(leanDir);
  if (modules.length === 0) {
    throw new Error(`No built NeonCore modules under ${leanDir}/.lake/build/lib/lean; run --check-spec first.`);
  }
  const calls = planLeancheckerCalls(modules);
  for (const args of calls) {
    runLakeEnvChecker(lakeCmd, args, leanDir, envWithElan);
  }
  const checked = calls.map((args) => {
    const module = args[args.length - 1];
    return args.includes('--fresh') ? `${module} with --fresh` : module;
  });
  console.log(`leanchecker: ${modules.length} NeonCore module(s) replayed through the kernel without error, one per call (${checked.join(', ')}).`);

  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-kernel-recheck-'));
  try {
    const exportPath = path.join(workDir, 'NeonCore.export');
    const configPath = path.join(workDir, 'nanoda.json');
    const fd = fs.openSync(exportPath, 'w');
    try {
      runLakeEnvChecker(lakeCmd, ['leanexport', 'NeonCore'], leanDir, envWithElan, fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.writeFileSync(configPath, JSON.stringify(buildNanodaConfig(exportPath), null, 2));
    const stdout = runLakeEnvChecker(lakeCmd, ['nanoda_bin', configPath], leanDir, envWithElan);
    const checked = parseNanodaCheckedCount(stdout);
    if (checked === null || checked === 0) {
      throw new Error(`nanoda_bin did not report a successful check:\n${stdout.slice(0, 2000)}`);
    }
    console.log(`nanoda_bin: checked ${checked} exported declarations (NeonCore with Init) with no type-checker errors.`);
    // The whole report, so a note beside the count (such as its pretty printer errors) reaches the log.
    console.log(`nanoda_bin said: ${stdout.trim().replace(/\s+/g, ' ').slice(0, 2000)}`);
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
