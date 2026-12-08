#!/usr/bin/env node
/**
 * Pre-build security gate for Lean 4 theorem PRs (ADR-002 D5):
 * 1. Enforces a strict single-level file allowlist, rejects renames (`--no-renames`),
 *    and rejects symlinks (`120000` git mode & `lstat` check) before any untrusted
 *    build or copy occurs.
 * 2. Properly lexes Lean comments (line & nested block), Char literals, string
 *    literals, attributes (`@[...]`), `#` commands (only `#[` array literals are
 *    allowed), metaprogramming `%` elaborators, and bidi/guillemet obfuscations.
 * 3. Enforces a strict top-level command allowlist plus forbidden-token/construct
 *    rejection across theorem modules (`NeonCore.lean`, flat `NeonCore/*.lean`
 *    excluding `Main.lean` and `VerifyAxioms.lean`), and validates `VerifyAxioms.lean`
 *    strictly when present.
 * 4. Supports `--apply-pr-files <targetDir>` so CI runs the gate solely from the
 *    trusted base checkout and overlays only validated PR files into workspace.
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWED_TOP_LEVEL_COMMANDS = [
  'import',
  'namespace',
  'section',
  'end',
  'variable',
  'universe',
  'private',
  'protected',
  'abbrev',
  'def',
  'theorem',
  'lemma',
  'structure',
  'inductive',
  'example',
] as const;

export const ALLOWED_DECLARATION_COMMANDS = [
  'abbrev',
  'def',
  'theorem',
  'lemma',
  'structure',
  'inductive',
  'example',
] as const;

export const ALLOWED_LEAN_ATTRIBUTES = new Set<string>([
  'simp',
  'reducible',
  'irreducible',
  'ext',
]);

export const FORBIDDEN_THEOREM_TOKENS = [
  'sorry',
  'admit',
  'axiom',
  'opaque',
  'unsafe',
  'partial',
  'extern',
  'implemented_by',
  'native_decide',
  'sorryAx',
  'ofReduceBool',
  'ofReduceNat',
  'elab',
  'elab_rules',
  'macro',
  'macro_rules',
  'syntax',
  'declare_syntax_cat',
  'notation',
  'infix',
  'infixl',
  'infixr',
  'prefix',
  'postfix',
  'run_cmd',
  'run_elab',
  'run_tac',
  'run_meta',
  'by_elab',
  'include_str',
  'init',
  'builtin_init',
  // Closes the goal with sorryAx although the source never says sorry (Init macro `repeat sorry`).
  'stop',
  'csimp',
  'initialize',
  'builtin_initialize',
  'set_option',
  'attribute',
  'register_option',
  'register_simp_attr',
  'register_linter_set',
  'register_tactic_tag',
  'tactic_extension',
  'add_decl_doc',
  'recommended_spelling',
  'binder_predicate',
  'command_elab',
  'term_elab',
  'tactic',
  'deriving',
  'open',
  'export',
  'local',
  'scoped',
  'mutual',
  'noncomputable',
  'meta',
  'prelude',
  'module',
  'constant',
  'instance',
  'class',
  'coinductive',
  'unif_hint',
  'seal',
  'unseal',
  'unsafeCast',
  'simproc',
  'dsimproc',
  'builtin_simproc',
  'builtin_dsimproc',
  'init_quot',
  'Lean',
  'IO',
  'BaseIO',
  'EIO',
  'System',
  'Task',
  'MetaM',
  'TacticM',
  'TermElabM',
  'CommandElabM',
  'CoreM',
  'MacroM',
] as const;

const FORBIDDEN_TOKEN_SET = new Set<string>(FORBIDDEN_THEOREM_TOKENS);

/** Stems of search tactics that close an unsolved goal with sorryAx (`apply?`, `try?`, ...). */
export const SORRY_SEARCH_TACTIC_STEMS = new Set<string>([
  'apply',
  'exact',
  'try',
  'simp',
  'simp_all',
  'dsimp',
  'rw',
  'aesop',
  'hint',
  'decide',
  'omega',
  'grind',
  // The rest of the search tactics, attributes and commands ending in ? in Lean 4.36 Init
  // (Anti's review of b21495f, team chat #267).
  'simpa',
  'bv_decide',
  'by',
  'cases',
  'finish',
  'lia',
  'recall',
  'termination_by',
]);
const ALLOWED_DECLARATION_SET = new Set<string>(ALLOWED_DECLARATION_COMMANDS);
const MODIFIER_DECLARATION_SET = new Set<string>(['abbrev', 'def', 'theorem', 'lemma', 'structure', 'inductive']);

