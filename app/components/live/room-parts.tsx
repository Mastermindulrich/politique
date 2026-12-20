"use client";

import { useEffect, useRef, useState } from "react";
import type { LiveComment, LivePerson } from "@/lib/live-server";
import { isWebKit, PAINT_SOURCE_STYLE, usePaintedVideo } from "../call/fit-video";
import { Avatar } from "../ui/avatar";
import { NameBadge } from "../ui/badge";
import { Spinner } from "../ui/spinner";

export const REACTIONS = ["❤️", "👏", "🔥", "🇨🇮", "😂", "😮"] as const;

/** Adds a comment to the list once (the writer gets it back from the server and from the room). */
export function addComments(list: LiveComment[], more: LiveComment[]): LiveComment[] {
  const fresh = more.filter((x) => x && typeof x.id === "number" && typeof x.text === "string" && x.user?.display_name && !list.some((y) => y.id === x.id));
  return fresh.length ? [...list, ...fresh].sort((a, b) => a.id - b.id).slice(-80) : list;
}

/**
 * The comments. `overlay`: over the bottom of the picture on a phone, the oldest fading out at
 * the top. `panel`: a column of its own beside the picture on a computer. Newest at the bottom;
 * the list follows new comments unless the reader has scrolled up to read older ones.
 */
