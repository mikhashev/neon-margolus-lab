import { POPCOUNT_GROUPS, popcount4 } from '../core/block.ts';
import type { RuleValidationResult } from '../core/types.ts';
import { i18n } from '../i18n/i18n.ts';
import { renderBlockMiniSvg } from './BlockInspectorView.ts';

export type RuleEditorMode = 'conservative' | 'experimental';

export interface RuleEditorCallbacks {
  onSwapRuleOutput: (inputCode: number, targetOutputCode: number) => void;
}

export class RuleEditorView {
  private container: HTMLElement;
  private callbacks: RuleEditorCallbacks;
  private mode: RuleEditorMode = 'conservative';
  private rule: number[] = [];

  constructor(container: HTMLElement, callbacks: RuleEditorCallbacks) {
    this.container = container;
    this.callbacks = callbacks;
  }

  public setMode(mode: RuleEditorMode): void {
    this.mode = mode;
    if (this.rule.length === 16) {
      this.render(this.rule);
    }
  }

  public getMode(): RuleEditorMode {
    return this.mode;
  }

  public render(rule: ArrayLike<number>, _validation?: RuleValidationResult): void {
    this.rule = Array.from(rule);
    this.container.innerHTML = '';

    for (let input = 0; input < 16; input += 1) {
      const output = this.rule[input];
      const pop = popcount4(input);
      const allowedOutputs =
        this.mode === 'conservative'
          ? POPCOUNT_GROUPS[pop]
          : Array.from({ length: 16 }, (_, idx) => idx);

      const card = document.createElement('div');
      card.className = `rule-card${output !== input ? ' modified' : ''}`;

      const head = document.createElement('div');
      head.className = 'rule-card-head';
      head.innerHTML = `<span>#${input} → ${output}</span><span>p=${pop}</span>`;

      const body = document.createElement('div');
      body.className = 'rule-card-body';
      body.innerHTML = `
        ${renderBlockMiniSvg(input, 28, '#22d3ee')}
        <span class="mono muted">→</span>
        ${renderBlockMiniSvg(output, 28, '#f59e0b')}
      `;

      const select = document.createElement('select');
      select.className = 'rule-select';
      select.setAttribute('aria-label', i18n.t('rule.selectAria', { input }));

      for (const candidate of allowedOutputs) {
        const opt = document.createElement('option');
        opt.value = String(candidate);
        opt.textContent = i18n.t('rule.codeOption', {
          code: candidate,
          pop: popcount4(candidate),
        });
        if (candidate === output) {
          opt.selected = true;
        }
        select.appendChild(opt);
      }

      select.addEventListener('change', () => {
        const nextOut = Number(select.value);
        this.callbacks.onSwapRuleOutput(input, nextOut);
      });

      card.appendChild(head);
      card.appendChild(body);
      card.appendChild(select);
      this.container.appendChild(card);
    }
  }
}
