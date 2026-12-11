/**
 * A small reader for Standard MIDI Files (format 0 and 1): the notes with their start and end in
 * seconds, after the tempo map, and the track names. It reads note-on, note-off, running status,
 * tempo, time-signature and track-name events and skips everything else. Moved here from
 * scripts/midi.ts so the browser can turn a MIDI file into notes for the clavichord (ADR-005, the
 * second release); seconds come from ticks by +, *, / only, so every engine gets the same numbers.
 */

export interface MidiNote {
  track: number;
  channel: number;
  /** MIDI note number, 60 = middle C */
  pitch: number;
  velocity: number;
  start: number;
  end: number;
  /** ticks, kept by parseMidi for timing rules; voices use start and end only */
  startTick?: number;
  endTick?: number;
}

export interface TimeSignature {
  tick: number;
  numerator: number;
  /** the denominator itself, e.g. 4 for 3/4 */
  denominator: number;
}

export interface MidiFile {
  format: number;
  division: number;
  trackNames: string[];
  notes: MidiNote[];
  /** time-signature events in tick order; empty when the file has none (4/4 is then assumed) */
  timeSignatures: TimeSignature[];
  /** seconds from ticks through the file's tempo map */
  seconds: (tick: number) => number;
  /** note-ons with no matching note-off, left out of `notes` */
  unpairedNotes: number;
}

/** The longest track name kept; the rest of a longer name is skipped. */
const MAX_TRACK_NAME = 256;

interface RawEvent {
  tick: number;
  track: number;
  kind: 'on' | 'off' | 'tempo';
  channel: number;
  pitch: number;
  velocity: number;
  /** microseconds per quarter note, for tempo events */
  tempo: number;
}