export function CommentStream({ comments, variant, lang, empty, onPick }: { comments: LiveComment[]; variant: "overlay" | "panel"; lang: "fr" | "en"; empty?: string; onPick?: (c: LiveComment) => void }) {
  const box = useRef<HTMLUListElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = box.current;
    // Set the list's own scroll position: scrollIntoView moves the whole page on iPhone.
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [comments.length]);
  const overlay = variant === "overlay";
  return (
    <ul
      ref={box}
      aria-live="polite"
      data-no-swipe
      onScroll={(e) => {
        const el = e.currentTarget;
        pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }}
      className={
        overlay
          ? "pointer-events-auto max-h-[30dvh] space-y-2 overflow-y-auto overscroll-contain pr-14 [mask-image:linear-gradient(to_bottom,transparent,black_30%)] [scrollbar-width:none]"
          : "min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-3"
      }
    >
      {comments.length === 0 && !overlay && empty && <li className="pt-6 text-center text-[14px] text-white/55">{empty}</li>}
      {comments.map((c) => {
        const body = (
          <>
            <Avatar src={c.user.avatar_url} name={c.user.display_name} size={overlay ? 28 : 30} className="mt-0.5" />
            <span className="min-w-0 text-left">
              <span className={`mr-1.5 inline-flex items-center gap-1 align-middle font-bold ${overlay ? "text-white/85" : "text-white/70"}`}>
                {c.user.display_name}
                <NameBadge p={c.user} size={14} lang={lang} />
              </span>
              <span className="break-words [overflow-wrap:anywhere]">{c.text}</span>
            </span>
          </>
        );
        const cls = `flex w-full items-start gap-2 text-[14px] leading-snug text-white ${overlay ? "[text-shadow:0_1px_2px_rgba(0,0,0,0.7)]" : ""}`;
        return (
          <li key={c.id} className="live-comment">
            {onPick ? (
              <button type="button" onClick={() => onPick(c)} className={`${cls} rounded-lg active:bg-white/10`}>{body}</button>
            ) : (
              <div className={cls}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Reactions floating up the right side of the picture. Call `push(emoji)` to send one up.
 * When the room goes wild (the same reaction many times in a few seconds), a big "x 24" shows
 * in the middle for a moment, so everyone feels the crowd.
 */
export function useFloaters() {
  const [items, setItems] = useState<{ id: number; e: string; drift: number; rot: number; size: number }[]>([]);
  const [combo, setCombo] = useState<{ e: string; n: number; id: number } | null>(null);
  const next = useRef(0);
  const last = useRef(0);
  const recent = useRef<{ e: string; at: number }[]>([]);
  const comboAt = useRef(0);
  const comboTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(comboTimer.current), []);
  const push = (e: string) => {
    const now = Date.now();
    // Counted even when not drawn: the combo measures the crowd, the drawing protects the phone.
    recent.current = [...recent.current.filter((r) => now - r.at < 3000), { e, at: now }].slice(-120);
    const n = recent.current.filter((r) => r.e === e).length;
    if (n >= 8 && (now - comboAt.current > 4000 || combo?.e === e)) {
      if (now - comboAt.current > 4000) comboAt.current = now;
      setCombo((c) => ({ e, n, id: c?.e === e ? c.id : now }));
      window.clearTimeout(comboTimer.current);
      comboTimer.current = window.setTimeout(() => setCombo(null), 1600);
    }
    // A crowd tapping at once must not fill the screen or the phone's memory.
    if (now - last.current < 90) return;
    last.current = now;
    const id = ++next.current;
    setItems((x) => [...x.slice(-18), { id, e, drift: Math.round((Math.random() - 0.5) * 70), rot: Math.round((Math.random() - 0.5) * 40), size: 0.85 + Math.random() * 0.5 }]);
    window.setTimeout(() => setItems((x) => x.filter((y) => y.id !== id)), 2500);
  };
  const layer = (
    <>
      <div aria-hidden="true" className="pointer-events-none absolute bottom-24 right-3 z-10 h-[280px] w-16">
        {items.map((f) => (
          <span key={f.id} className="live-float absolute bottom-0 left-1/2 -ml-4 text-[30px]" style={{ ["--drift" as string]: `${f.drift}px`, ["--rot" as string]: `${f.rot}deg`, ["--s" as string]: f.size }}>
            {f.e}
          </span>
        ))}
      </div>
      {combo && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-[30%] z-10 flex justify-center">
          <span key={combo.id} className="live-combo flex items-center gap-2 rounded-full bg-black/35 px-5 py-2 backdrop-blur-md">
            <span className="text-[44px] leading-none">{combo.e}</span>
            <span key={combo.n} className="live-combo-n font-display text-[30px] font-extrabold tabular-nums text-white [text-shadow:0_2px_10px_rgba(0,0,0,.5)]">×{combo.n}</span>
          </span>
        </div>
      )}
    </>
  );
  return { push, layer };
}

/**
 * Double tap on the picture: a big heart where the finger was, like the photo and short video apps.
 * Put `onClick` on the picture's element and `layer` inside it; `onHeart` sends the reaction.
 */
export function useDoubleTapHearts(onHeart: () => void) {
  const [hearts, setHearts] = useState<{ id: number; x: number; y: number; rot: number }[]>([]);
  const lastTap = useRef<{ t: number; x: number; y: number } | null>(null);
  const next = useRef(0);
  const onClick = (e: React.MouseEvent<HTMLElement>) => {
    if ((e.target as HTMLElement).closest("button, a, input, [role=dialog]")) return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - box.left;
    const y = e.clientY - box.top;
    const now = Date.now();
    const prev = lastTap.current;
    if (prev && now - prev.t < 320 && Math.hypot(prev.x - x, prev.y - y) < 60) {
      lastTap.current = { t: now, x, y }; // a third quick tap makes another heart
      const id = ++next.current;
      setHearts((h) => [...h.slice(-5), { id, x, y, rot: Math.round((Math.random() - 0.5) * 40) }]);
      window.setTimeout(() => setHearts((h) => h.filter((k) => k.id !== id)), 900);
      onHeart();
    } else lastTap.current = { t: now, x, y };
  };
  const layer = (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {hearts.map((h) => (
        <svg key={h.id} viewBox="0 0 24 24" className="live-tap-heart absolute h-24 w-24 text-[#ff2e63] drop-shadow-[0_6px_20px_rgba(224,36,94,.55)]" style={{ left: h.x - 48, top: h.y - 48, ["--rot" as string]: `${h.rot}deg` }}>
          <path fill="currentColor" d="M12 21.35 10.55 20C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54z" />
        </svg>
      ))}
    </div>
  );
  return { onClick, layer };
}

/** Time since `from`, as 0:42 or 1:05:09, ticking. `until` freezes it (the live has ended). */
export function useClock(from: number | null, until?: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!from || until) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [from, until]);
  if (!from) return "0:00";
  const s = Math.max(0, Math.floor(((until ?? now) - from) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Keeps the phone's screen on while a live is on screen (where the browser allows it). */
export function useWakeLock(on: boolean) {
  useEffect(() => {
    if (!on || !("wakeLock" in navigator)) return;
    type Lock = { release: () => Promise<void> };
    let lock: Lock | null = null;
    let over = false;
    const take = () => {
      (navigator as unknown as { wakeLock: { request: (t: string) => Promise<Lock> } }).wakeLock
        .request("screen")
        .then((l) => {
          if (over) void l.release().catch(() => undefined);
          else lock = l;
        })
        .catch(() => undefined);
    };
    take();
    const again = () => document.visibilityState === "visible" && take();
    document.addEventListener("visibilitychange", again);
    return () => {
      over = true;
      document.removeEventListener("visibilitychange", again);
      void lock?.release().catch(() => undefined);
    };
  }, [on]);
}

/**
 * One long-lived object for the life of a screen (a connection, a channel). React may mount a
 * screen, unmount it and mount it again at once while developing; the object must survive that
 * and only be destroyed when the screen has really gone.
 */
export function useInstance<T>(create: () => T, destroy: (t: T) => void) {
  const ref = useRef<T | null>(null);
  const timer = useRef(0);
  const fns = useRef({ create, destroy });
  fns.current = { create, destroy };
  useEffect(() => {
    window.clearTimeout(timer.current);
    if (!ref.current) ref.current = fns.current.create();
    return () => {
      timer.current = window.setTimeout(() => {
        if (ref.current) fns.current.destroy(ref.current);
        ref.current = null;
      }, 120);
    };
  }, []);
  return ref;
}

/**
 * One face on screen. A picture that is the same way up as its tile fills it; one that is not
 * (a computer's wide camera on a phone's tall screen) is shown whole, with bars, instead of
 * being cut down to a strip.
 */
export function Tile({
  stream,
  person,
  local = false,
  mirrored = false,
  label,
  badge,
  lang,
  onBlocked,
  native = false,
  children,
}: {
  stream: MediaStream | null;
  person: LivePerson;
  /** This phone's own camera: never played back to its owner with sound. */
  local?: boolean;
  mirrored?: boolean;
  /** Name shown at the bottom of the tile (when several people are on screen). */
  label?: string | null;
  badge?: React.ReactNode;
  lang: "fr" | "en";
  onBlocked?: () => void;
  /** This phone's camera sent by the app (lib/native-live.ts): the app draws it under this tile. */
  native?: boolean;
  children?: React.ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<"cover" | "contain">("cover");
  const [showing, setShowing] = useState(false);
  // iPhone: the picture is painted on a canvas (WebKit's own video layer can stretch it, see FitVideo).
  const canvas = useRef<HTMLCanvasElement>(null);
  const [paint, setPaint] = useState(false);
  useEffect(() => setPaint(isWebKit()), []);
  usePaintedVideo(paint, video, wrap, canvas, { fit, mirrored: Boolean(mirrored), posY: fit === "cover" ? 0.35 : 0.5, onFail: () => setPaint(false) });

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (!stream) return setShowing(false);
    if (local) el.muted = true;
    el.play().catch((e: unknown) => {
      // The browser wants a tap before playing sound: this face plays silently and the room asks
      // for that tap ("Activer le son"). The faces already playing keep their sound.
      if ((e as { name?: string })?.name !== "NotAllowedError" || local) return;
      el.muted = true;
      void el.play().catch(() => undefined);
      onBlocked?.();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream, local]);

  // A person's tracks arrive one after the other on the same stream: play again when the picture joins the sound.
  useEffect(() => {
    if (!stream) return;
    const again = () => void video.current?.play().catch(() => undefined);
    stream.addEventListener("addtrack", again);
    return () => stream.removeEventListener("addtrack", again);
  }, [stream]);

  const measure = () => {
    const el = video.current;
    const box = wrap.current;
    if (!el || !box || !el.videoWidth || !box.clientHeight) return;
    setShowing(true);
    // How much of the picture stays visible if it fills the tile. Up to half may be cut (a tall
    // phone picture in a squarer tile); past that it is shown whole, with bars.
    const picture = el.videoWidth / el.videoHeight;
    const tile = box.clientWidth / box.clientHeight;
    setFit(Math.min(picture / tile, tile / picture) >= 0.5 ? "cover" : "contain");
  };
  // The tile changes size when someone joins or leaves the screen, and when the phone is turned.
  useEffect(() => {
    const box = wrap.current;
    if (!box || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(box);
    return () => ro.disconnect();
  }, []);

  if (native) {
    return (
      <div className="relative h-full w-full overflow-hidden">
        <div data-native-video="local" data-fit="cover" aria-hidden="true" className="absolute inset-0" />
        {(label || badge) && (
          <div className="absolute bottom-1.5 left-1.5 flex max-w-[calc(100%-12px)] items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[12px] font-semibold text-white">
            {badge}
            {label && <span className="truncate">{label}</span>}
            {label && <NameBadge p={person} size={12} lang={lang} />}
          </div>
        )}
        {children}
      </div>
    );
  }

  return (
    <div ref={wrap} className="relative h-full w-full overflow-hidden bg-[#0b0f0d]">
      {!showing && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3">
          {person.avatar_url && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={person.avatar_url} alt="" aria-hidden="true" className="absolute inset-0 h-full w-full scale-125 object-cover opacity-35 blur-2xl" />
          )}
          <Avatar src={person.avatar_url} name={person.display_name} size={72} className="relative" />
          {stream === null && <Spinner className="relative h-5 w-5 text-white/80" />}
        </div>
      )}
      <video
        ref={video}
        data-live-remote={local ? undefined : ""}
        autoPlay
        playsInline
        muted={local}
        onLoadedMetadata={measure}
        onResize={measure}
        style={paint ? PAINT_SOURCE_STYLE : undefined}
        className={paint ? "" : `absolute inset-0 h-full w-full ${fit === "cover" ? "object-cover object-[50%_35%]" : "object-contain"} ${mirrored ? "-scale-x-100" : ""} ${showing ? "" : "opacity-0"}`}
      />
      {paint && <canvas ref={canvas} aria-hidden="true" className={`absolute inset-0 block h-full w-full ${showing ? "" : "opacity-0"}`} />}
      {(label || badge) && (
        <div className="absolute bottom-1.5 left-1.5 flex max-w-[calc(100%-12px)] items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[12px] font-semibold text-white">
          {badge}
          {label && <span className="truncate">{label}</span>}
          {label && <NameBadge p={person} size={12} lang={lang} />}
        </div>
      )}
      {children}
    </div>
  );
}
