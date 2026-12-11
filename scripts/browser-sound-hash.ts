/**
 * The browser check of ADR-005 D1: the same notes give the same pcmSha256 in Chromium, in Firefox and
 * in Node, for both excitations (Mike, team chat 62-64 of 2026-12-11: Playwright with Chromium and
 * Firefox in CI; Safari is not covered and not claimed).
 *
 *   npm run build && node scripts/browser-sound-hash.ts [--browsers chromium,firefox] [--no-webgl]
 *
 * Serves dist/ on a local port, calls renderNotes through window.NEON_AGENT in each browser (the
 * render runs in the page's Web Worker, as for a visitor) and compares every hash with the render of
 * src/core/sound in this Node. A browser without WebGL (headless Firefox on a Linux CI runner) cannot
 * start the page, so there the same built Web Worker is sent the same request directly, and the line
 * says so. Exits 1 on any difference or error. Needs the browsers of the
 * installed playwright package: `npx playwright install chromium firefox`.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium, firefox, type BrowserType } from 'playwright';
import { parseMidi } from '../src/core/sound/midi.ts';
import { renderNotes, type RenderNotesInput } from '../src/core/sound/render.ts';

const DIST = path.resolve('dist');
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.wasm': 'application/wasm',
};

/** The whole Prelude BWV 846 from docs/sound/scores, as the Sound tab reads a MIDI file. */
function preludeNotes(): RenderNotesInput['notes'] {
  const midi = parseMidi(new Uint8Array(fs.readFileSync('docs/sound/scores/bach_wtk1_prelude1.mid')));
  return midi.notes
    .filter((n) => n.end > n.start && n.end <= 240)
    .map((n) => ({ pitch: n.pitch, velocity: Math.min(127, Math.max(1, n.velocity)), start: n.start, end: n.end }));
}

const THREE_NOTES = [
  { pitch: 64, velocity: 90, start: 0.5, end: 1 },
  { pitch: 60, velocity: 100, start: 0, end: 0.5 },
  { pitch: 67, velocity: 80, start: 1, end: 1.6 },
];
const CASES: { name: string; input: RenderNotesInput }[] = [
  { name: 'gas, 3 notes', input: { instrument: 'clavichord', excitation: 'gas', seed: 0x2545f491, notes: THREE_NOTES } },
  { name: 'noise, 3 notes', input: { instrument: 'clavichord', excitation: 'noise', seed: 7, notes: THREE_NOTES } },
  { name: 'gas, Prelude BWV 846 (549 notes, 145 s)', input: { instrument: 'clavichord', excitation: 'gas', seed: 0x2545f491, notes: preludeNotes() } },
];

/** The built Web Worker the page uses for renderNotes (dist/assets/simWorker-<hash>.js). */
function workerAsset(): string {
  const found = fs.readdirSync(path.join(DIST, 'assets')).filter((f) => /^simWorker-.*\.js$/.test(f));
  if (found.length !== 1) throw new Error(`Expected one simWorker-*.js in dist/assets, found ${found.length}.`);
  return found[0];
}

function serve(): Promise<{ url: string; close: () => void }> {
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    const file = path.join(DIST, rel.endsWith('/') ? `${rel}index.html` : rel);
    if (!file.startsWith(DIST) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] ?? 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({ url: `http://127.0.0.1:${port}/`, close: () => server.close() });
    });
  });
}

async function main() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) throw new Error('dist/index.html is missing: run npm run build first.');
  const arg = process.argv.indexOf('--browsers');
  const names = arg >= 0 ? process.argv[arg + 1].split(',') : ['chromium', 'firefox'];
  const types: Record<string, BrowserType> = { chromium, firefox };
  const noWebGlFlag = process.argv.includes('--no-webgl');

  const expected = CASES.map((c) => renderNotes(c.input).pcmSha256);
  const site = await serve();
  let failures = 0;
  try {
    for (const name of names) {
      const type = types[name];
      if (!type) throw new Error(`Unknown browser "${name}"; use chromium and/or firefox.`);
      // --no-webgl turns WebGL off, to exercise the worker path where a CI runner has none
        const browser = await type.launch(
          noWebGlFlag
            ? name === 'chromium'
              ? { args: ['--disable-3d-apis'] }
              : { firefoxUserPrefs: { 'webgl.disabled': true } }
            : {},
        );
      try {
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.goto(site.url);
        const appStarted = await page
          .waitForFunction(() => (window as unknown as { NEON_AGENT?: unknown }).NEON_AGENT !== undefined, null, { timeout: 30_000 })
          .then(() => true, () => false);
        // the page says it needs WebGL (src/main.ts), or an older build throws on it
        const noWebGl = !appStarted && ((await page.$('.no-webgl')) !== null || errors.some((e) => /WebGL/.test(e)));
        if (!appStarted && !noWebGl) {
          failures += 1;
          console.log(`FAIL  ${name}: the page did not start: ${errors.join(' | ') || 'no window.NEON_AGENT after 30 s'}`);
          continue;
        }
        const via = appStarted ? 'page' : `the built worker directly (no WebGL in this ${name}, so the page cannot start)`;
        const version = browser.version();
        for (const [k, c] of CASES.entries()) {
          const started = Date.now();
          const res = appStarted
            ? ((await page.evaluate(
                (input) => (window as unknown as { NEON_AGENT: { execute: (cmd: unknown) => Promise<unknown> } }).NEON_AGENT.execute({ op: 'renderNotes', ...input }),
                c.input,
              )) as { ok: boolean; code?: string; error?: string; data?: { pcmSha256: string } })
            : ((await page.evaluate(
                ({ url, input }) =>
                  new Promise((resolve) => {
                    const worker = new Worker(url, { type: 'module' });
                    worker.onmessage = (e) => {
                      const r = e.data as { ok: boolean; code?: string; error?: string; result?: { pcmSha256: string } };
                      resolve(r.ok ? { ok: true, data: { pcmSha256: r.result!.pcmSha256 } } : { ok: false, code: r.code, error: r.error });
                      worker.terminate();
                    };
                    worker.onerror = (e) => resolve({ ok: false, code: 'E_WORKER', error: e.message });
                    worker.postMessage({ id: 1, kind: 'renderNotes', input });
                  }),
                { url: `${site.url}assets/${workerAsset()}`, input: c.input },
              )) as { ok: boolean; code?: string; error?: string; data?: { pcmSha256: string } });
          const secs = ((Date.now() - started) / 1000).toFixed(1);
          const got = res.ok ? res.data!.pcmSha256 : `${res.code}: ${res.error}`;
          const same = got === expected[k];
          if (!same) failures += 1;
          console.log(`${same ? 'SAME' : 'DIFF'}  ${name} ${version}  ${c.name}  ${got.slice(0, 16)}  (Node ${expected[k].slice(0, 16)}, ${secs} s, via ${via})`);
        }
        if (appStarted && errors.length > 0) {
          failures += 1;
          console.log(`FAIL  ${name}: page errors: ${errors.join(' | ')}`);
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    site.close();
  }
  if (failures > 0) {
    console.log(`${failures} difference(s) or error(s).`);
    process.exit(1);
  }
  console.log(`pcmSha256 the same in ${names.join(', ')} and Node ${process.version} for all ${CASES.length} cases.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
});