export function parseMidi(bytes: Uint8Array): MidiFile {
  // A visitor's file can be anything: every read is bounded, and what does not fit is refused
  // (Anti and Zcode, team chat 149-150 of 2026-12-11).
  const broken = (why: string) => new Error(`Not a readable Standard MIDI File: ${why}.`);
  let p = 0;
  let limit = bytes.length;
  const need = (n: number) => {
    if (p + n > limit) throw broken('it ends inside an event');
  };
  const u32 = () => {
    need(4);
    const v = ((bytes[p] << 24) | (bytes[p + 1] << 16) | (bytes[p + 2] << 8) | bytes[p + 3]) >>> 0;
    p += 4;
    return v;
  };
  const u16 = () => {
    need(2);
    const v = (bytes[p] << 8) | bytes[p + 1];
    p += 2;
    return v;
  };
  const tag = () => {
    need(4);
    const t = String.fromCharCode(bytes[p], bytes[p + 1], bytes[p + 2], bytes[p + 3]);
    p += 4;
    return t;
  };
  const byte = () => {
    need(1);
    const b = bytes[p];
    p += 1;
    return b;
  };
  const vlq = () => {
    let v = 0;
    for (let k = 0; k < 4; k += 1) {
      const b = byte();
      v = (v << 7) | (b & 0x7f);
      if (!(b & 0x80)) return v;
    }
    throw broken('a variable-length quantity runs over four bytes');
  };

  if (bytes.length < 4 || tag() !== 'MThd') throw broken('no MThd header');
  if (bytes.length < 14) throw broken('it is shorter than a header');
  const headerLength = u32();
  const format = u16();
  const tracks = u16();
  const division = u16();
  if (division & 0x8000) throw new Error('SMPTE time division is not supported.');
  if (division === 0) throw broken('the time division is 0');
  p = 8 + headerLength;

  const events: RawEvent[] = [];
  const trackNames: string[] = [];
  const timeSignatures: TimeSignature[] = [];
  for (let t = 0; t < tracks && p < bytes.length; t += 1) {
    limit = bytes.length;
    let found = false;
    while (p + 8 <= bytes.length) {
      const name = tag();
      const length = u32();
      if (name === 'MTrk') {
        limit = Math.min(p + length, bytes.length);
        found = true;
        break;
      }
      p += length;
    }
    if (!found) break;
    const end = limit;
    let tick = 0;
    let status = 0;
    trackNames[t] = '';
    while (p < end) {
      tick += vlq();
      need(1);
      let b = bytes[p];
      if (b & 0x80) {
        status = b;
        p += 1;
      } else if (status === 0) throw broken('a data byte comes before any status byte');
      b = status;
      if (b === 0xff) {
        const type = byte();
        const len = vlq();
        need(len);
        if (type === 0x51 && len === 3) {
          events.push({ tick, track: t, kind: 'tempo', channel: 0, pitch: 0, velocity: 0,
            tempo: (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2] });
        } else if (type === 0x58 && len >= 2) {
          timeSignatures.push({ tick, numerator: bytes[p], denominator: 1 << bytes[p + 1] });
        } else if (type === 0x03) {
          let text = '';
          for (let k = 0; k < Math.min(len, MAX_TRACK_NAME); k += 1) text += String.fromCharCode(bytes[p + k]);
          trackNames[t] = text;
        }
        p += len;
        status = 0; // meta events cancel running status
      } else if (b === 0xf0 || b === 0xf7) {
        const len = vlq();
        need(len);
        p += len;
        status = 0;
      } else {
        const kind = b & 0xf0;
        const channel = b & 0x0f;
        const two = kind !== 0xc0 && kind !== 0xd0;
        const d1 = byte();
        const d2 = two ? byte() : 0;
        if (kind === 0x90 && d2 > 0) events.push({ tick, track: t, kind: 'on', channel, pitch: d1, velocity: d2, tempo: 0 });
        else if (kind === 0x80 || (kind === 0x90 && d2 === 0)) events.push({ tick, track: t, kind: 'off', channel, pitch: d1, velocity: 0, tempo: 0 });
      }
    }
    p = end;
  }
  limit = bytes.length;

  // Seconds from ticks through the tempo map (120 bpm until the first tempo event). The seconds at
  // each tempo change are summed once, in the same order as before, and found by bisection.
  const tempos = events.filter((e) => e.kind === 'tempo').sort((a, b) => a.tick - b.tick);
  const startSecs: number[] = [];
  const startTicks: number[] = [];
  const startTempo: number[] = [];
  {
    let s = 0;
    let lastTick = 0;
    let usPerQuarter = 500_000;
    startSecs.push(0);
    startTicks.push(0);
    startTempo.push(usPerQuarter);
    for (const e of tempos) {
      s += ((e.tick - lastTick) * usPerQuarter) / division / 1e6;
      lastTick = e.tick;
      usPerQuarter = e.tempo;
      startSecs.push(s);
      startTicks.push(lastTick);
      startTempo.push(usPerQuarter);
    }
  }
  const seconds = (tick: number): number => {
    // the last tempo change strictly before `tick` (one at `tick` itself starts after it)
    let lo = 0;
    let hi = tempos.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (tempos[mid - 1].tick < tick) lo = mid;
      else hi = mid - 1;
    }
    return startSecs[lo] + ((tick - startTicks[lo]) * startTempo[lo]) / division / 1e6;
  };

  // Offs before ons in one tick, and otherwise the file's order: a consistent comparator, so the
  // stable sort of every engine gives the same notes (Zcode, team chat 150).
  const ordered = events
    .filter((e) => e.kind !== 'tempo')
    .sort((a, b) => a.tick - b.tick || (a.kind === b.kind ? 0 : a.kind === 'off' ? -1 : 1));
  const open = new Map<string, RawEvent[]>();
  const notes: MidiNote[] = [];
  for (const e of ordered) {
    const key = `${e.track}:${e.channel}:${e.pitch}`;
    if (e.kind === 'on') {
      const list = open.get(key) ?? [];
      list.push(e);
      open.set(key, list);
    } else {
      const on = open.get(key)?.shift();
      if (on) {
        notes.push({ track: on.track, channel: on.channel, pitch: on.pitch, velocity: on.velocity,
          start: seconds(on.tick), end: seconds(e.tick), startTick: on.tick, endTick: e.tick });
      }
    }
  }
  let unpairedNotes = 0;
  for (const list of open.values()) unpairedNotes += list.length;
  notes.sort((a, b) => a.start - b.start || a.pitch - b.pitch);
  timeSignatures.sort((a, b) => a.tick - b.tick);
  return { format, division, trackNames, notes, timeSignatures, seconds, unpairedNotes };
}
