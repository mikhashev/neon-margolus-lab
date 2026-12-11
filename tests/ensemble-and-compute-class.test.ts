import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { validateConditionClauses } from '../src/core/conditions.ts';
import { BASE_RULE } from '../src/core/rules.ts';
import { exportSnapshot, parseAndValidateImport } from '../src/core/serialization.ts';
import {
  type BenchmarkTaskConditionSpec,
  type CheckableHypothesisEnsemble,
  type ConditionClause,
  type EnsemblePlanMember,
  type EnsemblePlanSpec,
  type ExperimentSubmissionV1,
  MAX_ENSEMBLE_CELL_STEPS,
  buildSubmissionFromEngine,
  estimateSubmissionCellSteps,
  formatSubmissionIssueMarkdown,
  toCommunityIndexEntry,
  verifySubmission,
  recordIdSuffix,
} from '../src/core/submission.ts';
import type { SnapshotParams } from '../src/core/types.ts';
import { i18n } from '../src/i18n/i18n.ts';
import { TRANSLATIONS, type TranslationKey } from '../src/i18n/translations.ts';
import { formatHypothesisVerdictLine } from '../src/ui/AppController.ts';
import { type RelayEnv, createRateLimiter, handleRelayRequest } from '../worker/src/index.ts';

type EnsembleSubmission = ExperimentSubmissionV1 & {
  checkableHypothesis: CheckableHypothesisEnsemble;
};

/** A member whose script measures an 8-step echo; the field itself is left unchanged. */
function echoMember(memberId: string, preset: 'single' | 'random', seed: string): EnsemblePlanMember {
  return {
    memberId,
    group: preset,
    initialState: {
      mode: 'preset',
      width: 64,
      height: 64,
      preset,
      seed,
      density: preset === 'single' ? 0 : 0.25,
      rule: [...BASE_RULE],
      steps: 0,
    },
    commandLog: [{ command: { op: 'measureLoschmidtEcho', steps: 8, x: 32, y: 32 } }],
  };
}

/** A member whose script only steps: its cost is `size * size * steps` cell-steps. */
function steppingMember(memberId: string, size: number, steps: number): EnsemblePlanMember {
  return {
    memberId,
    initialState: {
      mode: 'preset',
      width: size,
      height: size,
      preset: 'single',
      seed: memberId,
      density: 0,
      rule: [...BASE_RULE],
      steps: 0,
    },
    commandLog: [{ command: { op: 'step', count: steps } }],
  };
}

/** Holds exactly on a field with one live cell. */
const ONE_LIVE_CELL: ConditionClause = {
  id: 'one',
  source: { kind: 'runOp', command: { op: 'measureObservables' } },
  path: 'liveCells',
  op: 'eq',
  value: 1,
};

const SHARE_AT_LEAST: (share: number) => ConditionClause[] = (share) => [
  {
    id: 'share_holds',
    source: { kind: 'aggregate', fn: 'share', over: { kind: 'members' } },
    op: 'ge',
    value: share,
  },
];

function buildEnsemble(
  plan: CheckableHypothesisEnsemble['plan'],
  memberClauses: ConditionClause[],
  clauses: ConditionClause[],
  benchmarkTasks?: readonly BenchmarkTaskConditionSpec[],
): EnsembleSubmission {
  const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
  const params: SnapshotParams = { seed: 'ens-base', density: 0, preset: 'single', edited: false };
  applyPreset(engine, 'single', params.seed, 0);
  // A plan that names a task carries no clauses of its own: the task fixes the whole plan.
  const ownClauses = 'members' in plan ? { memberClauses, clauses } : {};
  const bundle = buildSubmissionFromEngine(engine, params, {
    title: 'Ensemble compute class fixture',
    author: 'test-agent',
    authorType: 'agent',
    hypothesis: 'The verifier runs every member of an ensemble plan and publishes the result of each.',
    labVersion: '2.3.0',
    submittedAt: '2026-12-08T00:00:00.000Z',
    checkableHypothesis: { form: 'ensemble', plan, ...ownClauses },
    ...(benchmarkTasks ? { benchmarkTasks } : {}),
  });
  return bundle.submission as EnsembleSubmission;
}

const THREE_MEMBERS: EnsemblePlanMember[] = [
  echoMember('single-a', 'single', 'seed-a'),
  echoMember('single-b', 'single', 'seed-b'),
  echoMember('random-c', 'random', 'seed-c'),
];

/** The members of a plan written in the submission (not one that names a task). */
function inlineMembers(sub: EnsembleSubmission): EnsemblePlanMember[] {
  const plan = sub.checkableHypothesis.plan;
  if (!('members' in plan)) throw new Error('the fixture plan was expected to be written in the submission');
  return plan.members;
}

function threeMemberSubmission(clauses: ConditionClause[] = SHARE_AT_LEAST(0.6)): EnsembleSubmission {
  return buildEnsemble({ members: structuredClone(THREE_MEMBERS) }, [structuredClone(ONE_LIVE_CELL)], structuredClone(clauses));
}

const RELAY_ENV: RelayEnv = { GITHUB_TOKEN: 'ghp_test_token_only' };

/** Runs the verifier CLI the way CI does, with the issue body in `ISSUE_BODY`. */
function runVerifierCli(args: string[], issueBody?: string): string {
  return execFileSync(process.execPath, ['scripts/verify-submissions.ts', ...args], {
    cwd: process.cwd(),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: issueBody === undefined ? process.env : { ...process.env, ISSUE_BODY: issueBody },
  });
}

