/**
 * The bars of a voice note, measured on the recorded sound itself.
 *
 * The levels heard while recording come from a second listener beside the recorder, and a phone can
 * leave that listener asleep while the recorder works: a note with a voice in it was sent with a
 * flat bar (iPhone, 2026-12-26). The file cannot disagree with what the other person hears, so the
 * bars are read from it, the same way for the website, the iPhone and the Android app; the live
 * levels are only the fallback.
 */

export const PEAKS = 48;
/** Speech needs no more, and five minutes then take ~10 MB instead of 50. */
const RATE = 8000;

/** Squeeze any number of loudness samples into `n` bars scaled 8-100. */
export function bars(samples: ArrayLike<number>, n = PEAKS): number[] {
  if (!samples.length) return Array(n).fill(8);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = Math.floor((i * samples.length) / n), b = Math.max(a + 1, Math.floor(((i + 1) * samples.length) / n));
    let top = 0;
    for (let j = a; j < b; j++) if (samples[j] > top) top = samples[j];
    out.push(top);
  }
  const top = Math.max(...out, 0.01);
  return out.map((v) => Math.max(8, Math.min(100, Math.round((v / top) * 100))));
}

/** Every bar the same: nothing was measured (a real voice never draws that). */
export function isFlat(peaks?: number[] | null) {
  return !peaks?.length || peaks.every((p) => p === peaks[0]);
}

/** Loudness (RMS) of each 40 ms of sound. */
export function loudness(pcm: Float32Array, rate: number): number[] {
  const size = Math.max(1, Math.round(rate * 0.04));
  const out: number[] = [];
  for (let i = 0; i < pcm.length; i += size) {
    const end = Math.min(pcm.length, i + size);
    let sum = 0;
    for (let j = i; j < end; j++) sum += pcm[j] * pcm[j];
    out.push(Math.sqrt(sum / (end - i)));
  }
  return out;
}

/** The bars of a recorded file; null when this browser cannot read it, or not within `wait` ms. */
export async function measurePeaks(file: Blob, wait = 4000): Promise<number[] | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const read = async () => {
    const W = window as unknown as { OfflineAudioContext?: typeof OfflineAudioContext; webkitOfflineAudioContext?: typeof OfflineAudioContext };
    const Offline = W.OfflineAudioContext ?? W.webkitOfflineAudioContext;
    if (!Offline) return null;
    // Offline: it decodes without a tap and never touches the phone's sound.
    const sound = await new Offline(1, 1, RATE).decodeAudioData(await file.arrayBuffer());
    const peaks = bars(loudness(sound.getChannelData(0), sound.sampleRate));
    return isFlat(peaks) ? null : peaks;
  };
  try {
    return await Promise.race([read(), new Promise<null>((ok) => { timer = setTimeout(() => ok(null), wait); })]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Notes already sent with a flat bar: measured once per visit, when they are shown. */
const repaired = new Map<string, Promise<number[] | null>>();
export function repairPeaks(path: string, url: string) {
  let p = repaired.get(path);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => measurePeaks(b))
      .catch(() => {
        repaired.delete(path); // no network: tried again next time
        return null;
      });
    repaired.set(path, p);
  }
  return p;
}
