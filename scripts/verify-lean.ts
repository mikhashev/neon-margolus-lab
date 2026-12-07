#!/usr/bin/env node
/**
 * Builds `lean-core/` (`margolus-oracle`), verifies all headline theorems in
 * `NeonCore/VerifyAxioms.lean` use zero `sorry` and only standard Lean axioms,
 * computes canonical LF-normalized SHA-256 `formalSpecHash`, and writes or
 * checks `public/formal-spec.json`.
 *
 * Usage:
 *   node scripts/verify-lean.ts --write-spec
 *   node scripts/verify-lean.ts --check-spec
 */

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const ALLOWED_AXIOMS = ['propext', 'Classical.choice', 'Quot.sound'] as const;
const ALLOWED_AXIOM_SET = new Set<string>(ALLOWED_AXIOMS);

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

function stripLeanCommentsAndStrings(src: string): string {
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

    if (/error:|sorryAx/i.test(line)) {
      throw new Error(`Unexpected axiom-check output: ${line}`);
    }
  }

  return {
    theorems,
    disallowedAxioms: [...disallowed].sort(),
  };
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const writeSpec = args.has('--write-spec');
  const checkSpec = args.has('--check-spec') || !writeSpec;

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

  const lakeCmd = resolveElanTool('lake');
  const envWithElan = {
    ...process.env,
    PATH: `${path.join(os.homedir(), '.elan', 'bin')}${path.delimiter}${process.env.PATH ?? ''}`,
  };

  execFileSync(lakeCmd, ['build'], {
    cwd: leanDir,
    env: envWithElan,
    stdio: 'inherit',
  });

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
    if (existing.theorems.length !== theorems.length) {
      throw new Error(
        `formal-spec.json theorem count (${existing.theorems.length}) does not match VerifyAxioms.lean (${theorems.length}).`,
      );
    }
    console.log(
      `Verified Lean 4 formal core (${theorems.length} theorems, 0 sorry, standard axioms only, hash ${formalSpecHash.slice(0, 12)}...).`,
    );
  }
}

main();