describe('Ensemble-form checkable hypothesis, compute classes and memberResults (ADR-002 D1, D4, D6)', () => {
  it('runs every member, publishes memberResults, and the share recomputes from them', () => {
    const res = verifySubmission(threeMemberSubmission());
    expect(res.valid).toBe(true);
    expect(res.hypothesisForm).toBe('ensemble');
    expect(res.hypothesisVerdict).toBe('holds');
    expect(res.computeClass).toBe('ensemble');
    expect(res.memberResults).toHaveLength(3);
    expect(res.memberResults!.map((m) => m.memberId)).toEqual(['single-a', 'single-b', 'random-c']);
    expect(res.memberResults!.map((m) => m.holds)).toEqual([true, true, false]);
    expect(res.memberResults![0].group).toBe('single');
    expect(res.memberResults![0].values.one).toBe(1);
    expect(res.memberResults![2].values.one).toBeGreaterThan(1);

    // ADR-002 Confirmation: "carries memberResults; the share recomputes from them"
    const holding = res.memberResults!.filter((m) => m.holds).length;
    expect(holding / res.memberResults!.length).toBeCloseTo(2 / 3, 12);
    expect(res.hypothesisClauseResults![0].observed).toBeCloseTo(2 / 3, 12);
    expect(res.ensemble).toMatchObject({
      membersTotal: 3,
      membersHold: 2,
      preregistered: false,
      planSource: { kind: 'inline' },
    });

    // Deterministic: a second verification publishes the same numbers
    const again = verifySubmission(threeMemberSubmission());
    expect(again.memberResults).toEqual(res.memberResults);
  });

  it('publishes a failing verdict as a result: the submission stays valid', () => {
    const res = verifySubmission(threeMemberSubmission(SHARE_AT_LEAST(0.9)));
    expect(res.valid).toBe(true);
    expect(res.hypothesisVerdict).toBe('fails');
    expect(res.memberResults).toHaveLength(3);
    expect(res.hypothesisClauseResults![0].observed).toBeCloseTo(2 / 3, 12);
  });

  it('aggregates over one group, and names a group that has no member', () => {
    const sub = threeMemberSubmission([
      SHARE_AT_LEAST(0.6)[0],
      {
        id: 'single_mean',
        source: { kind: 'aggregate', fn: 'mean', over: { kind: 'members', group: 'single', metric: 'one' } },
        op: 'eq',
        value: 1,
      },
      {
        id: 'single_count',
        source: { kind: 'aggregate', fn: 'count', over: { kind: 'members', group: 'single' } },
        op: 'eq',
        value: 2,
      },
    ]);
    const res = verifySubmission(sub);
    expect(res.hypothesisVerdict).toBe('holds');
    expect(res.hypothesisClauseResults![1].observed).toBe(1);
    expect(res.hypothesisClauseResults![2].observed).toBe(2);

    const emptyGroup = verifySubmission(
      threeMemberSubmission([
        {
          id: 'none',
          source: { kind: 'aggregate', fn: 'mean', over: { kind: 'members', group: 'critters', metric: 'one' } },
          op: 'eq',
          value: 1,
        },
      ]),
    );
    expect(emptyGroup.valid).toBe(true);
    expect(emptyGroup.hypothesisVerdict).toBe('fails');
    expect(emptyGroup.hypothesisClauseResults![0].error).toContain('No ensemble members available in group "critters"');
  });

  it('estimates the plan before any member runs, and refuses an ensemble over its class before running', () => {
    // 3 members x 256 x 256 x 10,000 steps = 1.97e9 cell-steps, far over the ensemble class.
    const overClass = buildEnsemble(
      {
        members: [
          steppingMember('m0', 256, 10000),
          steppingMember('m1', 256, 10000),
          steppingMember('m2', 256, 10000),
        ],
      },
      [structuredClone(ONE_LIVE_CELL)],
      structuredClone(SHARE_AT_LEAST(0.5)),
    );
    // If a member were run, this command would fail its replay and add an error of its own.
    for (const member of inlineMembers(overClass)) {
      member.commandLog.push({ command: { op: 'noSuchOp' } });
    }
    const estimated = estimateSubmissionCellSteps(overClass);
    expect(estimated).toBeGreaterThan(MAX_ENSEMBLE_CELL_STEPS);

    const res = verifySubmission(overClass);
    expect(res.valid).toBe(false);
    expect(res.errorCode).toBe('E_COMPUTE_LIMIT');
    expect(res.computeClass).toBe('ensemble');
    expect(res.estimatedCellSteps).toBe(estimated);
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toContain('class "ensemble"');
    expect(res.errors[0]).toContain('compute budget');
    expect(res.memberResults).toBeUndefined();
    expect(res.hypothesisVerdict).toBeUndefined();
  });

  it('does not fall back to the single-submission limit for an ensemble, and lets the class be chosen', () => {
    // 2 members x 128 x 128 x 2,000 steps = 65.5M: over the submission class, under the ensemble class.
    const sub = buildEnsemble(
      { members: [steppingMember('m0', 128, 2000), steppingMember('m1', 128, 2000)] },
      [structuredClone(ONE_LIVE_CELL)],
      structuredClone(SHARE_AT_LEAST(1)),
    );
    const estimated = estimateSubmissionCellSteps(sub);
    expect(estimated!).toBeGreaterThan(50_000_000);
    expect(estimated!).toBeLessThan(MAX_ENSEMBLE_CELL_STEPS);

    const byDefault = verifySubmission(sub);
    expect(byDefault.valid).toBe(true);
    expect(byDefault.computeClass).toBe('ensemble');
    expect(byDefault.memberResults).toHaveLength(2);
    expect(byDefault.hypothesisVerdict).toBe('holds');

    const asSubmission = verifySubmission(sub, { computeClass: 'submission' });
    expect(asSubmission.valid).toBe(false);
    expect(asSubmission.errorCode).toBe('E_COMPUTE_LIMIT');
    expect(asSubmission.computeClass).toBe('submission');
    expect(asSubmission.memberResults).toBeUndefined();

    // An explicit limit overrides the class
    const overridden = verifySubmission(sub, { computeClass: 'submission', maxCellSteps: 1e9 });
    expect(overridden.valid).toBe(true);
  });

  it('a record without an ensemble keeps the submission class', () => {
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    const params: SnapshotParams = { seed: 'plain', density: 0, preset: 'single', edited: false };
    applyPreset(engine, 'single', params.seed, 0);
    const plain = buildSubmissionFromEngine(engine, params, {
      title: 'Plain record',
      author: 'test-agent',
      authorType: 'agent',
      hypothesis: 'A record without a checkable hypothesis keeps the submission compute class.',
      labVersion: '2.3.0',
      submittedAt: '2026-12-08T00:00:00.000Z',
    }).submission;
    const res = verifySubmission(plain);
    expect(res.valid).toBe(true);
    expect(res.computeClass).toBe('submission');
    expect(res.hypothesisVerdict).toBe('not-assessed');
    expect(res.hypothesisForm).toBeUndefined();
    expect(res.memberResults).toBeUndefined();
  });

  it('counts each member in the estimate: its script and the runOp clauses evaluated on it', () => {
    const sub = threeMemberSubmission();
    const base = estimateSubmissionCellSteps({ ...sub, checkableHypothesis: undefined })!;
    const total = estimateSubmissionCellSteps(sub)!;
    // Per member: one 8-step echo (forward and backward) and one measureObservables on 64x64.
    const perMember = 64 * 64 * 2 * 8 + 64 * 64;
    expect(total - base).toBe(3 * perMember);
    // The members are left out when the caller will not run them
    expect(estimateSubmissionCellSteps(sub, { includeEnsemble: false })).toBe(base);
  });

  it('is preregistered only when the plan is the ensemblePlan of a task the verifier was given', () => {
    const spec: EnsemblePlanSpec = {
      members: structuredClone(THREE_MEMBERS),
      memberClauses: [structuredClone(ONE_LIVE_CELL)],
      clauses: structuredClone(SHARE_AT_LEAST(0.6)),
      knownInAdvance: { provenance: 'self-reported', exploratoryRuns: false },
    };
    const tasks: BenchmarkTaskConditionSpec[] = [
      { taskId: 'ens-fixture-v1', taskVersion: '1.0.0', ensemblePlan: spec },
      { taskId: 'ens-no-plan-v1', taskVersion: '1.0.0' },
    ];
    const taskSubmission = buildEnsemble({ task: { taskId: 'ens-fixture-v1', taskVersion: '1.0.0' } }, [], [], tasks);

    const res = verifySubmission(taskSubmission, { benchmarkTasks: tasks });
    expect(res.valid).toBe(true);
    expect(res.hypothesisVerdict).toBe('holds');
    expect(res.memberResults).toHaveLength(3);
    expect(res.ensemble!.preregistered).toBe(true);
    expect(res.ensemble!.planSource).toEqual({ kind: 'task', taskId: 'ens-fixture-v1', taskVersion: '1.0.0' });
    expect(res.ensemble!.knownInAdvance).toEqual({ provenance: 'self-reported', exploratoryRuns: false });

    // A task plan without knownInAdvance is refused: the preregistered path states what was known
    // before the plan (ADR-002 D1 amendment, Mike #290)
    const { knownInAdvance: _dropped, ...silentSpec } = spec;
    const silent = verifySubmission(taskSubmission, {
      benchmarkTasks: [{ taskId: 'ens-fixture-v1', taskVersion: '1.0.0', ensemblePlan: silentSpec }],
    });
    expect(silent.valid).toBe(false);
    expect(silent.errors.join(' ')).toContain('knownInAdvance must be');

    // The same plan written in the submission is assessed and marked "not preregistered"
    const inline = verifySubmission(threeMemberSubmission(), { benchmarkTasks: tasks });
    expect(inline.ensemble!.preregistered).toBe(false);

    // No task list, a task without a plan, a wrong version, a missing version, a task that has no
    // version, a plan that also carries its own clauses
    const noTasks = verifySubmission(taskSubmission);
    expect(noTasks.valid).toBe(false);
    expect(noTasks.errors.join(' ')).toContain('is not in the benchmark task list');

    // The builder refuses these, so they are written by hand
    const noPlanSub = structuredClone(taskSubmission);
    noPlanSub.checkableHypothesis.plan = { task: { taskId: 'ens-no-plan-v1', taskVersion: '1.0.0' } };
    expect(() => buildEnsemble({ task: { taskId: 'ens-no-plan-v1', taskVersion: '1.0.0' } }, [], [], tasks)).toThrow(
      'carries no "ensemblePlan"',
    );
    const noPlan = verifySubmission(noPlanSub, { benchmarkTasks: tasks });
    expect(noPlan.valid).toBe(false);
    expect(noPlan.errors.join(' ')).toContain('carries no "ensemblePlan"');

    const wrongVersionSub = structuredClone(taskSubmission);
    wrongVersionSub.checkableHypothesis.plan = { task: { taskId: 'ens-fixture-v1', taskVersion: '9.9.9' } };
    const wrongVersion = verifySubmission(wrongVersionSub, { benchmarkTasks: tasks });
    expect(wrongVersion.valid).toBe(false);
    expect(wrongVersion.errors.join(' ')).toContain('has version "1.0.0", not "9.9.9"');

    // A plan is fixed by the version of its task: a record that names no version would be judged
    // by whatever plan the task carries when it is re-verified (ADR-002 D6)
    const noVersionSub = structuredClone(taskSubmission);
    noVersionSub.checkableHypothesis.plan = { task: { taskId: 'ens-fixture-v1' } } as unknown as typeof noVersionSub.checkableHypothesis.plan;
    const noVersion = verifySubmission(noVersionSub, { benchmarkTasks: tasks });
    expect(noVersion.valid).toBe(false);
    expect(noVersion.errorCode).toBe('E_INVALID_CONDITION_SCHEMA');
    expect(noVersion.errors.join(' ')).toContain('must be { taskId, taskVersion }');
    const versionlessTask = verifySubmission(taskSubmission, {
      benchmarkTasks: [{ taskId: 'ens-fixture-v1', ensemblePlan: spec }],
    });
    expect(versionlessTask.valid).toBe(false);
    expect(versionlessTask.errors.join(' ')).toContain('carries no "taskVersion"');

    const fixedTwice = { ...structuredClone(taskSubmission) };
    fixedTwice.checkableHypothesis = {
      form: 'ensemble',
      plan: { task: { taskId: 'ens-fixture-v1', taskVersion: '1.0.0' } },
      clauses: structuredClone(SHARE_AT_LEAST(0.5)),
    };
    const twice = verifySubmission(fixedTwice, { benchmarkTasks: tasks });
    expect(twice.valid).toBe(false);
    expect(twice.errors.join(' ')).toContain('the task fixes the whole plan');
  });

  it('refuses a malformed plan with a structured code and no state to run', () => {
    const base = threeMemberSubmission();
    const clone = (): EnsembleSubmission => structuredClone(base);
    const errorsOf = (sub: unknown): string => verifySubmission(sub).errors.join(' ');

    // memberClauses name the submission's own numbers, which a member has none of
    const claimed = clone();
    claimed.checkableHypothesis.memberClauses = [{ source: { kind: 'claimed' }, path: 'liveCells', op: 'eq', value: 1 }];
    const claimedRes = verifySubmission(claimed);
    expect(claimedRes.valid).toBe(false);
    expect(claimedRes.errorCode).toBe('E_INVALID_CONDITION_SCHEMA');
    expect(claimedRes.errors.join(' ')).toContain('source.kind="claimed"');

    // an aggregate over members inside memberClauses has no members to aggregate
    const nested = clone();
    nested.checkableHypothesis.memberClauses = [
      { source: { kind: 'aggregate', fn: 'count', over: { kind: 'members' } }, op: 'eq', value: 1 },
    ];
    expect(errorsOf(nested)).toContain('requires an ensemble evaluation context');

    // a self-reported verdict anywhere in the plan
    const verdict = clone();
    (inlineMembers(verdict)[0] as unknown as Record<string, unknown>).holds = true;
    const verdictRes = verifySubmission(verdict);
    expect(verdictRes.errorCode).toBe('E_HYPOTHESIS_VERDICT_FORBIDDEN');

    const both = clone();
    both.checkableHypothesis.plan = { ...both.checkableHypothesis.plan, task: { taskId: 'ens-fixture-v1' } } as unknown as typeof both.checkableHypothesis.plan;
    expect(errorsOf(both)).toContain('exactly one of "members" or "task"');

    const duplicate = clone();
    inlineMembers(duplicate)[1].memberId = 'single-a';
    expect(errorsOf(duplicate)).toContain('Duplicate memberId "single-a"');

    const recorded = clone();
    (inlineMembers(recorded)[0].commandLog[0] as unknown as Record<string, unknown>).ok = true;
    expect(errorsOf(recorded)).toContain('whose only key is "command"');

    const noSize = clone();
    (inlineMembers(noSize)[0].initialState as Record<string, unknown>).width = undefined;
    expect(errorsOf(noSize)).toContain('requires positive "width" and "height"');
  });

  it('is invalid when a member cannot be run: the error names the member', () => {
    const sub = buildEnsemble(
      {
        members: [
          { ...echoMember('broken', 'single', 'seed-x'), commandLog: [{ command: { op: 'step', count: 0 } }] },
          echoMember('fine', 'single', 'seed-y'),
        ],
      },
      [structuredClone(ONE_LIVE_CELL)],
      structuredClone(SHARE_AT_LEAST(1)),
    );
    const res = verifySubmission(sub);
    expect(res.valid).toBe(false);
    expect(res.hypothesisVerdict).toBeUndefined();
    expect(res.errors).toHaveLength(1);
    expect(res.errors[0]).toContain('members[0] ("broken")');
    expect(res.errors[0]).toContain('outcome mismatch');
    expect(res.errors[0]).toContain('E_INVALID_COUNT');
  });

  it('is judged only by clauses about its members, so it cannot hold with no member judged', () => {
    const base = threeMemberSubmission();
    const refusedBy = (clauses: unknown, memberClauses: unknown = base.checkableHypothesis.memberClauses): string => {
      const sub = structuredClone(base) as unknown as Record<string, unknown>;
      sub.checkableHypothesis = { form: 'ensemble', plan: { members: inlineMembers(base) }, memberClauses, clauses };
      const res = verifySubmission(sub);
      expect(res.valid).toBe(false);
      expect(res.errorCode).toBe('E_INVALID_CONDITION_SCHEMA');
      expect(res.memberResults).toBeUndefined();
      return res.errors.join(' ');
    };
    const members = (fn: string, extra: Record<string, unknown> = { kind: 'members' }): ConditionClause => ({
      source: { kind: 'aggregate', fn, over: extra } as ConditionClause['source'],
      op: 'ge',
      value: 0,
    });

    // A clause on one run let an ensemble hold with no member passing (found in review)
    expect(refusedBy([{ source: { kind: 'claimed' }, path: 'liveCells', op: 'ge', value: 0 }])).toContain(
      'the clauses of an ensemble aggregate its members',
    );
    expect(
      refusedBy([{ source: { kind: 'commandLog', op: 'measureLoschmidtEcho' }, path: 'finalHammingDistance', op: 'eq', value: 1 }]),
    ).toContain('names one run, which is the replay form');
    expect(refusedBy([{ source: { kind: 'runOp', command: { op: 'measureObservables' } }, path: 'liveCells', op: 'ge', value: 0 }])).toContain(
      'names one run, which is the replay form',
    );

    // Thresholds no observation can fail
    const unfalsifiable: ConditionClause[] = [
      members('count'),
      { ...members('count'), op: 'gt', value: -1 },
      members('share'),
      { ...members('share'), op: 'le', value: 1 },
      { ...members('share'), op: 'lt', value: 1.5 },
      // A count is bounded by the members it counts: three here, one of group "random"
      { ...members('count'), op: 'le', value: 3 },
      { ...members('count'), op: 'lt', value: 4 },
      { ...members('count', { kind: 'members', group: 'random' }), op: 'le', value: 1 },
      { ...members('count', { kind: 'members', group: 'random' }), op: 'lt', value: 2 },
    ];
    for (const clause of unfalsifiable) {
      expect(refusedBy([clause]), JSON.stringify(clause)).toContain('cannot fail for any observation');
    }
    // The same behind a tolerance wide enough to cover the range. Such a tolerance also sits above
    // the relative tolerance cap that follows this branch (team chat #213), so either check may speak.
    for (const clause of [
      { ...members('share'), value: 0.05, tolerance: 0.05 },
      { ...members('share'), op: 'le', value: 0.95, tolerance: 0.05 },
      { ...members('share'), op: 'eq', value: 0.5, tolerance: 0.5 },
      { ...members('share'), op: 'eq', value: 0.9, tolerance: 0.9 },
      { ...members('count'), op: 'eq', value: 1.5, tolerance: 1.5 },
    ] as ConditionClause[]) {
      expect(refusedBy([clause]), JSON.stringify(clause)).toMatch(/cannot fail for any observation|tolerance/);
    }
    // ...while the same comparators one step inside the range still judge: two of the three members hold
    for (const [clause, verdict] of [
      [{ ...members('count'), op: 'lt', value: 3 }, 'holds'],
      [{ ...members('count'), op: 'le', value: 2 }, 'holds'],
      [{ ...members('count'), op: 'le', value: 1 }, 'fails'],
      [{ ...members('count', { kind: 'members', group: 'random' }), op: 'le', value: 0 }, 'holds'],
      [{ ...members('count', { kind: 'members', group: 'single' }), op: 'le', value: 1 }, 'fails'],
    ] as const) {
      const judged = verifySubmission(threeMemberSubmission([clause]));
      expect(judged.valid, JSON.stringify(clause)).toBe(true);
      expect(judged.hypothesisVerdict, JSON.stringify(clause)).toBe(verdict);
    }
    // ...while a share of 5% with a tolerance of 0.5% still fails on a plan nobody passes
    const fivePercent = verifySubmission(
      buildEnsemble({ members: [echoMember('random-a', 'random', 'seed-c')] }, [structuredClone(ONE_LIVE_CELL)], [
        { source: { kind: 'aggregate', fn: 'share', over: { kind: 'members' } }, op: 'ge', value: 0.05, tolerance: 0.005 },
      ]),
    );
    expect(fivePercent.valid).toBe(true);
    expect(fivePercent.hypothesisVerdict).toBe('fails');

    // Nothing judges: every clause of the plan only records a value
    expect(
      refusedBy([{ id: 'bound', bindOnly: true, source: { kind: 'aggregate', fn: 'mean', over: { kind: 'members', metric: 'one' } } }]),
    ).toContain('at least one clause of an ensemble plan judges the members');

    // A share of the members that hold takes each member's verdict from its memberClauses
    const recordOnly: ConditionClause[] = [
      { id: 'one', bindOnly: true, source: { kind: 'runOp', command: { op: 'measureObservables' } }, path: 'liveCells' },
    ];
    expect(refusedBy(structuredClone(SHARE_AT_LEAST(0.6)), recordOnly)).toContain('needs a clause that judges each member');
    const byMean = verifySubmission(
      buildEnsemble({ members: structuredClone(THREE_MEMBERS) }, recordOnly, [
        { source: { kind: 'aggregate', fn: 'mean', over: { kind: 'members', metric: 'one' } }, op: 'ge', value: 1 },
      ]),
    );
    expect(byMean.valid).toBe(true);
    expect(byMean.hypothesisVerdict).toBe('holds');

    // The plan of a task is held to the same rule: the builder refuses to package such a record
    const tasks: BenchmarkTaskConditionSpec[] = [
      {
        taskId: 'ens-one-run-v1',
        taskVersion: '1.0.0',
        ensemblePlan: {
          members: structuredClone(THREE_MEMBERS),
          memberClauses: [structuredClone(ONE_LIVE_CELL)],
          clauses: [{ source: { kind: 'claimed' }, path: 'liveCells', op: 'ge', value: 0 }],
          knownInAdvance: { provenance: 'self-reported', exploratoryRuns: false },
        },
      },
    ];
    expect(() => buildEnsemble({ task: { taskId: 'ens-one-run-v1', taskVersion: '1.0.0' } }, [], [], tasks)).toThrow(
      'the clauses of an ensemble aggregate its members',
    );
  });

  it("costs a member's initial-state measurement on the lattice it starts with", () => {
    const script = [{ command: { op: 'setField', size: 64, preset: 'single', density: 0, seed: 'shrink' } }];
    const sub = (state: 'initial' | 'final') =>
      buildEnsemble(
        {
          members: [
            {
              memberId: 'shrinking',
              initialState: { mode: 'preset', width: 512, height: 512, preset: 'single', seed: 'shrink', density: 0, rule: [...BASE_RULE], steps: 0 },
              commandLog: script,
            },
          ],
        },
        [{ id: 'trajectory', bindOnly: true, source: { kind: 'runOp', state, command: { op: 'measureTrajectory', steps: 2000 } }, path: 'maxLiveCells' }],
        [
          {
            source: { kind: 'aggregate', fn: 'count', over: { kind: 'members', metric: 'trajectory', predicate: { op: 'ge', value: 1 } } },
            op: 'ge',
            value: 1,
          },
        ],
      );
    const planCost = (state: 'initial' | 'final'): number => {
      const built = sub(state);
      return estimateSubmissionCellSteps(built)! - estimateSubmissionCellSteps({ ...built, checkableHypothesis: undefined })!;
    };
    // `final` measures the 64x64 the script left; `initial` measures the 512x512 the member started with
    expect(planCost('initial') - planCost('final')).toBe((512 * 512 - 64 * 64) * 2000);

    // The old estimate let this plan through; it is now refused before any member runs
    const refused = verifySubmission(sub('initial'));
    expect(refused.valid).toBe(false);
    expect(refused.errorCode).toBe('E_COMPUTE_LIMIT');
    expect(refused.computeClass).toBe('ensemble');
    expect(refused.memberResults).toBeUndefined();
    const measured = verifySubmission(sub('final'));
    expect(measured.valid).toBe(true);
    expect(measured.memberResults![0].values.trajectory).toBe(1);
  });

  it('treats the commands of a plan as payloads the verifier runs, not as submitted verdicts', () => {
    const engine = new MargolusEngine({ width: 16, height: 16, rule: [...BASE_RULE] });
    const params: SnapshotParams = { seed: 'payload', density: 0, preset: 'single', edited: false };
    applyPreset(engine, 'single', params.seed, 0);
    // Keys a condition may not carry are ordinary fields of a command's payload
    const document = { ...exportSnapshot(engine, params), result: 'ok', status: 'done' };
    const sub = buildEnsemble(
      {
        members: [
          { ...echoMember('imports', 'single', 'seed-a'), commandLog: [{ command: { op: 'importJson', json: document } }] },
          echoMember('single-b', 'single', 'seed-b'),
        ],
      },
      [structuredClone(ONE_LIVE_CELL)],
      structuredClone(SHARE_AT_LEAST(1)),
    );
    const res = verifySubmission(sub);
    expect(res.valid).toBe(true);
    expect(res.hypothesisVerdict).toBe('holds');
    expect(res.memberResults!.map((m) => m.values.one)).toEqual([1, 1]);

    // ...while a verdict key on a member or on a clause is still refused
    const smuggled = structuredClone(sub) as unknown as Record<string, unknown>;
    ((smuggled.checkableHypothesis as Record<string, unknown>).plan as { members: Array<Record<string, unknown>> }).members[0].holds = true;
    expect(verifySubmission(smuggled).errorCode).toBe('E_HYPOTHESIS_VERDICT_FORBIDDEN');
    const measure = { kind: 'runOp', command: { op: 'measureObservables' } };
    expect(validateConditionClauses([{ source: measure, path: 'liveCells', op: 'eq', value: 1, holds: true }], { forbidVerdictKeys: true }).ok).toBe(false);
    expect(
      validateConditionClauses(
        [{ source: { ...measure, command: { op: 'measureObservables', status: 'x' } }, path: 'liveCells', op: 'eq', value: 1 }],
        { forbidVerdictKeys: true },
      ).ok,
    ).toBe(true);
  });

  it('costs a member for the record it imports: its verification, and the steps on its lattice', () => {
    const imported = new MargolusEngine({ width: 512, height: 512, rule: [...BASE_RULE] });
    const importedParams: SnapshotParams = { seed: 'imported', density: 0, preset: 'single', edited: false };
    applyPreset(imported, 'single', importedParams.seed, 0);
    const inner = buildSubmissionFromEngine(imported, importedParams, {
      title: 'Record a member imports',
      author: 'test-agent',
      authorType: 'agent',
      hypothesis: 'Fixture of the cost estimate of a member; never submitted.',
      labVersion: '2.3.0',
      submittedAt: '2026-12-08T00:00:00.000Z',
      reversibilityCheckSteps: 2,
    }).submission;
    const importing: EnsemblePlanMember = {
      ...echoMember('imports', 'single', 'seed-a'),
      commandLog: [
        { command: { op: 'importJson', json: JSON.stringify(inner) } },
        { command: { op: 'step', count: 10000 } },
      ],
    };
    const sub = buildEnsemble({ members: [importing] }, [structuredClone(ONE_LIVE_CELL)], structuredClone(SHARE_AT_LEAST(1)));
    // The record's reversibility check (2 steps, forward and back), the 10000 steps on the 512x512 it
    // loads, and the member clause, which measures the lattice the script left
    const planCost = estimateSubmissionCellSteps(sub)! - estimateSubmissionCellSteps({ ...sub, checkableHypothesis: undefined })!;
    expect(planCost).toBe(512 * 512 * (2 * 2 + 10000 + 1));

    const refused = verifySubmission(sub);
    expect(refused.valid).toBe(false);
    expect(refused.errorCode).toBe('E_COMPUTE_LIMIT');
    expect(refused.computeClass).toBe('ensemble');
    expect(refused.memberResults).toBeUndefined();
  });

  it('gives plans that differ only in their block different ids (ADR-002 D6, Identity)', () => {
    const one = (member: EnsemblePlanMember, share: number): string =>
      buildEnsemble({ members: [member] }, [structuredClone(ONE_LIVE_CELL)], structuredClone(SHARE_AT_LEAST(share))).id;
    const ids = [
      one(echoMember('a', 'single', 'seed-a'), 1),
      // Two members instead of one
      buildEnsemble({ members: [echoMember('a', 'single', 'seed-a'), echoMember('b', 'single', 'seed-b')] }, [structuredClone(ONE_LIVE_CELL)], structuredClone(SHARE_AT_LEAST(1))).id,
      // Another seed, another threshold
      one(echoMember('a', 'single', 'seed-z'), 1),
      one(echoMember('a', 'single', 'seed-a'), 0.5),
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('importing a submission into the lab neither counts nor runs the members', () => {
    const sub = buildEnsemble(
      { members: [steppingMember('m0', 128, 2000), steppingMember('m1', 128, 2000)] },
      [structuredClone(ONE_LIVE_CELL)],
      structuredClone(SHARE_AT_LEAST(1)),
    );
    const res = verifySubmission(sub, { computeClass: 'submission', evaluateEnsemble: false });
    expect(res.valid).toBe(true);
    expect(res.computeClass).toBe('submission');
    expect(res.hypothesisVerdict).toBeUndefined();
    expect(res.memberResults).toBeUndefined();

    const imported = parseAndValidateImport(JSON.stringify(sub));
    expect(imported.kind).toBe('snapshot');

    // A plan that names a task imports without a task list: the task is not looked up, but the plan
    // is still named by the version of that task
    const taskSub = structuredClone(sub) as unknown as Record<string, unknown>;
    taskSub.checkableHypothesis = { form: 'ensemble', plan: { task: { taskId: 'not-loaded-in-the-browser', taskVersion: '1.0.0' } } };
    taskSub.id = String(taskSub.id).replace(
      /-[0-9a-f]{8}$/,
      `-${recordIdSuffix((taskSub.claimed as { stateHash: string }).stateHash, taskSub.checkableHypothesis as CheckableHypothesisEnsemble)}`,
    );
    expect(() => parseAndValidateImport(JSON.stringify(taskSub))).not.toThrow();
    const unversionedSub = structuredClone(taskSub);
    unversionedSub.checkableHypothesis = { form: 'ensemble', plan: { task: { taskId: 'not-loaded-in-the-browser' } } };
    expect(() => parseAndValidateImport(JSON.stringify(unversionedSub))).toThrow(/taskVersion/);
    // ...while a caller that will judge it does look the task up
    expect(verifySubmission(taskSub).valid).toBe(false);
  });

  it('publishes the form, the preregistration and every member in the index entry', () => {
    const res = verifySubmission(threeMemberSubmission());
    const entry = toCommunityIndexEntry(res.submission!, 'experiments/community/x.json', {
      hypothesisVerdict: res.hypothesisVerdict,
      preregistered: res.ensemble!.preregistered,
      memberResults: res.memberResults,
      ensemble: { membersTotal: res.ensemble!.membersTotal, membersHold: res.ensemble!.membersHold },
    });
    expect(entry.hypothesisForm).toBe('ensemble');
    expect(entry.hypothesisVerdict).toBe('holds');
    expect(entry.preregistered).toBe(false);
    expect(entry.ensemble).toEqual({ membersTotal: 3, membersHold: 2 });
    expect(entry.memberResults).toEqual(res.memberResults);

    // A record without an ensemble is projected exactly as before
    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    const params: SnapshotParams = { seed: 'plain', density: 0, preset: 'single', edited: false };
    applyPreset(engine, 'single', params.seed, 0);
    const plain = buildSubmissionFromEngine(engine, params, {
      title: 'Plain record',
      author: 'test-agent',
      authorType: 'agent',
      hypothesis: 'A record without a checkable hypothesis is projected without the ensemble fields.',
      labVersion: '2.3.0',
      submittedAt: '2026-12-08T00:00:00.000Z',
    }).submission;
    const plainEntry = toCommunityIndexEntry(plain, 'experiments/community/y.json', { hypothesisVerdict: 'not-assessed' });
    expect(plainEntry).not.toHaveProperty('hypothesisForm');
    expect(plainEntry).not.toHaveProperty('preregistered');
    expect(plainEntry).not.toHaveProperty('memberResults');
    expect(plainEntry).not.toHaveProperty('ensemble');
    expect(plainEntry).not.toHaveProperty('hypothesisVerdict');
  });

  it('the catalogue shows the ADR-002 D6 line of a record, in every language', () => {
    const res = verifySubmission(threeMemberSubmission());
    const entry = toCommunityIndexEntry(res.submission!, 'experiments/community/x.json', {
      hypothesisVerdict: res.hypothesisVerdict,
      preregistered: res.ensemble!.preregistered,
      memberResults: res.memberResults,
      ensemble: { membersTotal: 3, membersHold: 2 },
    });
    const translate =
      (locale: 'en' | 'ru' | 'zh') =>
      (key: TranslationKey, vars?: Record<string, string | number>): string => {
        let text: string = TRANSLATIONS[locale][key];
        for (const [name, value] of Object.entries(vars ?? {})) text = text.replaceAll(`{${name}}`, String(value));
        return text;
      };

    // Through the app's own translator, in its default language
    const en = formatHypothesisVerdictLine(entry, (key, vars) => i18n.t(key, vars))!;
    expect(en.text).toBe('ensemble: holds, 2 of 3');
    expect(en.title).toBe(
      [
        TRANSLATIONS.en['snap.hypothesisVerdictTitle'],
        'Result of every member, computed by the verifier:',
        'single-a · one=1 · holds',
        'single-b · one=1 · holds',
        `random-c · one=${res.memberResults![2].values.one} · fails`,
      ].join('\n'),
    );

    // The line the decision itself writes
    const adr = formatHypothesisVerdictLine(
      { ...entry, hypothesisVerdict: 'fails', ensemble: { membersTotal: 6, membersHold: 4 }, preregistered: true, memberResults: undefined },
      translate('en'),
    )!;
    expect(adr.text).toBe('ensemble: fails, 4 of 6, preregistered');
    expect(adr.title).toBe(TRANSLATIONS.en['snap.hypothesisVerdictTitle']);

    expect(formatHypothesisVerdictLine(entry, translate('ru'))!.text).toBe('ensemble: подтверждается, 2 из 3');
    expect(formatHypothesisVerdictLine(entry, translate('zh'))!.text).toBe('ensemble：成立，3 个中 2 个');
    expect(formatHypothesisVerdictLine(entry, translate('ru'))!.title.split('\n')[2]).toBe('single-a · one=1 · подтверждается');
    expect(formatHypothesisVerdictLine(entry, translate('zh'))!.title.split('\n')[4]).toMatch(/^random-c · one=\d+ · 不成立$/);

    expect(formatHypothesisVerdictLine({ hypothesisVerdict: 'holds', hypothesisForm: 'replay' }, translate('en'))!.text).toBe('replay: holds');
    expect(formatHypothesisVerdictLine({ hypothesisVerdict: 'fails', hypothesisForm: 'replay' }, translate('zh'))!.text).toBe('replay：不成立');

    // Free text only: no line, and the badge stays "not assessed"
    expect(formatHypothesisVerdictLine({ hypothesisVerdict: 'not-assessed' }, translate('en'))).toBeNull();
    expect(formatHypothesisVerdictLine({}, translate('en'))).toBeNull();
  });

  it('the relay refuses an ensemble before estimating or running anything, and never reaches GitHub (ADR-002 D4)', async () => {
    const fetchCalls: string[] = [];
    const relayDeps = {
      fetchImpl: async (input: string | URL | Request) => {
        fetchCalls.push(String(input));
        return new Response('{}', { status: 404 });
      },
      rateLimiter: createRateLimiter(),
    };
    const submit = (payload: unknown) =>
      handleRelayRequest(
        new Request('https://relay.example.com/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }),
        RELAY_ENV,
        relayDeps,
      );
    const refusalOf = async (payload: unknown) => {
      const res = await submit(payload);
      return { status: res.status, body: (await res.json()) as { ok: boolean; code: string; error: string } };
    };

    // Small enough for the relay budget, and refused all the same: the form decides, not the size
    const small = await refusalOf(threeMemberSubmission());
    expect(small.status).toBe(422);
    expect(small.body.ok).toBe(false);
    expect(small.body.code).toBe('E_ENSEMBLE_NOT_ALLOWED_ON_RELAY');
    expect(small.body.error).toMatch(/CI only/);

    // Too large even for the relay: still the refusal of the form, not the compute limit
    const large = await refusalOf(
      buildEnsemble(
        { members: [steppingMember('m0', 128, 2000), steppingMember('m1', 128, 2000)] },
        [structuredClone(ONE_LIVE_CELL)],
        structuredClone(SHARE_AT_LEAST(1)),
      ),
    );
    expect(large.status).toBe(422);
    expect(large.body.code).toBe('E_ENSEMBLE_NOT_ALLOWED_ON_RELAY');

    // ADR-005 D1, D4: a record with claimed.sound is refused the same way, with noise as well as gas
    const withSound = structuredClone(threeMemberSubmission()) as unknown as Record<string, unknown>;
    delete withSound.checkableHypothesis;
    (withSound.claimed as Record<string, unknown>).sound = {
      instrument: 'clavichord', excitation: 'noise', seed: 7, notes: [{ pitch: 60, velocity: 90, start: 0, end: 1 }],
      soundVersion: '1', pcmSha256: '0'.repeat(64),
    };
    const sound = await refusalOf(withSound);
    expect(sound.status).toBe(422);
    expect(sound.body.code).toBe('E_SOUND_NOT_ALLOWED_ON_RELAY');

    expect(fetchCalls).toEqual([]);
  });

  it('the ensemble example llms.txt carries verifies as the text says it does', () => {
    const llms = fs.readFileSync(path.resolve(process.cwd(), 'public/llms.txt'), 'utf8').replace(/\r\n/g, '\n');
    const heading = llms.indexOf('**`checkableHypothesis` (a hypothesis the verifier judges;');
    expect(heading).toBeGreaterThan(0);
    const fenceStart = llms.indexOf('```json\n', heading) + '```json\n'.length;
    const documented = JSON.parse(llms.slice(fenceStart, llms.indexOf('```', fenceStart))) as CheckableHypothesisEnsemble;
    expect(documented.form).toBe('ensemble');
    if (!('members' in documented.plan)) throw new Error('the documented plan was expected to list its members');

    // "p2 and p3 are the same with the flip at (32, 31) and (32, 32)"
    const [p0, p1] = documented.plan.members;
    const later = (memberId: string, x: number, y: number): EnsemblePlanMember => ({
      ...structuredClone(p1),
      memberId,
      commandLog: [{ command: { op: 'measureLoschmidtEcho', steps: 8, x, y } }],
    });
    const sub = buildEnsemble({ members: [p0, p1, later('p2', 32, 31), later('p3', 32, 32)] }, documented.memberClauses!, documented.clauses!);
    const res = verifySubmission(sub);

    expect(res.valid).toBe(true);
    expect(res.hypothesisVerdict).toBe('holds');
    expect(res.ensemble).toMatchObject({ membersTotal: 4, membersHold: 3 });
    expect(res.memberResults!.map((m) => [m.memberId, m.values.returns, m.holds])).toEqual([
      ['p0', 3, false],
      ['p1', 1, true],
      ['p2', 1, true],
      ['p3', 1, true],
    ]);
    expect(res.hypothesisClauseResults![0].observed).toBe(0.75);
  });

  it('--detect-form routes an issue by the declared form and sends everything else to the regular job', () => {
    const detect = (issueBody: string): string => runVerifierCli(['--detect-form'], issueBody).trim();

    expect(detect(formatSubmissionIssueMarkdown(threeMemberSubmission()))).toBe('ensemble');

    // The detector reads the declared form; whether the payload is valid is the job's question
    const replay: Record<string, unknown> = {
      ...threeMemberSubmission(),
      checkableHypothesis: { form: 'replay', clauses: [structuredClone(ONE_LIVE_CELL)] },
    };
    expect(detect(formatSubmissionIssueMarkdown(replay as unknown as ExperimentSubmissionV1))).toBe('replay');

    const plain: Record<string, unknown> = { ...threeMemberSubmission() };
    delete plain.checkableHypothesis;
    expect(detect(formatSubmissionIssueMarkdown(plain as unknown as ExperimentSubmissionV1))).toBe('none');

    // A payload that cannot be parsed is left to the regular job, which refuses it with the reason
    expect(detect('```json neon-margolus-submission\n{"kind":"neon-margolus-submission","checkableHypothesis":\n```')).toBe('none');

    expect(() => runVerifierCli(['--compute-class', 'relay'])).toThrow(/--compute-class must be one of submission, ensemble/);
  }, 60_000);

  it('publishes no share, and no verdict of a member, for a plan no member clause of which judges', () => {
    const members = [echoMember('single-a', 'single', 'seed-a'), echoMember('single-b', 'single', 'seed-b')];
    const sub = buildEnsemble(
      { members },
      [{ id: 'one', bindOnly: true, source: { kind: 'runOp', command: { op: 'measureObservables' } }, path: 'liveCells' }],
      // Judged by the mean of what the members measured, not by a share of them
      [
        {
          id: 'mean_one',
          source: { kind: 'aggregate', fn: 'mean', over: { kind: 'members', metric: 'one' } },
          op: 'eq',
          value: 1,
        },
      ],
    );
    const res = verifySubmission(sub);
    expect(res.valid).toBe(true);
    expect(res.hypothesisVerdict).toBe('holds');
    expect(res.memberResults!.map((m) => m.values.one)).toEqual([1, 1]);
    // Every member holds by construction there: a count would say more than was measured
    expect(res.memberResults!.every((m) => !('holds' in m))).toBe(true);
    expect(res.ensemble).not.toHaveProperty('membersHold');
    expect(res.ensemble!.membersTotal).toBe(2);

    const line = formatHypothesisVerdictLine(
      {
        hypothesisVerdict: res.hypothesisVerdict!,
        hypothesisForm: 'ensemble',
        ensemble: { membersTotal: 2 },
        preregistered: false,
        memberResults: res.memberResults!,
      },
      (key, vars) => i18n.t(key, vars),
    )!;
    expect(line.text).toBe('ensemble: holds');
    expect(line.title).toBe(
      [
        TRANSLATIONS.en['snap.hypothesisVerdictTitle'],
        'Result of every member, computed by the verifier:',
        'single-a · one=1',
        'single-b · one=1',
      ].join('\n'),
    );

    // The report on the issue says the same
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-ensemble-unjudged-'));
    try {
      const reportFile = path.join(dir, 'report.md');
      runVerifierCli(
        ['--verify-issue', '--compute-class', 'ensemble', '--report-file', reportFile],
        formatSubmissionIssueMarkdown(sub),
      );
      const report = fs.readFileSync(reportFile, 'utf8');
      expect(report).toContain('`ensemble: holds`, 2 members, none judged by a clause, not preregistered');
      expect(report).toContain('| `single-a` | `single` | one=1 | no clause judges |');
      expect(report).toContain('| `single-b` | `single` | one=1 | no clause judges |');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }

    // A plan a member clause of which judges keeps the share and the verdict of every member
    const judged = verifySubmission(
      buildEnsemble({ members }, [structuredClone(ONE_LIVE_CELL)], structuredClone(SHARE_AT_LEAST(1))),
    );
    expect(judged.ensemble!.membersHold).toBe(2);
    expect(judged.memberResults!.every((m) => m.holds === true)).toBe(true);
  }, 60_000);

  it('the CI report of an ensemble carries the verdict line with the observed share, the compute line and every member', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-ensemble-report-'));
    try {
      const reportFile = path.join(dir, 'report.md');
      const resultFile = path.join(dir, 'result.json');
      const stdout = runVerifierCli(
        ['--verify-issue', '--compute-class', 'ensemble', '--report-file', reportFile, '--result-file', resultFile],
        formatSubmissionIssueMarkdown(threeMemberSubmission()),
      );
      expect(stdout).toContain('### Verification Report: PASSED');

      const report = fs.readFileSync(reportFile, 'utf8');
      // ADR-002 D6: one line per record; D1: the verdict comes with the observed share
      expect(report).toContain(
        '| Hypothesis Verdict | `ensemble: holds`, 2 of 3 members, not preregistered; observed share_holds=0.666667 (computed by the verifier',
      );
      expect(report).toMatch(/\*\*Ensemble compute:\*\* class `ensemble`, 3 members, \d+ estimated cell-steps, \d+\.\d s on this runner\./);
      expect(report).toContain('| `single-a` | `single` | one=1 | true |');
      expect(report).toContain('| `single-b` | `single` | one=1 | true |');
      expect(report).toMatch(/\| `random-c` \| `random` \| one=\d+ \| false \|/);

      const result = JSON.parse(fs.readFileSync(resultFile, 'utf8')) as {
        valid: boolean;
        hypothesisVerdict: string;
        hypothesisForm: string;
        preregistered: boolean;
        computeClass: string;
        ensemble: { membersTotal: number; membersHold: number };
        memberResults: { memberId: string; holds: boolean }[];
        hypothesisClauseResults: { id?: string; observed: number; holds: boolean }[];
        estimatedCellSteps: number;
        elapsedMs: number;
      };
      expect(result).toMatchObject({
        valid: true,
        hypothesisVerdict: 'holds',
        hypothesisForm: 'ensemble',
        preregistered: false,
        computeClass: 'ensemble',
        ensemble: { membersTotal: 3, membersHold: 2 },
      });
      expect(result.memberResults.map((m) => [m.memberId, m.holds])).toEqual([
        ['single-a', true],
        ['single-b', true],
        ['random-c', false],
      ]);
      expect(result.hypothesisClauseResults).toEqual([
        expect.objectContaining({ id: 'share_holds', observed: expect.closeTo(2 / 3, 12), holds: true }),
      ]);
      expect(result.estimatedCellSteps).toBeGreaterThan(0);
      expect(result.elapsedMs).toBeGreaterThanOrEqual(0);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
