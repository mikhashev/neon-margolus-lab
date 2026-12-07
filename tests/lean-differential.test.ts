import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { createPRNG } from '../src/core/prng.ts';
import {
  BASE_RULE,
  CANONICAL_RULES,
  computeInverseRule,
  generateArbitraryPermutationRule,
  generateConservativeRule,
  validateRule,
} from '../src/core/rules.ts';
import type { Phase } from '../src/core/types.ts';

interface OracleResponse {
  ok: boolean;
  error?: string;
  oracle?: string;
  leanVersion?: string;
  isReversible?: boolean;
  isParticleConserving?: boolean;
  isSelfInverse?: boolean;
  inverseRule?: number[] | null;
  cells?: number[];
  nextPhase?: Phase;
  stepCount?: number;
  liveCount?: number;
}

class LeanOracleClient {
  private proc: ChildProcessWithoutNullStreams;
  private rl: readline.Interface;
  private pending: Array<{
    resolve: (v: OracleResponse) => void;
    reject: (e: Error) => void;
  }> = [];

  constructor(binPath: string) {
    this.proc = spawn(binPath, [], { stdio: ['pipe', 'pipe', 'pipe'] });
    this.rl = readline.createInterface({ input: this.proc.stdout });

    this.rl.on('line', (line) => {
      const next = this.pending.shift();
      if (!next) return;
      try {
        next.resolve(JSON.parse(line) as OracleResponse);
      } catch (err) {
        next.reject(err instanceof Error ? err : new Error(String(err)));
      }
    });

    this.proc.on('exit', (code) => {
      while (this.pending.length > 0) {
        const item = this.pending.shift()!;
        item.reject(new Error(`margolus-oracle exited unexpectedly with code ${String(code)}`));
      }
    });
  }

  public request(payload: Record<string, unknown>): Promise<OracleResponse> {
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
    });
  }

  public async close(): Promise<void> {
    this.rl.close();
    this.proc.stdin.end();
    await new Promise<void>((resolve) => {
      if (this.proc.exitCode !== null) {
        resolve();
        return;
      }
      this.proc.once('exit', () => resolve());
      setTimeout(() => {
        if (this.proc.exitCode === null) this.proc.kill();
        resolve();
      }, 1500);
    });
  }
}

const exeName = process.platform === 'win32' ? 'margolus-oracle.exe' : 'margolus-oracle';
const oracleBinPath = path.resolve(process.cwd(), 'lean-core', '.lake', 'build', 'bin', exeName);
const hasOracleBinary = fs.existsSync(oracleBinPath);