const THEOREM_SUBPATH_REGEX = /^lean-core\/NeonCore\/[A-Za-z0-9_]+\.lean$/;
const ORACLE_MAIN_PATH = 'lean-core/NeonCore/Main.lean';
const VERIFY_AXIOMS_PATH = 'lean-core/NeonCore/VerifyAxioms.lean';
const DISALLOWED_NEONCORE_FILES = new Set<string>([ORACLE_MAIN_PATH, VERIFY_AXIOMS_PATH]);
const FIXED_ALLOWED_PATHS = new Set<string>(['lean-core/NeonCore.lean', 'public/formal-spec.json']);

const VALID_IMPORT_REGEX = /^NeonCore\.[A-Za-z][A-Za-z0-9_]*$/;
const VALID_DOTTED_IDENT_REGEX = /^[A-Za-z_][A-Za-z0-9_']*(?:\.[A-Za-z_][A-Za-z0-9_']*)*$/;
const VALID_SIMPLE_IDENT_REGEX = /^[A-Za-z_][A-Za-z0-9_']*$/;

export interface ForbiddenTokenHit {
  file: string;
  token: string;
}

export interface TheoremPrPathCheckResult {
  ok: boolean;
  checkedPaths: string[];
  disallowedPaths: string[];
}

export interface GitDiffRawEntry {
  oldMode: string;
  newMode: string;
  status: string;
  path: string;
}

export interface PrGitDiffCheckResult extends TheoremPrPathCheckResult {
  entries: GitDiffRawEntry[];
  specialModePaths: string[];
}

interface LeanToken {
  kind: 'ident' | 'attr' | 'symbol' | 'hash_array' | 'char' | 'string';
  value: string;
  line: number;
  col: number;
}

interface LexResult {
  stripped: string;
  tokens: LeanToken[];
  errors: string[];
}

/**
 * Normalizes a repository-relative path with forward slashes cleanly.
 */
export function normalizeRepoPath(rawPath: string): string {
  return rawPath.trim().replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * Returns true iff `rawPath` is inside the hardened ADR-002 D5 theorem PR allowlist.
 * Permits only `lean-core/NeonCore.lean`, `public/formal-spec.json`, and flat
 * single-level modules under `lean-core/NeonCore/<Name>.lean` except `Main.lean`
 * and `VerifyAxioms.lean`.
 */
export function isAllowedTheoremPrPath(rawPath: string): boolean {
  const norm = normalizeRepoPath(rawPath);
  if (!norm || norm.startsWith('/') || norm.includes('..')) {
    return false;
  }
  if (FIXED_ALLOWED_PATHS.has(norm)) {
    return true;
  }
  if (DISALLOWED_NEONCORE_FILES.has(norm)) {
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
 * Parses `git diff --no-renames --raw -z <range>` output safely, rejecting renames,
 * symlinks (`120000`), submodules (`160000`), empty diffs, and disallowed paths.
 */
export function inspectPrGitDiff(repoDir: string, range: string): PrGitDiffCheckResult {
  const rawBuf = execFileSync('git', ['diff', '--no-renames', '--raw', '-z', range], {
    cwd: repoDir,
    encoding: 'utf-8',
  });

  const parts = rawBuf.split('\0').filter((p) => p.length > 0);
  const entries: GitDiffRawEntry[] = [];
  const specialModePaths: string[] = [];

  for (let i = 0; i < parts.length; i += 2) {
    const meta = parts[i];
    const filePath = parts[i + 1];
    if (!meta || filePath === undefined) {
      throw new Error(`Malformed git diff --raw -z record near "${meta ?? ''}".`);
    }
    const match = meta.match(/^:([0-7]{6})\s+([0-7]{6})\s+[0-9a-f]+\s+[0-9a-f]+\s+([A-Z])(\d*)$/);
    if (!match) {
      throw new Error(`Unrecognized git diff --raw header: "${meta}" for path "${filePath}".`);
    }
    const oldMode = match[1];
    const newMode = match[2];
    const status = match[3];
    const normPath = normalizeRepoPath(filePath);
    entries.push({ oldMode, newMode, status, path: normPath });

    if (
      oldMode === '120000' ||
      newMode === '120000' ||
      oldMode === '160000' ||
      newMode === '160000' ||
      status === 'R' ||
      status === 'C' ||
      status === 'T'
    ) {
      specialModePaths.push(`${normPath}(${oldMode}->${newMode}:${status})`);
    }
  }

  const pathCheck = checkTheoremPrPaths(entries.map((e) => e.path));
  const disallowedPaths = [...pathCheck.disallowedPaths];
  for (const special of specialModePaths) {
    disallowedPaths.push(special);
  }

  return {
    ok: pathCheck.ok && specialModePaths.length === 0,
    checkedPaths: pathCheck.checkedPaths,
    disallowedPaths,
    entries,
    specialModePaths,
  };
}

function isAsciiPrimePrefix(ch: string | undefined): boolean {
  if (!ch) return false;
  return /[A-Za-z0-9_]/.test(ch);
}

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_']/.test(ch);
}

/**
 * Lexes a Lean 4 theorem module cleanly:
 * - Strips `-- ...` line comments and nested `/- ... -/` block comments.
 * - Rejects ALL `"` string delimiters and ALL `'` outside ASCII primed identifiers
 *   (`[A-Za-z0-9_]'`) and index proof terms (`]'[A-Za-z_]`), eliminating lexer
 *   desync / raw-string / Char-literal bypasses completely at pre-build time.
 * - Rejects NUL/bidi chars, guillemets, `#` directives other than `#[`,
 *   disallowed `@[...]` attributes, and `%` metaprogramming elaborators.
 */
export function lexLeanTheoremSource(src: string): LexResult {
  const errors: string[] = [];
  const tokens: LeanToken[] = [];
  let stripped = '';

  let i = 0;
  let line = 1;
  let col = 0;
  let blockDepth = 0;
  let inLineComment = false;

  const pushError = (tag: string): void => {
    if (!errors.includes(tag)) {
      errors.push(tag);
    }
  };

  while (i < src.length) {
    const ch = src[i];
    const next = i + 1 < src.length ? src[i + 1] : '';

    if (ch === '\0') {
      pushError('nul_byte');
      i += 1;
      continue;
    }
    if ((ch >= '\u202A' && ch <= '\u202E') || (ch >= '\u2066' && ch <= '\u2069')) {
      pushError('bidi_control_char');
      i += 1;
      continue;
    }
    if (ch === '«' || ch === '»') {
      pushError('guillemet_identifier');
      i += 1;
      col += 1;
      continue;
    }

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        stripped += '\n';
        line += 1;
        col = 0;
      } else {
        col += 1;
      }
      i += 1;
      continue;
    }

    if (blockDepth > 0) {
      if (ch === '/' && next === '-') {
        blockDepth += 1;
        i += 2;
        col += 2;
        continue;
      }
      if (ch === '-' && next === '/') {
        blockDepth -= 1;
        i += 2;
        col += 2;
        continue;
      }
      if (ch === '\n') {
        stripped += '\n';
        line += 1;
        col = 0;
      } else {
        col += 1;
      }
      i += 1;
      continue;
    }

    if (ch === '\r') {
      i += 1;
      continue;
    }

    if (ch === '\n') {
      stripped += '\n';
      i += 1;
      line += 1;
      col = 0;
      continue;
    }

    if (ch === ' ' || ch === '\t') {
      stripped += ch;
      i += 1;
      col += 1;
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      i += 2;
      col += 2;
      continue;
    }

    if (ch === '/' && next === '-') {
      const third = i + 2 < src.length ? src[i + 2] : '';
      if (third === '-') {
        // Lean 4 lexes `/--` as a 3-char doc-comment opener (`/--/` does NOT self-close).
        pushError('doc_comment_forbidden');
        blockDepth = 1;
        i += 3;
        col += 3;
        continue;
      }
      if (third === '!') {
        // Lean 4 lexes `/-!` as a 3-char module-doc opener (`/-!/` does NOT self-close).
        blockDepth = 1;
        i += 3;
        col += 3;
        continue;
      }
      blockDepth = 1;
      i += 2;
      col += 2;
      continue;
    }

    // Theorem modules must contain zero string delimiters outside comments.
    if (ch === '"') {
      pushError('string_literal_forbidden');
      tokens.push({ kind: 'symbol', value: ch, line, col });
      stripped += ch;
      i += 1;
      col += 1;
      continue;
    }

    // Reject all `'` except index proof syntax `]'[A-Za-z_]` (primed idents already lex below).
    if (ch === "'") {
      const prev = i > 0 ? src[i - 1] : undefined;
      const allowedIndexProof = prev === ']' && isIdentStart(next);
      if (!allowedIndexProof && !isAsciiPrimePrefix(prev)) {
        pushError('char_or_quote_forbidden');
      }
      tokens.push({ kind: 'symbol', value: ch, line, col });
      stripped += ch;
      i += 1;
      col += 1;
      continue;
    }

    // Hash constructs: allow `#[` array literals, reject all `#command` directives
    if (ch === '#') {
      if (next === '[') {
        tokens.push({ kind: 'hash_array', value: '#[', line, col });
        stripped += '#[';
        i += 2;
        col += 2;
        continue;
      }
      pushError('hash_command');
      stripped += '#';
      i += 1;
      col += 1;
      continue;
    }

    // Attributes: allow only exact simple attribute names in ALLOWED_LEAN_ATTRIBUTES
    if (ch === '@' && next === '[') {
      const tokLine = line;
      const tokCol = col;
      const closeIdx = src.indexOf(']', i + 2);
      if (closeIdx === -1) {
        pushError('unclosed_attribute');
        break;
      }
      const rawBody = src.slice(i + 2, closeIdx);
      const newlineOffset = rawBody.indexOf('\n');
      if (newlineOffset !== -1) {
        pushError('disallowed_attribute:multiline');
      } else {
        const parts = rawBody.split(',').map((part) => part.trim()).filter(Boolean);
        if (parts.length === 0) {
          pushError('disallowed_attribute:empty');
        } else {
          for (const attr of parts) {
            if (!ALLOWED_LEAN_ATTRIBUTES.has(attr)) {
              pushError(`disallowed_attribute:${attr.split(/\s+/)[0] || attr}`);
            }
          }
        }
      }
      tokens.push({
        kind: 'attr',
        value: `@[${rawBody.trim()}]`,
        line: tokLine,
        col: tokCol,
      });
      stripped += ' ';
      for (let k = i; k <= closeIdx; k += 1) {
        if (src[k] === '\n') {
          line += 1;
          col = 0;
        } else if (src[k] !== '\r') {
          col += 1;
        }
      }
      i = closeIdx + 1;
      continue;
    }

    // Identifiers and dotted suffixes
    if (isIdentStart(ch)) {
      const tokLine = line;
      const tokCol = col;
      let j = i + 1;
      while (j < src.length && isIdentPart(src[j])) {
        j += 1;
      }
      const ident = src.slice(i, j);
      // Reject Lean metaprogramming quotation/elaborator syntax (`ident%`)
      if (j < src.length && src[j] === '%') {
        pushError(`metaprogram_elaborator:${ident}%`);
      }
      tokens.push({ kind: 'ident', value: ident, line: tokLine, col: tokCol });
      stripped += ident;
      col += j - i;
      i = j;
      continue;
    }

    // Symbols and operators
    tokens.push({ kind: 'symbol', value: ch, line, col });
    stripped += ch;
    i += 1;
    col += 1;
  }

  if (blockDepth > 0) {
    pushError('unclosed_block_comment');
  }

  return { stripped, tokens, errors };
}

/**
 * Removes Lean line comments (`-- ...`), arbitrarily nested block comments
 * (`/- ... -/`), and string literals (`"..."`) cleanly for general files
 * (including `Main.lean`, which legitimately contains strings).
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
      const third = i + 2 < src.length ? src[i + 2] : '';
      blockDepth = 1;
      i += third === '-' || third === '!' ? 3 : 2;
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

function addHit(hits: ForbiddenTokenHit[], seen: Set<string>, fileLabel: string, token: string): void {
  if (!seen.has(token)) {
    seen.add(token);
    hits.push({ file: fileLabel, token });
  }
}

function reconstructDottedIdent(lineTokens: readonly LeanToken[], startIdx: number): {
  dotted: string;
  nextIdx: number;
} | null {
  const first = lineTokens[startIdx];
  if (!first || first.kind !== 'ident') return null;
  let dotted = first.value;
  let idx = startIdx + 1;
  while (
    idx + 1 < lineTokens.length &&
    lineTokens[idx].kind === 'symbol' &&
    lineTokens[idx].value === '.' &&
    lineTokens[idx + 1].kind === 'ident' &&
    lineTokens[idx].col === lineTokens[idx - 1].col + lineTokens[idx - 1].value.length &&
    lineTokens[idx + 1].col === lineTokens[idx].col + 1
  ) {
    dotted += `.${lineTokens[idx + 1].value}`;
    idx += 2;
  }
  return { dotted, nextIdx: idx };
}

/**
 * Validates a theorem module against:
 * - Lexical integrity (comments, Char literals, strings, attributes, `#`, `%`, bidi/guillemets)
 * - Strict forbidden token & tactic/option constructs (`+native`, `-kernel`, `decide (`)
 * - Strict top-level command allowlist (on `col === 0` or whenever `expectCommand` holds)
 */
export function scanLeanSourceForForbiddenTokens(src: string, fileLabel: string): ForbiddenTokenHit[] {
  const lex = lexLeanTheoremSource(src);
  const hits: ForbiddenTokenHit[] = [];
  const seen = new Set<string>();

  for (const err of lex.errors) {
    addHit(hits, seen, fileLabel, err);
  }

  const tokens = lex.tokens;

  // Whole-stream forbidden tokens and construct guards (also catches same-line & indented bypasses)
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.kind === 'ident') {
      if (FORBIDDEN_TOKEN_SET.has(tok.value)) {
        addHit(hits, seen, fileLabel, tok.value);
      }
      // `apply?`, `exact?`, `try?` and kin admit the goal when they find nothing. The lexer splits
      // `apply?` into `apply` and `?`, as it splits the function name `find?`, so only the
      // tactic stems are refused when `?` follows with no space.
      if (SORRY_SEARCH_TACTIC_STEMS.has(tok.value) && i + 1 < tokens.length) {
        const nextTok = tokens[i + 1];
        if (
          nextTok.kind === 'symbol' &&
          nextTok.value === '?' &&
          nextTok.line === tok.line &&
          nextTok.col === tok.col + tok.value.length
        ) {
          addHit(hits, seen, fileLabel, `${tok.value}?`);
        }
      }
      if (tok.value === 'decide' && i + 1 < tokens.length) {
        const nextTok = tokens[i + 1];
        if (nextTok.kind === 'symbol' && nextTok.value === '(') {
          addHit(hits, seen, fileLabel, 'decide_config');
        }
      }
    } else if (tok.kind === 'symbol' && i + 1 < tokens.length) {
      const nextTok = tokens[i + 1];
      if (tok.value === '+' && nextTok.kind === 'ident' && nextTok.value === 'native') {
        addHit(hits, seen, fileLabel, 'decide_native_flag');
      }
      if (tok.value === '-' && nextTok.kind === 'ident' && nextTok.value === 'kernel') {
        addHit(hits, seen, fileLabel, 'kernel_flag');
      }
    }
  }

  // Group tokens by physical source line and enforce strict top-level command allowlist
  const lineGroups: LeanToken[][] = [];
  let currentLine = -1;
  for (const tok of tokens) {
    if (tok.line !== currentLine) {
      currentLine = tok.line;
      lineGroups.push([tok]);
    } else {
      lineGroups[lineGroups.length - 1].push(tok);
    }
  }

  let expectCommand = true;

  for (const lineTokens of lineGroups) {
    const first = lineTokens[0];
    if (!first) continue;

    if (first.col !== 0 && !expectCommand) {
      continue;
    }

    let idx = 0;
    while (idx < lineTokens.length && lineTokens[idx].kind === 'attr') {
      idx += 1;
    }

    // Standalone `@[simp]` attribute line preceding a declaration
    if (idx === lineTokens.length) {
      expectCommand = true;
      continue;
    }

    const head = lineTokens[idx];
    if (head.kind !== 'ident') {
      addHit(hits, seen, fileLabel, `disallowed_command:${head.value}`);
      expectCommand = false;
      continue;
    }

    if (head.value === 'import') {
      const mod = reconstructDottedIdent(lineTokens, idx + 1);
      if (
        !mod ||
        mod.nextIdx !== lineTokens.length ||
        !VALID_IMPORT_REGEX.test(mod.dotted) ||
        mod.dotted === 'NeonCore.Main' ||
        mod.dotted === 'NeonCore.VerifyAxioms'
      ) {
        addHit(hits, seen, fileLabel, `disallowed_import:${mod?.dotted ?? '<invalid>'}`);
      }
      expectCommand = true;
      continue;
    }

    if (head.value === 'namespace') {
      const ns = reconstructDottedIdent(lineTokens, idx + 1);
      if (!ns || ns.nextIdx !== lineTokens.length || !VALID_DOTTED_IDENT_REGEX.test(ns.dotted)) {
        addHit(hits, seen, fileLabel, 'disallowed_command:namespace');
      }
      expectCommand = true;
      continue;
    }

    if (head.value === 'section') {
      if (idx + 1 < lineTokens.length) {
        const sec = lineTokens[idx + 1];
        if (
          lineTokens.length !== idx + 2 ||
          sec.kind !== 'ident' ||
          !VALID_SIMPLE_IDENT_REGEX.test(sec.value)
        ) {
          addHit(hits, seen, fileLabel, 'disallowed_command:section');
        }
      }
      expectCommand = true;
      continue;
    }

    if (head.value === 'end') {
      if (idx + 1 < lineTokens.length) {
        const ns = reconstructDottedIdent(lineTokens, idx + 1);
        if (!ns || ns.nextIdx !== lineTokens.length || !VALID_DOTTED_IDENT_REGEX.test(ns.dotted)) {
          addHit(hits, seen, fileLabel, 'disallowed_command:end');
        }
      }
      expectCommand = true;
      continue;
    }

    if (head.value === 'variable' || head.value === 'universe') {
      expectCommand = false;
      continue;
    }

    if (head.value === 'private' || head.value === 'protected') {
      const declTok = lineTokens[idx + 1];
      if (!declTok || declTok.kind !== 'ident' || !MODIFIER_DECLARATION_SET.has(declTok.value)) {
        addHit(hits, seen, fileLabel, `disallowed_command:${head.value}`);
      }
      expectCommand = false;
      continue;
    }

    if (ALLOWED_DECLARATION_SET.has(head.value)) {
      expectCommand = false;
      continue;
    }

    addHit(hits, seen, fileLabel, `disallowed_command:${head.value}`);
    expectCommand = false;
  }

  return hits;
}

