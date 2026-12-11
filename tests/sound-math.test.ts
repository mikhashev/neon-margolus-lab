import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cos, exp, exp2, sin } from '../src/core/sound/math.ts';
import { NOTE_FREQUENCY_HZ, noteFrequency } from '../src/core/sound/notes.ts';

// References computed to 80 significant digits with Python's decimal module from the exact binary value
// of each argument (exp from Decimal.exp, cos and sin from their Taylor series after reduction by pi / 2
// from Machin's formula), then rounded once to the nearest double. Not from Math.* of this engine.
const EXP: [number, number][] = [
  [-25, 1.3887943864964021e-11], [-10.5, 2.7536449349747158e-5], [-3.3, 0.036883167401240015],
  [-1, 0.36787944117144233], [-0.6931, 0.5000235908364827], [-0.1, 0.9048374180359595], [0, 1],
  [1e-8, 1.00000001], [0.25, 1.2840254166877414], [0.5, 1.6487212707001282], [1, 2.718281828459045],
  [2.0794415416798357, 7.999999999999998], [3.75, 42.52108200006278], [10, 22026.465794806718],
  [20.5, 799902177.4755054], [-0.16084954386379743, 0.8514201628588032],
  [700, 1.0142320547350045e304], [-700, 9.85967654375977e-305],
];
const COS: [number, number][] = [
  [0, 1], [1e-6, 0.9999999999995], [0.1, 0.9950041652780258], [0.5, 0.8775825618903728],
  [0.7853981633974483, 0.7071067811865476], [1, 0.5403023058681398], [1.5707963267948966, 6.123233995736766e-17],
  [2, -0.4161468365471424], [3, -0.9899924966004454], [3.141592653589793, -1], [4.5, -0.2107957994307797],
  [6, 0.960170286650366], [10, -0.8390715290764524], [100.25, 0.9607883312760612], [-2.5, -0.8011436155469337],
  [1e6, 0.9367521275331447], [-1e6, 0.9367521275331447],
];
const SIN: [number, number][] = [
  [0, 0], [1e-6, 9.999999999998333e-7], [0.1, 0.09983341664682815], [0.5, 0.479425538604203],
  [0.7853981633974483, 0.7071067811865475], [1, 0.8414709848078965], [1.5707963267948966, 1],
  [2, 0.9092974268256817], [3, 0.1411200080598672], [3.141592653589793, 1.2246467991473532e-16],
  [4.5, -0.977530117665097], [6, -0.27941549819892586], [10, -0.5440211108893698],
  [100.25, -0.2772828564548513], [-2.5, -0.5984721441039565],
  [1e6, -0.34999350217129294], [-1e6, 0.34999350217129294],
];
// Near a zero at |x| ~ 1e5 pi the error is absolute, from the reduction constant (|x| * 3.5e-27).
const NEAR_ZERO: [string, number, number][] = [['sin', 314159.2653589793, -3.3960653996302193e-11], ['cos', 314159.2653589793, 1]];
// 440 * 2^((p - 69) / 12), the equal-tempered frequency of MIDI note p, to 80 digits.
const NOTE_HZ: [number, number][] = [
  [0, 8.175798915643707], [21, 27.5], [36, 65.40639132514966], [57, 220], [60, 261.6255653005986],
  [69, 440], [81, 880], [86, 1174.6590716696303], [108, 4186.009044809578], [127, 12543.853951415977],
];

/** The spacing of doubles at |v|: the next double above |v| minus |v|. */
function ulp(v: number): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, Math.abs(v));
  view.setBigUint64(0, view.getBigUint64(0) + 1n);
  return view.getFloat64(0) - Math.abs(v);
}

/** Within four units in the last place of the reference, or 1e-22 absolute at a zero of the function. */
function close(got: number, want: number): boolean {
  return Math.abs(got - want) <= Math.max(4 * ulp(want), 1e-22);
}

