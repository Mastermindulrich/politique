"use client";
// Voice notes for direct messages: record from the microphone with MediaRecorder,
// sample the loudness for a waveform, and hand back an audio Blob.
// In the apps the phone records instead (lib/native-media.ts nativeVoice: AVAudioRecorder /
// MediaRecorder, AAC), as WhatsApp does: it keeps recording with the screen locked and never
// fights a call or a ringtone for the audio. Same hook, same note.
import { useCallback, useEffect, useRef, useState } from "react";
import { nativeVoice, type NativeNote } from "./native-media";
import { bars } from "./voice-peaks";

export const VOICE_MAX_SECONDS = 5 * 60;

/** First format this browser can record that every other browser can also play. */
function pickMime() {
  if (typeof MediaRecorder === "undefined") return null;
  for (const m of ["audio/mp4;codecs=mp4a.40.2", "audio/mp4", "audio/aac", "audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return "";
}

export function voiceSupported() {
  return typeof window !== "undefined" && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder !== "undefined";
}

/** Safari's Audio Session API (iOS 16.4+); other browsers do not have it. */
function setAudioSession(type: "auto" | "play-and-record") {
  const nav = typeof navigator === "undefined" ? null : (navigator as unknown as { audioSession?: { type: string } });
  if (!nav?.audioSession) return;
  try {
    nav.audioSession.type = type;
  } catch {
    // read-only on some versions
  }
}

export type VoiceNote = { blob: Blob; mime: string; duration: number; peaks: number[] };

/** How many bars the live waveform shows while recording (newest on the right). */
export const LIVE_BARS = 64;

function newContext(): AudioContext | null {
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    return new AC();
  } catch {
    return null; // the waveform is a nicety
  }
}

/** `onLimit` gets the note when recording stops by itself at the time limit. */
export function useVoiceRecorder(onLimit?: (note: VoiceNote) => void) {
  const [state, setState] = useState<"idle" | "starting" | "recording" | "paused">("idle");
  const [seconds, setSeconds] = useState(0);
  /** Recent loudness, 0-1, one value per 80 ms: drawn as the scrolling live waveform. */
  const [live, setLive] = useState<number[]>([]);
  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const chunks = useRef<Blob[]>([]);
  const samples = useRef<number[]>([]);
  /** Recorded time before the current run (pauses excluded), and when the current run began. */
  const banked = useRef(0);
  const runStart = useRef(0);
  const paused = useRef(false);
  const timer = useRef<number | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const finish = useRef<((v: VoiceNote | null) => void) | null>(null);
  const finalizeRef = useRef<(() => void) | null>(null);
  const limitCb = useRef(onLimit);
  limitCb.current = onLimit;
  /** Set while the phone records (app): removes the level listeners. */
  const nativeOn = useRef<null | (() => void)>(null);

  /** Known before the first tap: this page records by itself (website, or an app without the plugin). */
  const pageRecords = useRef(false);
  useEffect(() => {
    void nativeVoice.available().then((yes) => { pageRecords.current = !yes; });
  }, []);

  const elapsed = useCallback(() => banked.current + (paused.current || !runStart.current ? 0 : (Date.now() - runStart.current) / 1000), []);

  const cleanup = useCallback(() => {
    nativeOn.current?.();
    nativeOn.current = null;
    if (timer.current) window.clearInterval(timer.current);
    timer.current = null;
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    void ctx.current?.close().catch(() => {});
    ctx.current = null;
    rec.current = null;
    finalizeRef.current = null;
    setAudioSession("auto");
    banked.current = 0;
    runStart.current = 0;
    paused.current = false;
    setState("idle");
    setSeconds(0);
    setLive([]);
  }, []);

  useEffect(
    () => () => {
      // Leaving the chat mid-recording: the phone stops too.
      if (nativeOn.current) void nativeVoice.cancel();
      cleanup();
    },
    [cleanup],
  );

  /** The phone's recording as a note (the app hands the file over in slices). */
  const fromNative = useCallback(async (n: NativeNote | null): Promise<VoiceNote | null> => {
    if (!n) return null;
    const blob = await nativeVoice.blob(n);
    return blob && blob.size ? { blob, mime: n.mime, duration: n.duration, peaks: n.peaks } : null;
  }, []);

  /** Ask for the microphone and start. Throws "denied" or "unsupported". */
  const start = useCallback(async () => {
    // The level meter must be born inside the tap: created after the microphone question, iPhone can
    // leave it asleep, and the bars stay flat while the voice is recorded.
    if (pageRecords.current && voiceSupported()) {
      setAudioSession("play-and-record");
      void ctx.current?.close().catch(() => {});
      ctx.current = newContext();
    }
    if (await nativeVoice.available()) {
      setState("starting");
      try {
        nativeOn.current = await nativeVoice.start(
          (loud, sec) => {
            setSeconds(sec);
            setLive((l) => (l.length >= LIVE_BARS ? [...l.slice(l.length - LIVE_BARS + 1), loud] : [...l, loud]));
          },
          (n) => {
            cleanup();
            void fromNative(n).then((note) => { if (note) limitCb.current?.(note); });
          },
          (sec) => {
            paused.current = true;
            setSeconds(sec);
            setState("paused");
          },
        );
      } catch (e) {
        setState("idle");
        throw e;
      }
      paused.current = false;
      setState("recording");
      return;
    }
    if (!voiceSupported()) throw new Error("unsupported");
    setState("starting");
    // iPhone: a ringtone or chime may have left Safari's audio in "playback" mode, where the
    // microphone is refused or records silence. Ask for recording mode first.
    setAudioSession("play-and-record");
    let s: MediaStream;
    try {
      s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      cleanup();
      const name = (e as { name?: string })?.name;
      throw new Error(name === "NotAllowedError" || name === "SecurityError" ? "denied" : name === "NotFoundError" ? "unsupported" : "denied");
    }
    stream.current = s;
    const mime = pickMime();
    let r: MediaRecorder;
    try {
      r = mime ? new MediaRecorder(s, { mimeType: mime, audioBitsPerSecond: 48000 }) : new MediaRecorder(s);
    } catch {
      // Some versions list a format but refuse it here: let the browser choose.
      try {
        r = new MediaRecorder(s);
      } catch {
        cleanup();
        throw new Error("unsupported");
      }
    }
    chunks.current = [];
    samples.current = [];
    let done = false;
    /** Build the note once, from onstop or from the safety timer in stop(). */
    const finalize = () => {
      if (done) return;
      done = true;
      const type = (r.mimeType || mime || "audio/mp4").split(";")[0] || "audio/mp4";
      const duration = elapsed();
      const blob = new Blob(chunks.current, { type });
      const resolve = finish.current;
      finish.current = null;
      const peaks = bars(samples.current);
      cleanup();
      const note = blob.size ? { blob, mime: type, duration, peaks } : null;
      if (resolve) resolve(note);
      else if (note) limitCb.current?.(note);
    };
    finalizeRef.current = finalize;
    r.ondataavailable = (e) => {
      if (e.data && e.data.size) chunks.current.push(e.data);
    };
    r.onstop = () => finalize();
    // Loudness, ~12 times a second: the live waveform and the one stored with the note.
    try {
      const ac = ctx.current ?? newContext();
      if (!ac) throw new Error("no meter");
      ctx.current = ac;
      // Asleep at birth, or interrupted by a call or a ringtone: wake it, and keep trying below.
      const wake = () => { if (ac.state !== "running" && ac.state !== "closed") void ac.resume().catch(() => {}); };
      wake();
      let ticks = 0;
      const an = ac.createAnalyser();
      an.fftSize = 1024;
      ac.createMediaStreamSource(s).connect(an);
      const buf = new Uint8Array(an.fftSize);
      const tick = () => {
        if (ctx.current !== ac) return;
        if (ac.state !== "running" && ++ticks % 6 === 0) wake();
        if (!paused.current) {
          an.getByteTimeDomainData(buf);
          // Peak of the window, so syllables show as sharp highs and silences as lows.
          let sum = 0, peak = 0;
          for (const v of buf) {
            const x = Math.abs(v - 128) / 128;
            sum += x * x;
            if (x > peak) peak = x;
          }
          const rms = Math.sqrt(sum / buf.length);
          const loud = Math.min(1, Math.pow(rms * 0.6 + peak * 0.4, 0.6) * 1.6);
          // A sleeping meter reads zero: that is not a silence.
          if (ac.state === "running") samples.current.push(rms);
          setLive((l) => (l.length >= LIVE_BARS ? [...l.slice(l.length - LIVE_BARS + 1), loud] : [...l, loud]));
        }
        window.setTimeout(tick, 80);
      };
      tick();
    } catch {
      /* the waveform is a nicety */
    }
    r.start(1000);
    rec.current = r;
    banked.current = 0;
    runStart.current = Date.now();
    paused.current = false;
    setState("recording");
    timer.current = window.setInterval(() => {
      const sec = elapsed();
      setSeconds(sec);
      if (sec >= VOICE_MAX_SECONDS && rec.current && rec.current.state !== "inactive") rec.current.stop();
    }, 200);
  }, [cleanup, elapsed, fromNative]);

  const pause = useCallback(() => {
    if (nativeOn.current) {
      void nativeVoice.pause().then((r) => { if (r) setSeconds(r.seconds); });
      paused.current = true;
      setState("paused");
      return;
    }
    const r = rec.current;
    if (!r || r.state !== "recording") return;
    r.pause();
    banked.current = elapsed();
    paused.current = true;
    setSeconds(banked.current);
    setState("paused");
  }, [elapsed]);

  const resume = useCallback(() => {
    if (nativeOn.current) {
      paused.current = false;
      setState("recording");
      void nativeVoice.resume().then((on) => {
        if (on || !nativeOn.current) return;
        paused.current = true;
        setState("paused");
      });
      return;
    }
    const r = rec.current;
    if (!r || r.state !== "paused") return;
    r.resume();
    runStart.current = Date.now();
    paused.current = false;
    setState("recording");
  }, []);

  /** Stop and get the note (null when nothing was recorded). */
  const stop = useCallback(
    () =>
      new Promise<VoiceNote | null>((resolve) => {
        if (nativeOn.current) {
          void nativeVoice
            .stop()
            .then(fromNative)
            .catch(() => null)
            .then((note) => {
              cleanup();
              resolve(note);
            });
          return;
        }
        const r = rec.current;
        if (!r || r.state === "inactive") {
          cleanup();
          return resolve(null);
        }
        finish.current = resolve;
        // Freeze the length now: the stop event can come a moment later.
        banked.current = elapsed();
        paused.current = true;
        const finalize = finalizeRef.current;
        try {
          // Flush the last second of sound before stopping (Safari sometimes drops it otherwise).
          if (r.state === "recording") r.requestData();
          r.stop();
        } catch {
          finalize?.();
          return;
        }
        // Safari has been seen not to fire "stop": never leave the send button hanging.
        window.setTimeout(() => finalize?.(), 2500);
      }),
    [cleanup, elapsed, fromNative],
  );

  const cancel = useCallback(() => {
    finish.current = null;
    if (nativeOn.current) {
      void nativeVoice.cancel();
      cleanup();
      return;
    }
    const r = rec.current;
    if (r && r.state !== "inactive") {
      r.onstop = () => cleanup();
      r.stop();
    } else cleanup();
  }, [cleanup]);

  /** Throw away what was recorded and start again from 0:00. */
  const restart = useCallback(async () => {
    finish.current = null;
    if (nativeOn.current) {
      await nativeVoice.cancel();
      cleanup();
      await start();
      return;
    }
    const r = rec.current;
    if (r && r.state !== "inactive") {
      await new Promise<void>((ok) => {
        r.onstop = () => { cleanup(); ok(); };
        r.stop();
      });
    } else cleanup();
    await start();
  }, [cleanup, start]);

  return { state, seconds, live, start, stop, cancel, pause, resume, restart };
}
