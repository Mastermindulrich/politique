"use client";

import { useEffect, useRef } from "react";

/**
 * Plays a call's MediaStream in a <video> or <audio> and keeps it playing, whatever iPhone does to it.
 *
 * WebKit (Safari and the iPhone app) has a few habits that leave a call picture black or wrongly
 * framed while the call itself goes on:
 * - a video whose box changes size a lot (the call minimized, or swapped into the small corner tile)
 *   can keep a stale picture layer: black, or a small rectangle inside its frame;
 * - a video whose stream changes picture size (camera switched, effects on or off) can keep the old
 *   framing;
 * - a player can be paused by the system (another app, the lock screen, a phone call) and not resume;
 * - a remote track that went quiet (their camera off and on again) can stay black when frames return.
 * Each of those is answered here by playing again, or by attaching the stream afresh, which rebuilds
 * the picture layer. Nothing restarts on the network side: only this element is refreshed.
 */
export function useMediaEl<T extends HTMLMediaElement>(stream: MediaStream | null, tick: unknown) {
  const ref = useRef<T>(null);
  const streamRef = useRef(stream);
  streamRef.current = stream;

  // Attach the stream (again when its tracks change).
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (stream) void el.play().catch(() => {});
  }, [stream, tick]);

  // Keep it alive.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let lastRefresh = 0;
    let timer = 0;
    const play = () => {
      if (streamRef.current && el.paused) void el.play().catch(() => {});
    };
    /** Attach the same stream again: WebKit rebuilds the picture layer from scratch. */
    const refresh = () => {
      const s = streamRef.current;
      if (!s || !el.isConnected) return;
      const now = Date.now();
      if (now - lastRefresh < 600) {
        window.clearTimeout(timer);
        timer = window.setTimeout(refresh, 650 - (now - lastRefresh));
        return;
      }
      lastRefresh = now;
      el.srcObject = null;
      el.srcObject = s;
      void el.play().catch(() => {});
    };
    const later = (ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, ms);
    };

    // Picture size of the stream changed (camera switched, effects): refresh once it has settled.
    let dims = "";
    const onResize = () => {
      if (!(el instanceof HTMLVideoElement)) return;
      const d = `${el.videoWidth}x${el.videoHeight}`;
      if (dims && d !== dims) later(120);
      dims = d;
    };
    // Paused by the system while the call goes on.
    const onPause = () => window.setTimeout(play, 250);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      play();
      if (el instanceof HTMLVideoElement) later(300);
    };
    el.addEventListener("resize", onResize);
    el.addEventListener("pause", onPause);
    el.addEventListener("stalled", play);
    el.addEventListener("suspend", play);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onVisible);

    // The box changed size a lot (minimize, expand, swap): refresh the picture layer.
    let ro: ResizeObserver | null = null;
    if (el instanceof HTMLVideoElement && typeof ResizeObserver !== "undefined") {
      let area = 0;
      ro = new ResizeObserver(([e]) => {
        const r = e.contentRect;
        const a = r.width * r.height;
        if (area && a && (a / area > 1.6 || area / a > 1.6)) later(80);
        if (a) area = a;
      });
      ro.observe(el);
    }
    return () => {
      window.clearTimeout(timer);
      el.removeEventListener("resize", onResize);
      el.removeEventListener("pause", onPause);
      el.removeEventListener("stalled", play);
      el.removeEventListener("suspend", play);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onVisible);
      ro?.disconnect();
    };
  }, []);

  // A track that comes back (their camera on again, network back): make sure frames are shown.
  useEffect(() => {
    const el = ref.current;
    if (!el || !stream) return;
    const tracks = stream.getTracks();
    const onUnmute = () => {
      if (el.paused) void el.play().catch(() => {});
      if (el instanceof HTMLVideoElement && el.srcObject === stream) {
        el.srcObject = null;
        el.srcObject = stream;
        void el.play().catch(() => {});
      }
    };
    tracks.forEach((t) => t.addEventListener("unmute", onUnmute));
    return () => tracks.forEach((t) => t.removeEventListener("unmute", onUnmute));
  }, [stream, tick]);

  return ref;
}
