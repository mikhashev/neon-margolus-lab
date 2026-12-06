import { decodeBlock } from '../core/block.ts';
import type { BlockInspection } from '../core/types.ts';
import { i18n } from '../i18n/i18n.ts';

export function renderBlockMiniSvg(code: number, size = 34, accent = '#22d3ee'): string {
  const [a, b, c, d] = decodeBlock(code);
  const bits = [a, b, c, d];
  const half = size / 2;
  const pad = 2;
  const cellSize = half - pad * 1.5;

  const rects = bits
    .map((bit, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const x = pad + col * (cellSize + pad);
      const y = pad + row * (cellSize + pad);
      const fill = bit ? accent : '#0d1526';
      const stroke = bit ? '#e0f2fe' : '#253552';
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cellSize.toFixed(1)}" height="${cellSize.toFixed(1)}" rx="2" fill="${fill}" stroke="${stroke}" stroke-width="1"/>`;
    })
    .join('');

  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-hidden="true">${rects}</svg>`;
}

export class BlockInspectorView {
  private container: HTMLElement;

  constructor(container: HTMLElement) {
    this.container = container;
    this.render(null);
  }

  public render(info: BlockInspection | null): void {
    if (!info) {
      this.container.innerHTML = `<p class="hint-text">${i18n.t('inspector.empty')}</p>`;
      return;
    }

    const wraps = info.wrapsX || info.wrapsY;
    const wrapBadge = wraps
      ? `<span class="wrap-badge">${i18n.t('inspector.wrapBadge')}</span>`
      : '';
    const coordsText = info.cells.map((c) => `${c.role}:(${c.x},${c.y})`).join(' ');

    this.container.innerHTML = `
      <div class="block-inspector">
        <div class="inspector-meta">
          <span class="mono">${i18n.t('inspector.blockLabel', { x: info.blockX, y: info.blockY })}</span>
          <span class="mono muted">${i18n.t('inspector.phaseLabel', { phase: info.phase })}</span>
          ${wrapBadge}
        </div>
        <div class="inspector-diagram">
          <div class="mini-block-wrap">
            ${renderBlockMiniSvg(info.inputCode, 38, '#22d3ee')}
            <span class="mono">${i18n.t('inspector.inLabel', { code: info.inputCode })}</span>
          </div>
          <span class="mono muted">→</span>
          <div class="mini-block-wrap">
            ${renderBlockMiniSvg(info.outputCode, 38, '#f59e0b')}
            <span class="mono">${i18n.t('inspector.outLabel', { code: info.outputCode })}</span>
          </div>
        </div>
        <div class="hint-text mono">${coordsText}</div>
      </div>
    `;
  }
}
