/**
 * Exponential, cosine and sine computed only from operations ECMA-262 specifies exactly (ADR-005 D3):
 * `+`, `-`, `*`, `/` (IEEE 754-2019 binary64) and `Math.round`. `Math.exp`, `Math.cos`, `Math.sin` and
 * `**` are "implementation-approximated" (ECMA-262 §4.2, §6.1.6.1.3), so two engines may differ in the
 * last bits and a sound hash with them; these functions give the same bits in every engine.
 *
 * Method: Cody–Waite range reduction with a two-part constant, then a fixed Taylor polynomial evaluated
 * by Horner's rule, in a fixed order. Accuracy is a few units in the last place over the ranges the
 * sound code uses (tests/sound-math.test.ts compares with references computed to 40 digits); exactness
 * is not the goal, the same bits everywhere is.
 */

// ln 2 split so that k * LN2_HI is exact for |k| < 2^20 (the split of fdlibm's e_exp.c).
const LN2_HI = 6.93147180369123816490e-1;
const LN2_LO = 1.90821492927058770002e-10;
const INV_LN2 = 1.44269504088896338700e0;

// pi / 2 split the same way: PIO2_HI has 33 significant bits, so k * PIO2_HI is exact for |k| < 2^20.
const PIO2_HI = 1.57079632673412561417e0;
const PIO2_LO = 6.07710050650619224932e-11;
const INV_PIO2 = 6.36619772367581382433e-1;

const EXP_TERMS = 14; // |r| <= ln2 / 2: the first omitted term r^14 / 14! is below 4e-18
const SINCOS_TERMS = 11; // |r| <= pi / 4: the first omitted term r^22 / 22! is below 1e-23

/** e^x for |x| <= 700. */
export function exp(x: number): number {
  if (!(x >= -700 && x <= 700)) throw new RangeError(`exp: argument out of range (got: ${String(x)}).`);
  const k = Math.round(x * INV_LN2);
  const r = x - k * LN2_HI - k * LN2_LO;
  // Horner: 1 + r (1 + r/2 (1 + r/3 (... (1 + r/13))))
  let p = 1;
  for (let n = EXP_TERMS - 1; n >= 1; n -= 1) p = 1 + (r * p) / n;
  // scale by 2^k: multiplying by 2 or by 1/2 is exact while the result stays normal
  let scale = 1;
  if (k > 0) for (let i = 0; i < k; i += 1) scale *= 2;
  else for (let i = 0; i < -k; i += 1) scale *= 0.5;
  return p * scale;
}

/** 2^y for |y| <= 1000: e^(y ln 2). */
export function exp2(y: number): number {
  return exp(y * (LN2_HI + LN2_LO));
}

function cosPoly(r: number): number {
  const r2 = r * r;
  // 1 - r^2/2! + r^4/4! - ... : Horner over the terms r^(2n) / (2n)!
  let p = 1;
  for (let n = SINCOS_TERMS; n >= 1; n -= 1) p = 1 - (r2 * p) / ((2 * n - 1) * (2 * n));
  return p;
}

function sinPoly(r: number): number {
  const r2 = r * r;
  let p = 1;
  for (let n = SINCOS_TERMS; n >= 1; n -= 1) p = 1 - (r2 * p) / ((2 * n) * (2 * n + 1));
  return r * p;
}

function reduce(x: number): { r: number; quadrant: number } {
  if (!(x >= -1e6 && x <= 1e6)) throw new RangeError(`cos/sin: argument out of range (got: ${String(x)}).`);
  const k = Math.round(x * INV_PIO2);
  const r = x - k * PIO2_HI - k * PIO2_LO;
  return { r, quadrant: ((k % 4) + 4) % 4 };
}

/** cos x for |x| <= 1e6. */
export function cos(x: number): number {
  const { r, quadrant } = reduce(x);
  if (quadrant === 0) return cosPoly(r);
  if (quadrant === 1) return -sinPoly(r);
  if (quadrant === 2) return -cosPoly(r);
  return sinPoly(r);
}

/** sin x for |x| <= 1e6. */
export function sin(x: number): number {
  const { r, quadrant } = reduce(x);
  if (quadrant === 0) return sinPoly(r);
  if (quadrant === 1) return cosPoly(r);
  if (quadrant === 2) return -sinPoly(r);
  return -cosPoly(r);
}
