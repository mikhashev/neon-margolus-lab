import { POPCOUNT_GROUPS, popcount4 } from './block.ts';
import { createPRNG, shuffleInPlace } from './prng.ts';
import type { CanonicalRuleMeta, ConservationViolation, RuleValidationResult } from './types.ts';

/**
 * Exact 16-entry lookup table of Norman Margolus's 1984 Billiard-Ball Model
 * Cellular Automaton (BBM-CA, Physica D 10, 1984; Toffoli & Margolus, 1987):
 * swaps 1<->8, 2<->4, 6<->9; keeps all other 10 codes fixed.
 * Reversible, particle-conserving, self-inverse (order 2). Supports single-cell
 * diagonal drift, head-on orthogonal scattering, 2-cell tandem balls,
 * stationary mixed-parity 2x2 walls/mirrors, and Fredkin-Toffoli logic gates.
 */
export const BASE_RULE: readonly number[] = [
  0, 8, 4, 3, 2, 5, 9, 7, 1, 6, 10, 11, 12, 13, 14, 15,
];

/** Canonical alias clarifying BASE_RULE's historical BBM-CA identity. */
export const BBM_RULE: readonly number[] = BASE_RULE;

/**
 * 90-degree clockwise rotation of 2x2 blocks.
 * Particle-conserving, reversible, and intentionally non-self-inverse (order 4).
 */
export const ROTATION_CW_RULE: readonly number[] = [
  0, 2, 8, 10, 1, 3, 9, 11, 4, 6, 12, 14, 5, 7, 13, 15,
];

/**
 * Critters rule (Toffoli & Margolus 1987, Section 12.8.2):
 * complements every 2x2 block except popcount == 2 (which stay fixed) and
 * rotates popcount == 1 blocks 180 degrees after complementation under
 * nextPhase = 0 onset. Under a+2b+4c+8d encoding: reversible, non-particle-
 * conserving, non-self-inverse (order 4), supporting orthogonal c/2 4-cell gliders.
 * This table is the time-reversed form (CRITTERS*) of the book's table, so trajectories
 * run backward relative to simulators that use the book's orientation.
 */
export const CRITTERS_RULE: readonly number[] = [
  15, 7, 11, 3, 13, 5, 6, 8, 14, 9, 10, 4, 12, 2, 1, 0,
];

/**
 * HPP-GAS (Toffoli & Margolus 1987, section 12.3, table 12.4): the Margolus-neighborhood,
 * single-sublattice realisation of the HPP lattice gas (Hardy, de Pazzis, Pomeau 1976; book
 * section 16.5). Not the book's TM-GAS (section 12.7), which needs two phase-dependent tables.
 * swaps 1<->8, 2<->4, 6<->9, 3<->12, 5<->10, 7<->14, 11<->13 (keeps 0 and 15 fixed).
 * Exact particle-hole symmetry (rule[15 - x] === 15 - rule[x]), order 2, self-inverse,
 * particle-conserving. Produces undamped ballistic standing density waves alongside
 * nonlinear microscopic Loschmidt scrambling.
 */
export const HPP_GAS_RULE: readonly number[] = [
  0, 8, 4, 12, 2, 10, 9, 14, 1, 6, 5, 13, 3, 11, 7, 15,
];

/**
 * Single-Rotation lattice gas: rotates only single-particle 2x2 blocks clockwise
 * (1->2->8->4->1) while holding multi-particle blocks fixed.
 * Particle-conserving, reversible, non-self-inverse (order 4), producing slow
 * diffusive relaxation (D ~ 0.12).
 */
export const SINGLE_ROTATION_RULE: readonly number[] = [
  0, 2, 8, 3, 1, 5, 6, 7, 4, 9, 10, 11, 12, 13, 14, 15,
];

export const CANONICAL_RULES: readonly CanonicalRuleMeta[] = [
  {
    id: 'bbm',
    name: 'BBM-CA (Base)',
    aliases: ['base', 'bbm-ca'],
    table: BASE_RULE,
    reference: 'Margolus (1984), Physica D 10, 81-95; Fredkin & Toffoli (1982)',
    summary:
      'Billiard-Ball Model CA: exact 16-entry lookup table supporting elastic collisions, stationary mirrors, and reversible logic gates.',
    order: 2,
    isParticleConserving: true,
    isSelfInverse: true,
  },
  {
    id: 'rotation_cw',
    name: '90° Rotation',
    aliases: ['rotation', 'rot90'],
    table: ROTATION_CW_RULE,
    reference: 'Canonical non-self-inverse 2x2 block rotation (order 4)',
    summary:
      'Pure clockwise rotation of each 2x2 block; integrable linear dynamics with order 4 (inverse = 90° counter-clockwise).',
    order: 4,
    isParticleConserving: true,
    isSelfInverse: false,
  },
  {
    id: 'critters',
    name: 'Critters',
    aliases: [],
    table: CRITTERS_RULE,
    reference: 'Toffoli & Margolus (1987), Cellular Automata Machines, Ch. 12',
    summary:
      'Universal invertible non-conserving rule on a blinking vacuum supporting orthogonal c/2 4-cell gliders and complex collisions.',
    order: 4,
    isParticleConserving: false,
    isSelfInverse: false,
  },
  {
    id: 'hpp_gas',
    name: 'HPP Gas',
    aliases: ['hpp'],
    table: HPP_GAS_RULE,
    reference: 'Hardy, de Pazzis, Pomeau (1976); Toffoli & Margolus (1987), section 12.3, table 12.4',
    summary:
      'Particle-hole symmetric reversible lattice gas supporting undamped cosine acoustic waves and nonlinear microscopic mixing.',
    order: 2,
    isParticleConserving: true,
    isSelfInverse: true,
  },
  {
    id: 'single_rotation',
    name: 'Single Rotation',
    aliases: ['single_rot'],
    table: SINGLE_ROTATION_RULE,
    reference: 'Standard single-occupancy 90° Margolus diffusive lattice gas',
    summary:
      'Rotates isolated single-particle 2x2 blocks 90° clockwise while trapping dense clusters; exhibits slow diffusive transport.',
    order: 4,
    isParticleConserving: true,
    isSelfInverse: false,
  },
];

