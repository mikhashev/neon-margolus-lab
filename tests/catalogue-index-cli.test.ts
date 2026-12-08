import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type BenchmarkTaskConditionSpec, type EnsemblePlanSpec } from '../src/core/conditions.ts';
import { MargolusEngine } from '../src/core/engine.ts';
import { applyPreset } from '../src/core/presets.ts';
import { BASE_RULE } from '../src/core/rules.ts';
import { buildSubmissionFromEngine } from '../src/core/submission.ts';
import type { SnapshotParams } from '../src/core/types.ts';

const ROOT = process.cwd();
const tmpDirs: string[] = [];

afterEach(() => {
  for (const dir of tmpDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** A copy of what the verifier CLI reads, outside the clone. */
function copyVerifierInput(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nml-index-check-'));
  tmpDirs.push(dir);
  for (const file of ['scripts', 'src/core', 'public/experiments/community', 'public/benchmarks']) {
    fs.cpSync(path.join(ROOT, file), path.join(dir, file), { recursive: true });
  }
  fs.cpSync(path.join(ROOT, 'public/formal-spec.json'), path.join(dir, 'public/formal-spec.json'));
  return dir;
}

function runVerifier(dir: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const run = spawnSync(process.execPath, ['scripts/verify-submissions.ts', ...args], {
    cwd: dir,
    encoding: 'utf8',
  });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
}

function checkIndex(dir: string): { status: number | null; stdout: string; stderr: string } {
  return runVerifier(dir, ['--check-index']);
}

describe('verify-submissions --check-index', () => {
  it('compares the catalogue index by content: CRLF line endings are not a stale index, a change is', () => {
    const dir = copyVerifierInput();
    const indexPath = path.join(dir, 'public/experiments/community/index.json');
    const pristine = checkIndex(dir);
    expect(pristine.status, `${pristine.stdout}\n${pristine.stderr}`).toBe(0);

    // A Windows checkout with core.autocrlf=true writes CRLF; the content is the same index
    const asLF = fs.readFileSync(indexPath, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(indexPath, asLF.replace(/\n/g, '\r\n'));
    const crlf = checkIndex(dir);
    expect(crlf.status, `${crlf.stdout}\n${crlf.stderr}`).toBe(0);
    expect(crlf.stdout).toContain('is up to date');

    const changed = JSON.parse(asLF) as { count: number };
    changed.count += 1;
    fs.writeFileSync(indexPath, JSON.stringify(changed, null, 2));
    const refused = checkIndex(dir);
    expect(refused.status).toBe(1);
    expect(refused.stderr).toContain('is out of date');
  }, 60_000);
});

describe('verify-submissions --benchmark-tasks', () => {
  it('judges the catalogue by the tasks it is given, so a plan the base does not carry is not preregistered', () => {
    const dir = copyVerifierInput();
    const tasksPath = path.join(dir, 'public', 'benchmarks', 'tasks.json');
    const ofTheBase = fs.readFileSync(tasksPath, 'utf8');

    // A pull request brings a task with an ensemble plan and a record that uses the plan
    const plan: EnsemblePlanSpec = {
      members: ['a', 'b'].map((memberId) => ({
        memberId,
        initialState: {
          mode: 'preset',
          width: 64,
          height: 64,
          preset: 'single',
          seed: memberId,
          density: 0,
          rule: [...BASE_RULE],
          steps: 0,
        },
        commandLog: [{ command: { op: 'measureLoschmidtEcho', steps: 8, x: 32, y: 32 } }],
      })),
      memberClauses: [
        { id: 'one', source: { kind: 'runOp', command: { op: 'measureObservables' } }, path: 'liveCells', op: 'eq', value: 1 },
      ],
      clauses: [{ source: { kind: 'aggregate', fn: 'share', over: { kind: 'members' } }, op: 'ge', value: 1 }],
      knownInAdvance: { provenance: 'self-reported', exploratoryRuns: true, note: 'Fixture: probes on the same rule before the plan.' },
    };
    const tasks = JSON.parse(ofTheBase) as { tasks: BenchmarkTaskConditionSpec[] };
    tasks.tasks.push({ taskId: 'ens-cli-v1', taskVersion: '1.0.0', ensemblePlan: plan });
    fs.writeFileSync(tasksPath, `${JSON.stringify(tasks, null, 2)}\n`);

    const engine = new MargolusEngine({ width: 64, height: 64, rule: [...BASE_RULE] });
    const params: SnapshotParams = { seed: 'cli-tasks', density: 0, preset: 'single', edited: false };
    applyPreset(engine, 'single', params.seed, 0);
    const { submission } = buildSubmissionFromEngine(engine, params, {
      title: 'Catalogue pass fixture',
      author: 'test-agent',
      authorType: 'agent',
      hypothesis: 'Fixture of the tasks a pull request is judged by; never submitted.',
      labVersion: '2.4.0',
      submittedAt: '2026-12-08T00:00:00.000Z',
      checkableHypothesis: { form: 'ensemble', plan: { task: { taskId: 'ens-cli-v1', taskVersion: '1.0.0' } } },
      benchmarkTasks: tasks.tasks,
    });
    fs.writeFileSync(
      path.join(dir, 'public/experiments/community', `${submission.id}.json`),
      `${JSON.stringify(submission, null, 2)}\n`,
    );
    const built = runVerifier(dir, ['--build-index']);
    expect(built.status, `${built.stdout}\n${built.stderr}`).toBe(0);

    // By the tasks of the pull request the record is valid, and its entry says preregistered
    const own = runVerifier(dir, ['--check-all', '--check-index']);
    expect(own.status, own.stderr).toBe(0);
    const index = JSON.parse(fs.readFileSync(path.join(dir, 'public/experiments/community/index.json'), 'utf8')) as {
      entries: Array<{ id: string; preregistered?: boolean }>;
    };
    expect(index.entries.find((entry) => entry.id === submission.id)?.preregistered).toBe(true);

    // By the tasks of the base branch, which do not carry the plan, the record is refused
    const baseTasks = path.join(dir, 'benchmark-tasks.of-the-base.json');
    fs.writeFileSync(baseTasks, ofTheBase);
    const byBase = runVerifier(dir, ['--check-all', '--check-index', '--benchmark-tasks', baseTasks]);
    expect(byBase.status).toBe(1);
    expect(byBase.stderr).toContain(`${submission.id}.json`);
    expect(byBase.stderr).toContain('is not in the benchmark task list');

    // A file that is no task list is refused, not passed over for the checkout's tasks
    const unreadable = runVerifier(dir, ['--check-all', '--benchmark-tasks', path.join(dir, 'no-such-file.json')]);
    expect(unreadable.status).toBe(2);
    expect(unreadable.stderr).toContain('--benchmark-tasks must name a readable file');

    // The flag without a file is refused too: the checkout's own tasks never stand in for it
    const missing = runVerifier(dir, ['--check-all', '--check-index', '--benchmark-tasks']);
    expect(missing.status).toBe(2);
    expect(missing.stderr).toContain('--benchmark-tasks requires a file path');
  }, 60_000);

  it('has the pull request workflow judge by the tasks of the base branch, then by its own', () => {
    const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'verify-community-pr.yml'), 'utf8');
    expect(workflow).toMatch(/pull_request:\s*\n\s*paths:\s*\n(?:\s*- '[^']+'\s*\n)*\s*- 'public\/benchmarks\/tasks\.json'/);
    expect(workflow).toContain('git fetch --depth=1 origin "$BASE_REF"');
    expect(workflow).toContain('git show "FETCH_HEAD:public/benchmarks/tasks.json"');
    expect(workflow).toContain('--check-all --check-index --benchmark-tasks');
    const byBase = workflow.indexOf('--benchmark-tasks');
    const byItsOwn = workflow.lastIndexOf('node scripts/verify-submissions.ts --check-all --check-index');
    expect(byBase).toBeGreaterThan(-1);
    expect(byBase).toBeLessThan(byItsOwn);
  });
});
