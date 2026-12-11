import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { cos, exp, exp2, sin } from '../src/core/sound/math.ts';

// References computed to 80 significant digits with Python's decimal module from the exact binary value
// of each argument (exp from Decimal.exp, cos and sin from their Taylor series after reduction by pi / 2
// from Machin's formula), then rounded once to the nearest double. Not from Math.* of this engine.
const EXP: [number, number][] = [
  [-25, 1.3887943864964021e-11], [-10.5, 2.7536449349747158e-5], [-3.3, 0.036883167401240015],
  [-1, 0.36787944117144233], [-0.6931, 0.5000235908364827], [-0.1, 0.9048374180359595], [0, 1],
  [1e-8, 1.00000001], [0.25, 1.2840254166877414], [0.5, 1.6487212707001282], [1, 2.718281828459045],
  [2.0794415416798357, 7.999999999999998], [3.75, 42.52108200006278], [10, 22026.465794806718],
  [20.5, 799902177.4755054], [-0.16084954386379743, 0.8514201628588032],
];
const COS: [number, number][] = [
  [0, 1], [1e-6, 0.9999999999995], [0.1, 0.9950041652780258], [0.5, 0.8775825618903728],
  [0.7853981633974483, 0.7071067811865476], [1, 0.5403023058681398], [1.5707963267948966, 6.123233995736766e-17],
  [2, -0.4161468365471424], [3, -0.9899924966004454], [3.141592653589793, -1], [4.5, -0.2107957994307797],
  [6, 0.960170286650366], [10, -0.8390715290764524], [100.25, 0.9607883312760612], [-2.5, -0.8011436155469337],
];
const SIN: [number, number][] = [
  [0, 0], [1e-6, 9.999999999998333e-7], [0.1, 0.09983341664682815], [0.5, 0.479425538604203],
  [0.7853981633974483, 0.7071067811865475], [1, 0.8414709848078965], [1.5707963267948966, 1],
  [2, 0.9092974268256817], [3, 0.1411200080598672], [3.141592653589793, 1.2246467991473532e-16],
  [4.5, -0.977530117665097], [6, -0.27941549819892586], [10, -0.5440211108893698],
  [100.25, -0.2772828564548513], [-2.5, -0.5984721441039565],
];
// 440 * 2^((p - 69) / 12), the equal-tempered frequency of MIDI note p, to 80 digits.
const NOTE_HZ: [number, number][] = [
  [0, 8.175798915643707], [21, 27.5], [36, 65.40639132514966], [57, 220], [60, 261.6255653005986],
  [69, 440], [81, 880], [86, 1174.6590716696303], [108, 4186.009044809578], [127, 12543.853951415977],
];

/** Within four units in the last place, or 1e-22 absolute near a zero of the function. */
function close(got: number, want: number): boolean {
  return Math.abs(got - want) <= 4 * Number.EPSILON * Math.abs(want) + 1e-22;
}

describe('src/core/sound/math.ts (ADR-005 D3)', () => {
  it('computes e^x to a few units in the last place', () => {
    for (const [x, want] of EXP) expect(close(exp(x), want), `exp(${x}) = ${exp(x)}, want ${want}`).toBe(true);
  });

  it('computes cos and sin to a few units in the last place, zeros included', () => {
    for (const [x, want] of COS) expect(close(cos(x), want), `cos(${x}) = ${cos(x)}, want ${want}`).toBe(true);
    for (const [x, want] of SIN) expect(close(sin(x), want), `sin(${x}) = ${sin(x)}, want ${want}`).toBe(true);
  });

  it('gives the equal-tempered note frequencies through exp2', () => {
    for (const [p, want] of NOTE_HZ) {
      const got = 440 * exp2((p - 69) / 12);
      expect(close(got, want), `note ${p}: ${got}, want ${want}`).toBe(true);
    }
  });

  it('refuses arguments outside the stated ranges instead of losing accuracy', () => {
    expect(() => exp(800)).toThrow(RangeError);
    expect(() => exp(Number.NaN)).toThrow(RangeError);
    expect(() => cos(1e7)).toThrow(RangeError);
  });
});

// The allow-list of ADR-005 D3.1: in src/core/sound/ only these Math members, and no `**`.
const ALLOWED_MATH = new Set(['floor', 'round', 'trunc', 'abs', 'min', 'max', 'sign', 'imul', 'sqrt', 'PI']);

function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

describe('the operations allowed in src/core/sound/ (ADR-005 D3.1)', () => {
  const dir = path.join(process.cwd(), 'src', 'core', 'sound');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.ts'));

  it('has sources to check', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  for (const file of files) {
    it(`${file} uses only allowed Math members and no **`, () => {
      const code = withoutComments(fs.readFileSync(path.join(dir, file), 'utf8'));
      const used = [...code.matchAll(/\bMath\.([A-Za-z0-9_]+)/g)].map((m) => m[1]);
      expect(used.filter((name) => !ALLOWED_MATH.has(name))).toEqual([]);
      expect(code.includes('**')).toBe(false);
    });
  }
});
