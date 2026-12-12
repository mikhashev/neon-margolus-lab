/**
 * Playing two sounds at one RMS level, for comparing them by ear (Golova via Mike, team chat 215;
 * Mike, team chat 217 of 2026-12-12: the gas phrase came out 5.2 dB louder than the noise one).
 * Listening only: the player's volume changes, the PCM, its pcmSha256 and the WAV do not.
 */

/** The common level: −30 dB re full scale, RMS. Quieter sounds are played as they are. */
export const LISTENING_RMS_DB = -30;

/** RMS of 16-bit little-endian PCM in dB re full scale (32768); −Infinity for silence. */
export function pcmRmsDb(pcm: Uint8Array): number {
  const n = pcm.length >> 1;
  if (n === 0) return -Infinity;
  const view = new DataView(pcm.buffer, pcm.byteOffset, n * 2);
  let sum = 0;
  for (let i = 0; i < n; i += 1) {
    const v = view.getInt16(2 * i, true);
    sum += v * v;
  }
  const rms = Math.sqrt(sum / n) / 32768;
  return rms > 0 ? 20 * Math.log10(rms) : -Infinity;
}

/** The player volume (0..1) that brings a sound at `rmsDb` to `targetDb`; never louder than as rendered. */
export function listeningVolume(rmsDb: number, targetDb: number = LISTENING_RMS_DB): number {
  if (!Number.isFinite(rmsDb) || rmsDb <= targetDb) return 1;
  return 10 ** ((targetDb - rmsDb) / 20);
}