/**
 * Strictly validates `NeonCore/VerifyAxioms.lean` if present so only
 * `import NeonCore.<Module>` and `#print axioms NeonCore.<Theorem>` lines exist.
 */
export function scanVerifyAxiomsFile(raw: string, fileLabel = 'NeonCore/VerifyAxioms.lean'): ForbiddenTokenHit[] {
  const hits: ForbiddenTokenHit[] = [];
  const seen = new Set<string>();
  const lex = lexLeanTheoremSource(raw);
  for (const err of lex.errors) {
    if (err !== 'hash_command') {
      addHit(hits, seen, fileLabel, err);
    }
  }

  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  let blockDepth = 0;
  for (const rawLine of lines) {
    // Strip comments line-by-line while keeping `#print axioms ...` intact
    let cleaned = '';
    for (let i = 0; i < rawLine.length; i += 1) {
      const ch = rawLine[i];
      const next = i + 1 < rawLine.length ? rawLine[i + 1] : '';
      if (blockDepth > 0) {
        if (ch === '/' && next === '-') {
          blockDepth += 1;
          i += 1;
        } else if (ch === '-' && next === '/') {
          blockDepth -= 1;
          i += 1;
        }
        continue;
      }
      if (ch === '-' && next === '-') {
        break;
      }
      if (ch === '/' && next === '-') {
        blockDepth += 1;
        i += 1;
        continue;
      }
      cleaned += ch;
    }

    const line = cleaned.trim();
    if (!line) continue;
    if (
      /^import\s+NeonCore\.[A-Za-z][A-Za-z0-9_]*$/.test(line) &&
      !line.endsWith('.Main') &&
      !line.endsWith('.VerifyAxioms')
    ) {
      continue;
    }
    if (/^#print\s+axioms\s+NeonCore\.[A-Za-z_][A-Za-z0-9_.']*(?:\.[A-Za-z_][A-Za-z0-9_.']*)*$/.test(line)) {
      continue;
    }
    addHit(hits, seen, fileLabel, `disallowed_verify_axioms_line:${line}`);
  }
  return hits;
}

