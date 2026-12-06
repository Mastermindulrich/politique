"use client";

import { useEffect, useRef, useState } from "react";
import type { LiveComment, LivePerson } from "@/lib/live-actions";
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

/** Reactions floating up the right side of the picture. Call `push(emoji)` to send one up. */
export function useFloaters() {
  const [items, setItems] = useState<{ id: number; e: string; drift: number }[]>([]);
  const next = useRef(0);
  const last = useRef(0);
  const push = (e: string) => {
    // A crowd tapping at once must not fill the screen or the phone's memory.
    const now = Date.now();
    if (now - last.current < 90) return;
    last.current = now;
    const id = ++next.current;
    setItems((x) => [...x.slice(-18), { id, e, drift: Math.round((Math.random() - 0.5) * 70) }]);
    window.setTimeout(() => setItems((x) => x.filter((y) => y.id !== id)), 2500);
  };
  const layer = (
    <div aria-hidden="true" className="pointer-events-none absolute bottom-24 right-3 z-10 h-[280px] w-16">
      {items.map((f) => (
        <span key={f.id} className="live-float absolute bottom-0 left-1/2 -ml-4 text-[30px]" style={{ ["--drift" as string]: `${f.drift}px` }}>
          {f.e}
        </span>
      ))}
    </div>
  );
  return { push, layer };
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
  silent = false,
  label,
  badge,
  lang,
  onBlocked,
  children,
}: {
  stream: MediaStream | null;
  person: LivePerson;
  /** This phone's own camera: never played back to its owner with sound. */
  local?: boolean;
  mirrored?: boolean;
  /** Sound off for now (the browser refused to start with sound until the viewer taps). */
  silent?: boolean;
  /** Name shown at the bottom of the tile (when several people are on screen). */
  label?: string | null;
  badge?: React.ReactNode;
  lang: "fr" | "en";
  onBlocked?: () => void;
  children?: React.ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<"cover" | "contain">("cover");
  const [showing, setShowing] = useState(false);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    if (el.srcObject !== stream) el.srcObject = stream;
    if (!stream) return setShowing(false);
    el.muted = local || silent;
    el.play().catch((e: unknown) => {
      // The browser wants a tap before playing sound: play silently and ask for that tap.
      if ((e as { name?: string })?.name !== "NotAllowedError" || local) return;
      el.muted = true;
      void el.play().catch(() => undefined);
      onBlocked?.();
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stream, local, silent]);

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
        muted={local || silent}
        onLoadedMetadata={measure}
        onResize={measure}
        className={`absolute inset-0 h-full w-full ${fit === "cover" ? "object-cover object-[50%_35%]" : "object-contain"} ${mirrored ? "-scale-x-100" : ""} ${showing ? "" : "opacity-0"}`}
      />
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
