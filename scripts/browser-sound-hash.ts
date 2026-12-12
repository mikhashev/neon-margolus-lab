/**
 * The browser check of ADR-005 D1: the same notes give the same pcmSha256 in Chromium, in Firefox and
 * in Node, for both excitations (Mike, team chat 62-64 of 2026-12-11: Playwright with Chromium and
 * Firefox in CI; Safari is not covered and not claimed).
 *
 *   npm run build && node scripts/browser-sound-hash.ts [--browsers chromium,firefox] [--no-webgl]
 *
 * Serves dist/ on a local port, calls renderNotes through window.NEON_AGENT in each browser (the
 * render runs in the page's Web Worker, as for a visitor) and compares every hash with the render of
 * src/core/sound in this Node. Every browser goes through the page: a browser without WebGL (headless
 * Firefox on a Linux CI runner, or --no-webgl) starts the lab with a lattice view that draws nothing,
 * and the line says which view it had. With --no-webgl the check also requires that view, one agent
 * step, and no page error: a page that stops starting without WebGL fails here rather than being
 * routed around (Zcode, team chat 203 item 1). Exits 1 on any difference or error. Needs the browsers
 * of the installed playwright package: `npx playwright install chromium firefox`.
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
      // --no-webgl turns WebGL off, so the page must start with the lattice view that draws nothing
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
        if (!appStarted) {
          failures += 1;
          console.log(`FAIL  ${name}: the page did not start: ${errors.join(' | ') || 'no window.NEON_AGENT after 30 s'}`);
          continue;
        }
        const drawsLattice = (await page.$('.no-webgl')) === null;
        // what the browser can do, asked apart from the lab's own code: a drawing view lost in a browser
        // that has WebGL must fail here, not pass as consistent (Zcode, team chat 210 item 1)
        const canWebGl = await page.evaluate(() => {
          const canvas = document.createElement('canvas');
          const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
          (gl?.getExtension('WEBGL_lose_context') as { loseContext(): void } | null | undefined)?.loseContext();
          return gl !== null;
        });
        const via = drawsLattice ? 'page, WebGL lattice view' : 'page, no lattice view (no WebGL in this browser)';
        type Reply = { ok: boolean; code?: string; error?: string; data?: { pcmSha256?: string; step?: number } };
        const execute = (cmd: unknown) =>
          page.evaluate(
            (c) => (window as unknown as { NEON_AGENT: { execute: (cmd: unknown) => Promise<unknown> } }).NEON_AGENT.execute(c),
            cmd,
          ) as Promise<Reply>;
        const state = (await execute({ op: 'getState' })) as Reply & { data?: { hasLatticeView?: boolean } };
        if (state.data?.hasLatticeView !== canWebGl || drawsLattice !== canWebGl) {
          failures += 1;
          console.log(
            `FAIL  ${name}: the browser ${canWebGl ? 'has' : 'has no'} WebGL, but getState.hasLatticeView is ${String(state.data?.hasLatticeView)} and the page ${drawsLattice ? 'draws' : 'does not draw'} the lattice`,
          );
        }
        if (noWebGlFlag) {
          const stepped = await execute({ op: 'step', count: 3 });
          if (canWebGl || drawsLattice || !stepped.ok) {
            failures += 1;
            console.log(
              `FAIL  ${name}: with WebGL off ${canWebGl ? 'the browser still created a WebGL context (the flag did not take)' : drawsLattice ? 'the page still drew the lattice' : `the page refused a step: ${stepped.code}: ${stepped.error}`}`,
            );
          } else {
            console.log(`OK    ${name}: with WebGL off the lab started without a lattice view and took an agent step`);
          }
        }
        const version = browser.version();
        for (const [k, c] of CASES.entries()) {
          const started = Date.now();
          const res = await execute({ op: 'renderNotes', ...c.input });
          const secs = ((Date.now() - started) / 1000).toFixed(1);
          const got = res.ok ? res.data!.pcmSha256! : `${res.code}: ${res.error}`;
          const same = got === expected[k];
          if (!same) failures += 1;
          console.log(`${same ? 'SAME' : 'DIFF'}  ${name} ${version}  ${c.name}  ${got.slice(0, 16)}  (Node ${expected[k].slice(0, 16)}, ${secs} s, via ${via})`);
        }
        if (errors.length > 0) {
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