describe('src/core/sound/math.ts (ADR-005 D3)', () => {
  it('computes e^x to a few units in the last place', () => {
    for (const [x, want] of EXP) expect(close(exp(x), want), `exp(${x}) = ${exp(x)}, want ${want}`).toBe(true);
  });

  it('computes cos and sin to a few units in the last place, zeros included', () => {
    for (const [x, want] of COS) expect(close(cos(x), want), `cos(${x}) = ${cos(x)}, want ${want}`).toBe(true);
    for (const [x, want] of SIN) expect(close(sin(x), want), `sin(${x}) = ${sin(x)}, want ${want}`).toBe(true);
  });

  it('keeps the absolute error near a zero far from the origin below 1e-21', () => {
    for (const [fn, x, want] of NEAR_ZERO) {
      const got = fn === 'sin' ? sin(x) : cos(x);
      expect(Math.abs(got - want), `${fn}(${x}) = ${got}, want ${want}`).toBeLessThanOrEqual(1e-21);
    }
  });

  it('gives 2^n exactly for every integer n from -1000 to 1000, and close values between', () => {
    let up = 1;
    let down = 1;
    for (let n = 0; n <= 1000; n += 1) {
      expect(exp2(n)).toBe(up);
      expect(exp2(-n)).toBe(down);
      up *= 2;
      down *= 0.5;
    }
    // references to 80 digits, as above
    for (const [y, want] of [[0.5, 1.4142135623730951], [-12.25, 0.0002052969763803014], [5.75, 53.81737057623773], [-0.3, 0.8122523963562356]]) {
      expect(close(exp2(y), want), `exp2(${y}) = ${exp2(y)}, want ${want}`).toBe(true);
    }
  });

  it('takes note frequencies from a table of correctly rounded literals', () => {
    expect(NOTE_FREQUENCY_HZ.length).toBe(128);
    for (const [p, want] of NOTE_HZ) expect(noteFrequency(p)).toBe(want);
    for (let p = 0; p + 12 < 128; p += 1) expect(NOTE_FREQUENCY_HZ[p + 12]).toBe(2 * NOTE_FREQUENCY_HZ[p]);
    for (let p = 1; p < 128; p += 1) expect(NOTE_FREQUENCY_HZ[p]).toBeGreaterThan(NOTE_FREQUENCY_HZ[p - 1]);
    expect(() => noteFrequency(60.5)).toThrow(RangeError);
    expect(() => noteFrequency(128)).toThrow(RangeError);
  });

  it('refuses arguments outside the stated ranges instead of losing accuracy', () => {
    expect(() => exp(800)).toThrow(RangeError);
    expect(() => exp(-800)).toThrow(RangeError);
    expect(() => exp(Number.NaN)).toThrow(RangeError);
    expect(() => exp(Number.POSITIVE_INFINITY)).toThrow(RangeError);
    expect(() => exp2(1009)).toThrow(RangeError);
    expect(() => cos(1e7)).toThrow(RangeError);
    expect(() => cos(-1e7)).toThrow(RangeError);
    expect(() => sin(Number.NEGATIVE_INFINITY)).toThrow(RangeError);
  });
});

// The allow-list of ADR-005 D3.1: in src/core/sound/ (every file, subfolders too) and in every module those
// files import, directly or not, only these Math members and no `**`; no package imports (a module
// elsewhere could bring its own Math.exp). `import type` brings no code and is not followed.
const ALLOWED_MATH = new Set(['floor', 'round', 'trunc', 'abs', 'min', 'max', 'sign', 'imul', 'sqrt', 'PI']);

/** The source with string literals and comments blanked, so neither hides nor fakes code. */
function codeOnly(source: string): string {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i += 1;
    } else if (c === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      out += ' ';
    } else if (c === "'" || c === '"' || c === '`') {
      i += 1;
      while (i < source.length && source[i] !== c) i += source[i] === '\\' ? 2 : 1;
      i += 1;
      out += '""';
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

function sourcesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sourcesUnder(path.join(dir, e.name)) : e.name.endsWith('.ts') ? [path.join(dir, e.name)] : [],
  );
}

describe('the operations allowed in src/core/sound/ (ADR-005 D3.1)', () => {
  const dir = path.join(process.cwd(), 'src', 'core', 'sound');
  const files = sourcesUnder(dir);

  it('has sources to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('sees through the tricks a plain search would miss', () => {
    const tricks = [
      'const { exp } = Math;',
      "const e = Math['exp'](1);",
      'const m = Math; m.exp(1);',
      'const e = Math /* gap */ .exp(1);',
      "const url = 'http://example.org'; const e = Math.exp(1);",
    ];
    for (const t of tricks) expect(violations(t), t).not.toEqual([]);
    expect(violations("const s = 'Math.exp ** 2'; const r = Math.round(1.5); // Math.exp")).toEqual([]);
  });

  for (const file of reachableFrom(files)) {
    it(`${path.relative(process.cwd(), file)} uses only allowed Math members and no **`, () => {
      expect(violations(fs.readFileSync(file, 'utf8'))).toEqual([]);
    });
  }
});

/** The given files and every module they import at run time, transitively; a package import is refused. */
function reachableFrom(roots: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length) {
    const file = queue.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    const source = fs.readFileSync(file, 'utf8');
    for (const m of source.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s*['"]([^'"]+)['"]/gm)) {
      if (!m[1].startsWith('.')) throw new Error(`${file}: imports the package ${m[1]}`);
      queue.push(path.resolve(path.dirname(file), m[1]));
    }
  }
  return [...seen].sort();
}

/** What breaks the allow-list in `source`: each Math use that is not Math.<allowed>, and `**`. */
function violations(source: string): string[] {
  const code = codeOnly(source);
  const found: string[] = [];
  for (const m of code.matchAll(/\bMath\b(\s*\.\s*([A-Za-z0-9_]+))?/g)) {
    if (!m[2] || !ALLOWED_MATH.has(m[2]) || /\s/.test(m[1] ?? '')) found.push(m[0]);
  }
  if (code.includes('**')) found.push('**');
  return found;
}
