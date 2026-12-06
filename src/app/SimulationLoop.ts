export interface LoopMetrics {
  measuredFps: number;
  measuredStepsPerSec: number;
  isThrottled: boolean;
}

export interface LoopCallbacks {
  onStep: (direction: 1 | -1) => void;
  onRender: (stepped: boolean, metrics: LoopMetrics) => void;
}

/**
 * Цикл симуляции с фиксированным дискретным шагом, отделённый от частоты кадров рендера.
 * Ограничивает бюджет времени на шаги за один кадр (по умолчанию 8 мс), чтобы интерфейс не зависал на 512×512.
 */
export class SimulationLoop {
  private callbacks: LoopCallbacks;
  private rafId: number | null = null;
  private running = false;
  private direction: 1 | -1 = 1;
  private targetStepsPerSec = 24;
  private accumulator = 0;
  private lastTimeMs = 0;

  private windowStartMs = 0;
  private framesInWindow = 0;
  private stepsInWindow = 0;
  private metrics: LoopMetrics = {
    measuredFps: 0,
    measuredStepsPerSec: 0,
    isThrottled: false,
  };

  private readonly maxStepBudgetMs = 8;
  private readonly maxStepsPerFrame = 16;

  constructor(callbacks: LoopCallbacks) {
    this.callbacks = callbacks;
  }

  public start(): void {
    if (this.rafId !== null) {
      return;
    }
    const now = performance.now();
    this.lastTimeMs = now;
    this.windowStartMs = now;
    this.rafId = requestAnimationFrame(this.tick);
  }

  public stop(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public setRunning(running: boolean): void {
    this.running = running;
    this.accumulator = 0;
  }

  public isRunning(): boolean {
    return this.running;
  }

  public setDirection(direction: 1 | -1): void {
    this.direction = direction;
  }

  public getDirection(): 1 | -1 {
    return this.direction;
  }

  public setTargetStepsPerSec(sps: number): void {
    this.targetStepsPerSec = Math.max(1, Math.min(240, sps));
  }

  public getTargetStepsPerSec(): number {
    return this.targetStepsPerSec;
  }

  public getMetrics(): LoopMetrics {
    return { ...this.metrics };
  }

  private tick = (nowMs: number): void => {
    const dtSec = Math.min(0.1, Math.max(0, (nowMs - this.lastTimeMs) / 1000));
    this.lastTimeMs = nowMs;

    let stepsExecuted = 0;
    if (this.running) {
      this.accumulator += dtSec * this.targetStepsPerSec;
      const stepStartMs = performance.now();

      while (this.accumulator >= 1 && stepsExecuted < this.maxStepsPerFrame) {
        if (stepsExecuted > 0 && performance.now() - stepStartMs >= this.maxStepBudgetMs) {
          // Сбрасываем накопленный долг, чтобы сохранить отзывчивость UI на больших полях
          this.accumulator = 0;
          break;
        }
        this.callbacks.onStep(this.direction);
        this.accumulator -= 1;
        stepsExecuted += 1;
      }

      if (stepsExecuted >= this.maxStepsPerFrame && this.accumulator > 1) {
        this.accumulator = 0;
      }
    }

    this.framesInWindow += 1;
    this.stepsInWindow += stepsExecuted;

    const windowElapsed = nowMs - this.windowStartMs;
    if (windowElapsed >= 500) {
      const sec = windowElapsed / 1000;
      const measuredFps = Math.round(this.framesInWindow / sec);
      const measuredStepsPerSec = Math.round((this.stepsInWindow / sec) * 10) / 10;
      const isThrottled =
        this.running &&
        this.targetStepsPerSec >= 10 &&
        measuredStepsPerSec < this.targetStepsPerSec * 0.78;

      this.metrics = {
        measuredFps,
        measuredStepsPerSec,
        isThrottled,
      };
      this.windowStartMs = nowMs;
      this.framesInWindow = 0;
      this.stepsInWindow = 0;
    }

    this.callbacks.onRender(stepsExecuted > 0, this.metrics);
    this.rafId = requestAnimationFrame(this.tick);
  };
}