/**
 * Scans all theorem modules under `leanDir` (`NeonCore.lean` and flat `NeonCore/*.lean`
 * excluding `NeonCore/Main.lean`, which hosts the CLI oracle loop) before any `lake build`.
 * Rejects symlinks (`lstat`) and nested subdirectories under `NeonCore/`.
 */
export function scanTheoremModulesDir(leanDir: string): ForbiddenTokenHit[] {
  const hits: ForbiddenTokenHit[] = [];

  if (fs.lstatSync(leanDir).isSymbolicLink()) {
    hits.push({ file: 'lean-core', token: 'symlink' });
    return hits;
  }

  const rootEntry = path.join(leanDir, 'NeonCore.lean');
  if (fs.existsSync(rootEntry)) {
    if (fs.lstatSync(rootEntry).isSymbolicLink()) {
      hits.push({ file: 'NeonCore.lean', token: 'symlink' });
    } else {
      const rawRoot = fs.readFileSync(rootEntry, 'utf-8');
      hits.push(...scanLeanSourceForForbiddenTokens(rawRoot, 'NeonCore.lean'));
    }
  }

  const coreDir = path.join(leanDir, 'NeonCore');
  if (!fs.existsSync(coreDir)) {
    return hits;
  }
  if (fs.lstatSync(coreDir).isSymbolicLink()) {
    hits.push({ file: 'NeonCore', token: 'symlink' });
    return hits;
  }

  const entries = fs.readdirSync(coreDir).sort((a, b) => a.localeCompare(b));
  for (const name of entries) {
    const full = path.join(coreDir, name);
    const rel = `NeonCore/${name}`;
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      hits.push({ file: rel, token: 'symlink' });
      continue;
    }
    if (stat.isDirectory()) {
      hits.push({ file: rel, token: 'nested_module_directory' });
      continue;
    }
    if (!stat.isFile() || !name.endsWith('.lean')) {
      continue;
    }
    if (rel === 'NeonCore/Main.lean') {
      continue;
    }
    const raw = fs.readFileSync(full, 'utf-8');
    if (rel === 'NeonCore/VerifyAxioms.lean') {
      hits.push(...scanVerifyAxiomsFile(raw, rel));
      continue;
    }
    hits.push(...scanLeanSourceForForbiddenTokens(raw, rel));
  }

  return hits;
}