export function resolveRuleName(raw: string): CanonicalRuleMeta | null {
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  for (const meta of CANONICAL_RULES) {
    if (meta.id === key || meta.aliases.includes(key)) {
      return meta;
    }
  }
  return null;
}

/**
 * Validates rule table structure, reversibility (bijection on 0..15),
 * and particle conservation (popcount(in) === popcount(out)) independently.
 */
export function validateRule(rule: unknown): RuleValidationResult {
  const errors: string[] = [];

  if (!Array.isArray(rule) || rule.length !== 16) {
    errors.push('Field "rule" must be an array of exactly 16 integers.');
    return {
      validStructure: false,
      isReversible: false,
      isParticleConserving: false,
      isSelfInverse: false,
      duplicateOutputs: [],
      missingOutputs: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
      conservationViolations: [],
      errors,
    };
  }

  for (let i = 0; i < 16; i += 1) {
    const val = rule[i];
    if (typeof val !== 'number' || !Number.isInteger(val) || val < 0 || val > 15) {
      errors.push(`Element rule[${i}] must be an integer between 0 and 15 (got: ${String(val)}).`);
    }
  }

  if (errors.length > 0) {
    return {
      validStructure: false,
      isReversible: false,
      isParticleConserving: false,
      isSelfInverse: false,
      duplicateOutputs: [],
      missingOutputs: [],
      conservationViolations: [],
      errors,
    };
  }

  const counts = new Int32Array(16);
  const conservationViolations: ConservationViolation[] = [];

  for (let i = 0; i < 16; i += 1) {
    const out = rule[i] as number;
    counts[out] += 1;
    const inPop = popcount4(i);
    const outPop = popcount4(out);
    if (inPop !== outPop) {
      conservationViolations.push({ input: i, output: out, inPop, outPop });
    }
  }

  const duplicateOutputs: number[] = [];
  const missingOutputs: number[] = [];
  for (let code = 0; code < 16; code += 1) {
    if (counts[code] > 1) {
      duplicateOutputs.push(code);
    } else if (counts[code] === 0) {
      missingOutputs.push(code);
    }
  }

  const isReversible = duplicateOutputs.length === 0 && missingOutputs.length === 0;
  if (!isReversible) {
    errors.push(
      `Rule table is not a permutation of 0..15: duplicates [${duplicateOutputs.join(', ')}], missing [${missingOutputs.join(', ')}].`,
    );
  }

  let isSelfInverse = false;
  if (isReversible) {
    isSelfInverse = true;
    for (let i = 0; i < 16; i += 1) {
      if (rule[rule[i] as number] !== i) {
        isSelfInverse = false;
        break;
      }
    }
  }

  return {
    validStructure: true,
    isReversible,
    isParticleConserving: conservationViolations.length === 0,
    isSelfInverse,
    duplicateOutputs,
    missingOutputs,
    conservationViolations,
    errors,
  };
}

/**
 * Computes inverse table inverse[rule[i]] = i.
 * Returns null if rule is not a bijection on 0..15.
 */
export function computeInverseRule(rule: readonly number[]): Uint8Array | null {
  const validation = validateRule(rule);
  if (!validation.validStructure || !validation.isReversible) {
    return null;
  }
  const inverse = new Uint8Array(16);
  for (let i = 0; i < 16; i += 1) {
    inverse[rule[i]] = i;
  }
  return inverse;
}

/**
 * Generates a seed-reproducible permutation preserving popcount classes.
 */
export function generateConservativeRule(seed: string | number): number[] {
  const rand = createPRNG(`conservative:${String(seed)}`);
  const table = new Array<number>(16);
  for (const group of POPCOUNT_GROUPS) {
    const shuffled = shuffleInPlace([...group], rand);
    for (let idx = 0; idx < group.length; idx += 1) {
      table[group[idx]] = shuffled[idx];
    }
  }
  return table;
}

/**
 * Generates a seed-reproducible arbitrary permutation over all 16 codes 0..15
 * (does not preserve particle count in general).
 */
export function generateArbitraryPermutationRule(seed: string | number): number[] {
  const rand = createPRNG(`arbitrary:${String(seed)}`);
  const codes = Array.from({ length: 16 }, (_, i) => i);
  return shuffleInPlace(codes, rand);
}
