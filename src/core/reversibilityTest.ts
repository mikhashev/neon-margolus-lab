import type { MargolusEngine } from './engine.ts';
import type { Locale, ReversibilityTestResult } from './types.ts';

function formatNotReversible(locale: Locale): string {
  if (locale === 'ru') {
    return 'FAIL: текущая таблица правил не является обратимой перестановкой 0..15.';
  }
  if (locale === 'zh') {
    return 'FAIL: 当前规则表不是 0..15 的可逆双射置换。';
  }
  return 'FAIL: current rule table is not a reversible permutation of 0..15.';
}

function formatResultMessage(
  locale: Locale,
  passed: boolean,
  steps: number,
  total: number,
  initialPhase: number,
  initialStep: number,
  elapsedMs: number,
  mismatchedCells: number,
  phaseMatched: boolean,
  stepCountMatched: boolean,
): string {
  if (passed) {
    if (locale === 'ru') {
      return `PASS: ${steps} шагов вперёд + ${steps} назад восстановили все ${total} клеток, фазу (${initialPhase}) и шаг (${initialStep}) за ${elapsedMs.toFixed(1)} мс.`;
    }
    if (locale === 'zh') {
      return `PASS: 前进 ${steps} 步 + 后退 ${steps} 步已完整还原全部 ${total} 个细胞、相位 (${initialPhase}) 与步数 (${initialStep})，耗时 ${elapsedMs.toFixed(1)} ms。`;
    }
    return `PASS: ${steps} forward + ${steps} backward steps restored all ${total} cells, phase (${initialPhase}), and step (${initialStep}) in ${elapsedMs.toFixed(1)} ms.`;
  }

  if (locale === 'ru') {
    return `FAIL: расхождений клеток = ${mismatchedCells}, фаза совпала = ${phaseMatched ? 'да' : 'нет'}, шаг совпал = ${stepCountMatched ? 'да' : 'нет'}.`;
  }
  if (locale === 'zh') {
    return `FAIL: 细胞差异数 = ${mismatchedCells}，相位一致 = ${phaseMatched ? '是' : '否'}，步数一致 = ${stepCountMatched ? '是' : '否'}。`;
  }
  return `FAIL: mismatched cells = ${mismatchedCells}, phase matched = ${phaseMatched ? 'yes' : 'no'}, step matched = ${stepCountMatched ? 'yes' : 'no'}.`;
}

/**
 * Snapshots field + phase, runs N forward steps and N backward steps,
 * then compares every cell bit, phase, and stepCount.
 */
export function runReversibilitySelfTest(
  engine: MargolusEngine,
  steps: number,
  locale: Locale = 'en',
): ReversibilityTestResult {
  if (!Number.isInteger(steps) || steps < 1) {
    throw new Error(`Steps must be an integer >= 1 (got: ${String(steps)}).`);
  }

  if (!engine.inverseRule) {
    return {
      passed: false,
      steps,
      mismatchedCells: 0,
      firstMismatch: null,
      phaseMatched: false,
      stepCountMatched: false,
      initialLiveCells: engine.getLiveCount(),
      minLiveCells: engine.getLiveCount(),
      maxLiveCells: engine.getLiveCount(),
      finalLiveCells: engine.getLiveCount(),
      elapsedMs: 0,
      message: formatNotReversible(locale),
    };
  }

  const initialCells = engine.cloneCells();
  const initialPhase = engine.nextPhase;
  const initialStep = engine.stepCount;
  const initialLive = engine.getLiveCount();

  let minLive = initialLive;
  let maxLive = initialLive;

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  for (let i = 0; i < steps; i += 1) {
    engine.stepForward();
    const live = engine.getLiveCount();
    if (live < minLive) minLive = live;
    if (live > maxLive) maxLive = live;
  }

  for (let i = 0; i < steps; i += 1) {
    engine.stepBackward();
    const live = engine.getLiveCount();
    if (live < minLive) minLive = live;
    if (live > maxLive) maxLive = live;
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const elapsedMs = Math.max(0, t1 - t0);

  let mismatchedCells = 0;
  let firstMismatch: { x: number; y: number; expected: number; actual: number } | null = null;
  const total = engine.width * engine.height;

  for (let i = 0; i < total; i += 1) {
    const expected = initialCells[i];
    const actual = engine.cells[i];
    if (expected !== actual) {
      mismatchedCells += 1;
      if (!firstMismatch) {
        firstMismatch = {
          x: i % engine.width,
          y: Math.floor(i / engine.width),
          expected,
          actual,
        };
      }
    }
  }

  const phaseMatched = engine.nextPhase === initialPhase;
  const stepCountMatched = engine.stepCount === initialStep;
  const finalLive = engine.getLiveCount();
  const passed = mismatchedCells === 0 && phaseMatched && stepCountMatched;

  if (!passed) {
    engine.loadState(initialCells, initialPhase, initialStep);
  }

  const message = formatResultMessage(
    locale,
    passed,
    steps,
    total,
    initialPhase,
    initialStep,
    elapsedMs,
    mismatchedCells,
    phaseMatched,
    stepCountMatched,
  );

  return {
    passed,
    steps,
    mismatchedCells,
    firstMismatch,
    phaseMatched,
    stepCountMatched,
    initialLiveCells: initialLive,
    minLiveCells: minLive,
    maxLiveCells: maxLive,
    finalLiveCells: finalLive,
    elapsedMs,
    message,
  };
}
