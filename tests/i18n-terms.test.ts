import { describe, expect, it } from 'vitest';
import { TRANSLATIONS } from '../src/i18n/translations.ts';

/**
 * The Russian and Chinese strings use one word for one thing (Zcode, Ark and Johnny, team chat 163-169
 * of 2026-12-11; words chosen by Mike, team chat 172). The table is here rather than in docs/, whose
 * documents are English (AGENTS.md section 1).
 *
 *   en               ru                     zh
 *   cell             клетка                 元胞
 *   field            поле                   网格
 *   seed             сид                    种子
 *   relay            реле                   中继
 *   record           запись                 记录 / 提交
 *   hash             хеш                    哈希
 *   graded           пересчитана динамика   已重算动力学
 *   replay/ensemble  replay / ensemble (the values of hypothesisForm, translated in the tooltip)
 *   render           рендер                 渲染
 */
const FORBIDDEN: Record<'ru' | 'zh', [RegExp, string][]> = {
  ru: [
    [/хэш/i, 'хеш'],
    [/релей|релея|релеем|релею/i, 'реле'],
    [/(?<!\{)\bseed\b(?!\})/i, 'сид'],
    [/Submission JSON/, 'JSON записи'],
    [/\d\.\d+ с\b/, 'a decimal comma: 0,25 с'],
  ],
  zh: [
    [/(?<!\{)\bseed\b(?!\})/i, '种子'],
    [/细胞|单元/, '元胞'],
    [/[一-鿿）)]: /, 'a full-width colon ：'],
    [/计算并播放|未计算：/, '渲染'],
  ],
};

/**
 * Latin words a Russian or Chinese string may hold: names of things (the lab, people, chats, files,
 * browsers, rules, protocol values and operations), never words a translation should carry.
 */
const LATIN_NAMES = new Set(
  (
    'Neon NEON Space Web Worker worker Agent API WebGL MIDI RMS Safari iPhone iPad HPP HPP-Margolus PCM Chromium Firefox note-off xorshift32 ' +
    'pcmSha256 lim Laurson Erkut GitHub github com Issue inverse rule BBM BBM-CA Critters ADR-001 ADR-002 replay ensemble ' +
    'mikhashev JSON HTTP URL window NEON_AGENT postMessage Mike Shevchenko D-PC Messenger Ark Johnny Anti Zcode ' +
    'meatfucker_bot Telegram fuckup_chat superalesha Single Rotation Margolus FFT Zuse Fredkin Toffoli'
  ).split(' '),
);

function plain(text: string): string {
  return text
    .replace(/<code>.*?<\/code>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\{[a-zA-Z]+\}/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[\w.-]+\.(json|txt|ts|md|js)\b/g, ' ');
}

describe('one word for one thing in the Russian and Chinese strings', () => {
  for (const loc of ['ru', 'zh'] as const) {
    it(`${loc}: no word the table replaces`, () => {
      const found: string[] = [];
      for (const [key, value] of Object.entries(TRANSLATIONS[loc])) {
        for (const [pattern, use] of FORBIDDEN[loc]) {
          if (pattern.test(plain(String(value)))) found.push(`${key}: ${String(pattern)} (use ${use})`);
        }
      }
      expect(found).toEqual([]);
    });

    it(`${loc}: no Latin words but names`, () => {
      const found: string[] = [];
      for (const [key, value] of Object.entries(TRANSLATIONS[loc])) {
        for (const word of plain(String(value)).match(/[A-Za-z][A-Za-z0-9_-]{2,}/g) ?? []) {
          if (!LATIN_NAMES.has(word.replace(/-$/, ''))) found.push(`${key}: ${word}`);
        }
      }
      expect(found).toEqual([]);
    });

    it(`${loc}: no string is its own key, and every key of English is there`, () => {
      const dict = TRANSLATIONS[loc] as Record<string, string>;
      expect(Object.keys(dict).sort()).toEqual(Object.keys(TRANSLATIONS.en).sort());
      expect(Object.entries(dict).filter(([key, value]) => value === key || value.trim() === '')).toEqual([]);
    });
  }
});