describe('Lean 4 formal core & TypeScript differential oracle', () => {
  it('public/formal-spec.json records valid zero-sorry Lean 4 specification metadata', () => {
    if (process.env.NEON_REQUIRE_LEAN === '1' && !hasOracleBinary) {
      throw new Error(`NEON_REQUIRE_LEAN=1 but missing compiled oracle at ${oracleBinPath}`);
    }

    const specPath = path.resolve(process.cwd(), 'public', 'formal-spec.json');
    expect(fs.existsSync(specPath)).toBe(true);
    const spec = JSON.parse(fs.readFileSync(specPath, 'utf-8')) as {
      schemaVersion: number;
      version: string;
      leanToolchain: string;
      leanVersion: string;
      mathlibFree: boolean;
      formalSpecHash: string;
      sorryCount: number;
      customAxioms: string[];
      theorems: Array<{ name: string; axioms: string[] }>;
    };

    expect(spec.schemaVersion).toBe(1);
    expect(spec.mathlibFree).toBe(true);
    expect(spec.sorryCount).toBe(0);
    expect(spec.customAxioms).toEqual([]);
    expect(spec.formalSpecHash).toMatch(/^[a-f0-9]{64}$/);
    expect(spec.theorems.length).toBeGreaterThanOrEqual(20);

    const names = new Set(spec.theorems.map((t) => t.name));
    expect(names.has('NeonCore.bbmRule_bijective')).toBe(true);
    expect(names.has('NeonCore.stepBackwardN_stepForwardN')).toBe(true);
    expect(names.has('NeonCore.stepForwardN_preserves_liveCount')).toBe(true);
    expect(names.has('NeonCore.gridOfArray_arrayOfGrid')).toBe(true);
  });

  describe.skipIf(!hasOracleBinary)('live margolus-oracle differential fuzzing vs src/core/engine.ts', () => {
    let client: LeanOracleClient;

    beforeAll(async () => {
      client = new LeanOracleClient(oracleBinPath);
      const ping = await client.request({ op: 'ping' });
      expect(ping.ok).toBe(true);
      expect(ping.oracle).toBe('margolus-oracle');
      expect(ping.leanVersion).toBe('4.36.0');
    });

    afterAll(async () => {
      if (client) {
        await client.close();
      }
    });

    it('matches validateRule and computeInverseRule across 135 canonical, conservative, arbitrary, and non-bijective rules', async () => {
      const rules: number[][] = [
        ...CANONICAL_RULES.map((r) => [...r.table]),
      ];

      for (let i = 0; i < 50; i += 1) {
        rules.push(generateConservativeRule(`lean-cons-${i}`));
      }
      for (let i = 0; i < 50; i += 1) {
        rules.push(generateArbitraryPermutationRule(`lean-arb-${i}`));
      }
      const rand = createPRNG('lean-non-bij');
      for (let i = 0; i < 30; i += 1) {
        const tbl = Array.from({ length: 16 }, () => Math.floor(rand() * 16));
        tbl[1] = tbl[0]; // force non-bijectivity
        rules.push(tbl);
      }

      for (const rule of rules) {
        const tsVal = validateRule(rule);
        const tsInv = computeInverseRule(rule);
        const leanRes = await client.request({ op: 'validateRule', rule });
        expect(leanRes.ok).toBe(true);
        expect(leanRes.isReversible).toBe(tsVal.isReversible);
        expect(leanRes.isParticleConserving).toBe(tsVal.isParticleConserving);
        expect(leanRes.isSelfInverse).toBe(tsVal.isSelfInverse);
        expect(leanRes.inverseRule).toEqual(tsInv ? Array.from(tsInv) : null);
      }
    });

    it('has 0 bit mismatches across >2,000 toroidal steps spanning multiple even sizes, phases, rules, and backward runs', async () => {
      const rand = createPRNG('lean-ts-diff-v1');
      const gridDims: Array<[number, number, number, number]> = [
        [2, 2, 16, 10],
        [2, 4, 12, 16],
        [4, 2, 12, 16],
        [4, 4, 16, 24],
        [6, 8, 16, 28],
        [8, 6, 16, 28],
        [16, 16, 20, 35],
        [32, 32, 8, 50],
      ];

      const rulePool: number[][] = [
        ...CANONICAL_RULES.map((r) => [...r.table]),
        generateConservativeRule('diff-c1'),
        generateConservativeRule('diff-c2'),
        generateArbitraryPermutationRule('diff-a1'),
      ];

      let totalStepsChecked = 0;

      for (const [width, height, trials, stepsPerTrial] of gridDims) {
        for (let t = 0; t < trials; t += 1) {
          const rule = rulePool[(t + width + height) % rulePool.length] ?? [...BASE_RULE];
          const initPhase: Phase = (t % 2 === 0 ? 0 : 1);
          const initStepCount = (t * 7) - 3;
          const density = 0.1 + 0.8 * rand();
          const cells = Array.from({ length: width * height }, () => (rand() < density ? 1 : 0));

          const engine = new MargolusEngine({
            width,
            height,
            rule,
            nextPhase: initPhase,
            stepCount: initStepCount,
          });
          engine.loadState(cells, initPhase, initStepCount);

          const fwdSteps = Math.max(1, Math.floor(stepsPerTrial * 0.6));
          const bwdSteps = stepsPerTrial - fwdSteps;

          for (let s = 0; s < fwdSteps; s += 1) engine.stepForward();
          for (let s = 0; s < bwdSteps; s += 1) engine.stepBackward();
          totalStepsChecked += stepsPerTrial;

          const leanRes = await client.request({
            op: 'runSequence',
            width,
            height,
            rule,
            cells,
            nextPhase: initPhase,
            stepCount: initStepCount,
            ops: [
              { dir: 1, steps: fwdSteps },
              { dir: -1, steps: bwdSteps },
            ],
          });

          expect(leanRes.ok).toBe(true);
          expect(leanRes.nextPhase).toBe(engine.nextPhase);
          expect(leanRes.stepCount).toBe(engine.stepCount);
          expect(leanRes.liveCount).toBe(engine.getLiveCount());
          expect(leanRes.cells).toEqual(Array.from(engine.cells));
        }
      }

      expect(totalStepsChecked).toBeGreaterThanOrEqual(2000);
    }, 30000);
  });
});
