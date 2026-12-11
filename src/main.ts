import './styles.css';
import { TRANSLATIONS } from './i18n/translations.ts';
import type { Locale } from './core/types.ts';
import { AppController } from './ui/AppController.ts';

/** True when this browser can create a WebGL context, which the lattice view needs. */
function hasWebGl(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function pageLocale(): Locale {
  const asked = new URLSearchParams(window.location.search).get('lang') ?? navigator.language ?? 'en';
  return asked.startsWith('ru') ? 'ru' : asked.startsWith('zh') ? 'zh' : 'en';
}

/**
 * Without WebGL the lab cannot start (sound included), so the page says so instead of staying blank
 * (Mike, team chat 161 of 2026-12-11: a plain message now, starting without the lattice view later).
 */
function showNoWebGl(): void {
  const t = TRANSLATIONS[pageLocale()];
  const box = document.createElement('div');
  box.className = 'no-webgl';
  box.setAttribute('role', 'alert');
  const title = document.createElement('h2');
  title.textContent = t['app.noWebglTitle'];
  const text = document.createElement('p');
  text.textContent = t['app.noWebglText'];
  box.append(title, text);
  // the controls below would not work, so they are hidden rather than left looking alive
  for (const child of Array.from(document.body.children)) (child as HTMLElement).style.display = 'none';
  document.body.prepend(box);
}

window.addEventListener('DOMContentLoaded', () => {
  if (!hasWebGl()) {
    showNoWebGl();
    return;
  }
  try {
    new AppController();
  } catch (err) {
    if (/WebGL/i.test(err instanceof Error ? err.message : String(err))) showNoWebGl();
    throw err;
  }
});