/**
 * Applies validated allowlisted PR file changes from `sourceRepoDir` into `targetRepoDir`
 * ONLY after confirming regular files (never symlinks) and path containment.
 */
export function applyAllowedPrFiles(
  sourceRepoDir: string,
  targetRepoDir: string,
  entries: readonly GitDiffRawEntry[],
): string[] {
  const applied: string[] = [];
  const resolvedSourceRoot = path.resolve(sourceRepoDir);
  const resolvedTargetRoot = path.resolve(targetRepoDir);

  for (const entry of entries) {
    if (!isAllowedTheoremPrPath(entry.path)) {
      throw new Error(`Refusing to apply disallowed path: ${entry.path}`);
    }
    const srcPath = path.resolve(resolvedSourceRoot, entry.path);
    const dstPath = path.resolve(resolvedTargetRoot, entry.path);
    if (!srcPath.startsWith(`${resolvedSourceRoot}${path.sep}`)) {
      throw new Error(`Source path escapes repository root: ${entry.path}`);
    }
    if (!dstPath.startsWith(`${resolvedTargetRoot}${path.sep}`)) {
      throw new Error(`Target path escapes workspace root: ${entry.path}`);
    }

    if (entry.status === 'D') {
      if (fs.existsSync(dstPath)) {
        fs.unlinkSync(dstPath);
      }
      applied.push(`D ${entry.path}`);
      continue;
    }

    const stat = fs.lstatSync(srcPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Refusing non-regular or symlinked PR file: ${entry.path}`);
    }

    fs.mkdirSync(path.dirname(dstPath), { recursive: true });
    fs.copyFileSync(srcPath, dstPath);
    applied.push(`${entry.status} ${entry.path}`);
  }

  return applied;
}

function main(): void {
  const argv = process.argv.slice(2);
  let checkTokens = false;
  let repoDir = process.cwd();
  let leanDirOverride: string | undefined;
  let prRange: string | undefined;
  let explicitFiles: string[] | undefined;
  let applyTargetDir: string | undefined;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--check-tokens') {
      checkTokens = true;
    } else if (arg === '--repo-dir') {
      const next = argv[i + 1];
      if (!next) throw new Error('Missing value for --repo-dir.');
      repoDir = path.resolve(next);
      i += 1;
    } else if (arg === '--lean-dir') {
      const next = argv[i + 1];
      if (!next) throw new Error('Missing value for --lean-dir.');
      leanDirOverride = path.resolve(next);
      i += 1;
    } else if (arg === '--check-pr-paths') {
      const next = argv[i + 1];
      if (!next) throw new Error('Missing git revision range for --check-pr-paths.');
      prRange = next;
      i += 1;
    } else if (arg === '--apply-pr-files') {
      const next = argv[i + 1];
      if (!next) throw new Error('Missing target directory for --apply-pr-files.');
      applyTargetDir = path.resolve(next);
      i += 1;
    } else if (arg === '--files') {
      explicitFiles = argv.slice(i + 1);
      break;
    } else {
      throw new Error(
        `Unknown flag "${arg}". Supported: --check-tokens, --repo-dir <dir>, --lean-dir <dir>, --check-pr-paths <range>, --apply-pr-files <dir>, --files <p1>...`,
      );
    }
  }

  const leanDir = leanDirOverride ?? path.join(repoDir, 'lean-core');

  if (!checkTokens && prRange === undefined && explicitFiles === undefined && applyTargetDir === undefined) {
    checkTokens = true;
  }

  let gitEntries: GitDiffRawEntry[] | undefined;

  if (explicitFiles !== undefined) {
    const pathResult = checkTheoremPrPaths(explicitFiles);
    if (!pathResult.ok) {
      throw new Error(
        `Lean theorem PR path gate rejected disallowed path(s): ${pathResult.disallowedPaths.join(', ')}`,
      );
    }
    console.log(`Lean PR path allowlist passed (${pathResult.checkedPaths.length} file(s)).`);
  } else if (prRange !== undefined) {
    const diffResult = inspectPrGitDiff(repoDir, prRange);
    if (!diffResult.ok) {
      throw new Error(
        `Lean theorem PR path gate rejected disallowed path(s): ${diffResult.disallowedPaths.join(', ')}`,
      );
    }
    gitEntries = diffResult.entries;
    console.log(`Lean PR path allowlist passed (${diffResult.checkedPaths.length} file(s)).`);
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

  if (applyTargetDir !== undefined) {
    if (prRange === undefined || !checkTokens || !gitEntries) {
      throw new Error('--apply-pr-files requires both --check-pr-paths <range> and --check-tokens.');
    }
    const applied = applyAllowedPrFiles(repoDir, applyTargetDir, gitEntries);
    console.log(`Applied ${applied.length} verified PR file change(s) into ${applyTargetDir}.`);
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
