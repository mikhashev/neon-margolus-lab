import { boardStartCells } from '../core/boardStart.ts';
import { MargolusEngine } from '../core/engine.ts';
import { HPP_GAS_RULE } from '../core/rules.ts';
import { EXCITATION_SAMPLES, GAS_REGION, GAS_SIZE, RATE } from '../core/sound/excitation.ts';

/**
 * The gas whose local particle count excites a sound (ADR-005 D3.3), stepped in time with the playback
 * so the view can show it (Mike, team chat 175-177 of 2026-12-11). Its own engine: the lab's field is
 * neither read nor changed. One step per sample, 46,875 a second; it starts again from the boards'
 * start state every 10 s, as the excitation is 10 s long and notes read it in a loop. Notes take their
 * excitation from different places in it, so this shows the source, not each note.
 */
export class ExcitationGas {
  readonly engine: MargolusEngine;
  readonly seed: number;
  private stepped = 0;

  constructor(seed: number) {
    this.seed = seed;
    this.engine = new MargolusEngine({ width: GAS_SIZE, height: GAS_SIZE, rule: [...HPP_GAS_RULE] });
    this.reset();
  }

  /** The region whose count is the excitation: GAS_REGION x GAS_REGION cells at (0, 0) (ADR-005 D3.3). */
  static readonly REGION = { x: 0, y: 0, width: GAS_REGION, height: GAS_REGION };

  get step(): number {
    return this.stepped;
  }

  private reset(): void {
    this.engine.loadState(boardStartCells(GAS_SIZE, GAS_SIZE, this.seed), 0, 0);
    this.stepped = 0;
  }

  /**
   * Steps toward the sample played at `seconds`, at most `maxSteps` in one call, so a jump of the
   * playhead is caught up over a few frames instead of freezing one.
   */
  advanceTo(seconds: number, maxSteps = 2000): number {
    const target = Math.floor(Math.max(0, seconds) * RATE) % EXCITATION_SAMPLES;
    if (target < this.stepped && this.stepped - target <= maxSteps) {
      // a small step back of the audio clock: the rule is reversible, so step back (Zcode, team chat 182)
      while (this.stepped > target) {
        this.engine.stepBackward();
        this.stepped -= 1;
      }
      return this.stepped;
    }
    if (target < this.stepped) this.reset();
    const n = Math.min(target - this.stepped, maxSteps);
    for (let i = 0; i < n; i += 1) this.engine.stepForward();
    this.stepped += n;
    return this.stepped;
  }

  /** The particles in the region now: the excitation's raw count at this step. */
  regionCount(): number {
    let n = 0;
    for (let y = 0; y < GAS_REGION; y += 1) {
      for (let x = 0; x < GAS_REGION; x += 1) n += this.engine.cells[y * GAS_SIZE + x];
    }
    return n;
  }
}
