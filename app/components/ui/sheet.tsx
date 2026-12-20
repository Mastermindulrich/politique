"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { pushBackLayer } from "@/lib/back";
import { haptic } from "@/lib/haptics";

/* ------------------------------------------------------------------ *
 * Shared behaviour
 * ------------------------------------------------------------------ */

/**
 * While something covers the screen, the page underneath holds still.
 *
 * Counted across the whole app, in one place, because overlays overlap: a sheet opens over a
 * sheet, a call screen over both, and each used to remember the page's state for itself and put
 * that back when it closed. Whichever put it back last won, and when that one had opened first it
 * had seen a page already held, so it put back "held" and nothing on the site scrolled again until
 * the page was reloaded. Now the first overlay to open holds the page and the last one to let go
 * releases it, in whatever order they come and go.
 */
let locks = 0;
let kept: { position: string; top: string; left: string; right: string; width: string; overscroll: string; y: number } | null = null;

export function useScrollLock(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const html = document.documentElement;
    const body = document.body;
    locks += 1;
    if (locks === 1) {
      // `overflow: hidden` does not hold the page on iPhone: WKWebView keeps scrolling behind the
      // sheet and loses the place, which left the page blank behind a sheet dragged down. Holding
      // the body at a fixed negative offset keeps the page exactly where it was, and visible.
      kept = {
        position: body.style.position,
        top: body.style.top,
        left: body.style.left,
        right: body.style.right,
        width: body.style.width,
        overscroll: html.style.overscrollBehavior,
        y: window.scrollY,
      };
      body.style.position = "fixed";
      body.style.top = `${-kept.y}px`;
      body.style.left = "0";
      body.style.right = "0";
      body.style.width = "100%";
      html.style.overscrollBehavior = "none";
      html.classList.add("overlay-open");
    }
    return () => {
      locks = Math.max(0, locks - 1);
      if (locks > 0 || !kept) return;
      const was = kept;
      kept = null;
      body.style.position = was.position;
      body.style.top = was.top;
      body.style.left = was.left;
      body.style.right = was.right;
      body.style.width = was.width;
      html.style.overscrollBehavior = was.overscroll;
      html.classList.remove("overlay-open");
      // Back to the same place, with no smooth scrolling animating the jump.
      const behavior = html.style.scrollBehavior;
      html.style.scrollBehavior = "auto";
      window.scrollTo(0, was.y);
      html.style.scrollBehavior = behavior;
    };
  }, [active]);
}

/**
 * An open sheet is a step you can come back from: the phone's back gesture and Android's back
 * button close it instead of leaving the page.
 */
/** Everything open right now, newest last: one back gesture closes one layer, not all of them. */
const stack: symbol[] = [];
/** Names each layer's own history step, so a layer only ever removes the one it added. */
let overlaySeq = 0;
/**
 * A layer that closed by a tap leaves its history step here for a moment. When another layer
 * opens in the same render (the reaction bar's "+" swapping the actions for the emoji picker),
 * it takes that step over instead of pushing a new one: going back and pushing at once made the
 * late "back" land on the new layer and close it straight away.
 */
let handoff: number | null = null;

export function useOverlayHistory(open: boolean, close: () => void) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const me = Symbol("overlay");
    stack.push(me);
    let ours = true;
    const stamp = ++overlaySeq;
    try {
      if (handoff !== null && (history.state as { overlay?: number } | null)?.overlay === handoff) {
        handoff = null;
        history.replaceState({ ...history.state, overlay: stamp }, "");
      } else {
        history.pushState({ ...history.state, overlay: stamp }, "");
      }
    } catch {
      ours = false;
    }
    // Android's back gesture asks what is open (lib/back.ts): this layer closes by a step back.
    const offBack = ours ? pushBackLayer(null) : () => {};
    const onPop = () => {
      // Only the layer on top answers; the ones underneath wait for their own gesture.
      if (stack[stack.length - 1] !== me) return;
      // The history arrived AT our own step: a layer that was above us closed by a tap and took
      // its step out. That is not someone going back from us (which lands below our step), and
      // taking it for one closed the layer underneath along with the one on top.
      if (ours && (history.state as { overlay?: number } | null)?.overlay === stamp) return;
      ours = false;
      closeRef.current();
    };
    /**
     * A link inside a sheet closes it and goes somewhere else. The new address is only pushed a
     * moment later, once the page it leads to has been fetched, so our own step is still the one
     * on top when the sheet closes. Taking it out then cancelled the journey that was being
     * prepared, and every entry of the profile menu looked dead. So: a link was tapped, the step
     * stays, and it is the step the back gesture returns to.
     */
    let leaving = false;
    const onClick = (e: MouseEvent) => {
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      // Opening a mail app or another tab does not move this page, so those still clean up.
      if (!a || a.target || a.hasAttribute("download")) return;
      if (/^(mailto|tel|sms):/i.test(a.getAttribute("href") ?? "")) return;
      leaving = true;
    };
    window.addEventListener("popstate", onPop);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("popstate", onPop);
      document.removeEventListener("click", onClick, true);
      offBack();
      const at = stack.lastIndexOf(me);
      if (at >= 0) stack.splice(at, 1);
      // Closed by a tap, staying on this page: take our own step out of the history again.
      if (ours && !leaving && (history.state as { overlay?: number } | null)?.overlay === stamp) {
        handoff = stamp;
        queueMicrotask(() => {
          if (handoff !== stamp) return;
          handoff = null;
          history.back();
        });
      }
    };
  }, [open]);
}

/** Let go past this share of the sheet's own height, or throw it faster than this, and it leaves. */
const CLOSE_FRACTION = 0.3;
const CLOSE_SPEED = 0.5; // px per ms, downward

type Gesture = {
  id: number;
  x: number;
  y: number;
  /** wait: not moved yet. drag: the sheet is under the finger. native: the phone is scrolling, hands off. */
  mode: "wait" | "drag" | "native";
  scroller: HTMLElement | null;
  dy: number;
  /** How far the sheet has to travel to be off the screen. */
  h: number;
  trail: { t: number; y: number }[];
};

/**
 * Pull the sheet down with your finger. It stays under the finger for as long as the finger is
 * down, the page behind it brightens as it goes, and when you let go it either carries on off the
 * screen at the speed you left it, or springs back. Pulling only starts when the content is at
 * its top, so scrolling inside the sheet keeps working.
 *
 * Touch events, not pointer events, and that is the whole point. With pointer events the phone
 * decides after a few points of movement that the gesture is a scroll, takes it away and sends
 * `pointercancel`; the old code treated that as "finger lifted, moving fast" and closed the sheet
 * under a finger that was still on it. A touchmove we answer with preventDefault stays ours to the
 * end. The listeners are attached by hand because React registers touchmove as passive, where
 * preventDefault is ignored.
 */
export function useSheetDrag(
  panel: React.RefObject<HTMLElement | null>,
  dim: React.RefObject<HTMLElement | null>,
  close: (velocity?: number) => void,
  active = true,
) {
  const closeRef = useRef(close);
  closeRef.current = close;

  useEffect(() => {
    const el = panel.current;
    if (!active || !el) return;
    let g: Gesture | null = null;

    const paint = () => {
      if (!g || g.mode !== "drag") return;
      // Down: exactly under the finger. Up past its resting place: it gives a little, like a rubber band.
      const y = g.dy >= 0 ? g.dy : -Math.pow(-g.dy, 0.72);
      el.style.transform = `translate3d(0,${y}px,0)`;
      if (dim.current) dim.current.style.opacity = String(1 - Math.min(Math.max(g.dy / g.h, 0), 1));
    };

    const onStart = (e: TouchEvent) => {
      // A second finger does not take the sheet away from the first.
      if (g?.mode === "drag") return;
      g = null;
      if (e.touches.length !== 1) return;
      const target = e.target instanceof Element ? e.target : null;
      // Inside a field, a slider or a sideways list the gesture belongs to that control.
      if (target?.closest("input,textarea,select,[contenteditable=true],[data-no-sheet-drag]")) return;
      const t = e.touches[0];
      g = { id: t.identifier, x: t.clientX, y: t.clientY, mode: "wait", scroller: scrollerOf(target, el), dy: 0, h: 1, trail: [] };
    };

    const onMove = (e: TouchEvent) => {
      if (!g || g.mode === "native") return;
      const id = g.id;
      const t = Array.from(e.touches).find((x) => x.identifier === id);
      if (!t) return;
      if (g.mode === "wait") {
        const dx = t.clientX - g.x;
        const dy = t.clientY - g.y;
        if (dx === 0 && dy === 0) return;
        // Decided on the first movement: once the phone has begun to scroll, the gesture is no
        // longer ours to take. A pull starts downward, from the very top of the content.
        const pull = dy > 0 && dy >= Math.abs(dx);
        if (!pull || !e.cancelable || (g.scroller && g.scroller.scrollTop > 0)) {
          g.mode = "native";
          return;
        }
        g.mode = "drag";
        // Counted from here, so the sheet does not jump by the few points already travelled.
        g.y = t.clientY;
        g.h = Math.max(window.innerHeight - el.getBoundingClientRect().top, 1);
        // The opening animation would otherwise keep holding the sheet in place: a CSS animation
        // that has finished still wins over anything set on the element.
        el.style.animation = "none";
        el.style.transition = "none";
        el.style.willChange = "transform";
        if (dim.current) {
          dim.current.style.animation = "none";
          dim.current.style.transition = "none";
        }
      }
      if (e.cancelable) e.preventDefault();
      g.dy = t.clientY - g.y;
      g.trail.push({ t: e.timeStamp, y: t.clientY });
      if (g.trail.length > 8) g.trail.shift();
      // Painted from the touch itself, not a frame later: the phone already sends one movement per
      // frame, and a frame of our own on top is what makes things trail behind the finger.
      paint();
    };

    const onEnd = (e: TouchEvent) => {
      const s = g;
      if (!s) return;
      // Another finger lifted; ours is still down.
      if (Array.from(e.touches).some((x) => x.identifier === s.id)) return;
      g = null;
      if (s.mode !== "drag") return;
      el.style.willChange = "";
      // Speed over the finger's last tenth of a second, not over the whole gesture: a long pull
      // that ends in a pause is not a throw.
      const last = s.trail[s.trail.length - 1];
      const from = last ? (s.trail.find((p) => last.t - p.t <= 100) ?? last) : null;
      const paused = !last || e.timeStamp - last.t > 90;
      const v = !paused && from && last.t > from.t ? (last.y - from.y) / (last.t - from.t) : 0;
      const far = s.dy > s.h * CLOSE_FRACTION;
      if (e.type !== "touchcancel" && s.dy > 0 && ((far && v > -0.15) || v > CLOSE_SPEED)) {
        closeRef.current(v);
        return;
      }
      // Back to its place, with a soft spring.
      el.style.transition = "transform .44s cubic-bezier(.3,1.28,.45,1)";
      el.style.transform = "";
      if (dim.current) {
        dim.current.style.transition = "opacity .3s ease";
        dim.current.style.opacity = "";
      }
    };

    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchmove", onMove, { passive: false });
    el.addEventListener("touchend", onEnd, { passive: true });
    el.addEventListener("touchcancel", onEnd, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onStart);
      el.removeEventListener("touchmove", onMove);
      el.removeEventListener("touchend", onEnd);
      el.removeEventListener("touchcancel", onEnd);
    };
  }, [panel, dim, active]);
}

/** The part of the sheet under the finger that scrolls by itself, if there is one. */
function scrollerOf(target: Element | null, panel: HTMLElement): HTMLElement | null {
  for (let n: Element | null = target; n && n !== panel.parentElement; n = n.parentElement) {
    if (n instanceof HTMLElement && n.scrollHeight > n.clientHeight + 1) {
      const o = getComputedStyle(n).overflowY;
      if (o === "auto" || o === "scroll") return n;
    }
  }
  return null;
}

/* ------------------------------------------------------------------ *
 * Sheet
 * ------------------------------------------------------------------ */

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  /** Read out to people using a screen reader. */
  label?: string;
  /** No grab handle (a full-screen panel with its own header). */
  bare?: boolean;
  /** Covers the whole screen instead of rising from the bottom edge. */
  full?: boolean;
  className?: string;
};

/**
 * The one sheet used across the app: rises from the bottom, closes on a tap outside, on the back
 * gesture, and on a pull down. The page behind it holds still while it is open.
 */
export function Sheet({ open, onClose, children, label, bare, full, className = "" }: SheetProps) {
  const [mounted, setMounted] = useState(false);
  const [shown, setShown] = useState(open);
  const [closing, setClosing] = useState(false);
  const leaving = useRef(false);
  const panel = useRef<HTMLDivElement>(null);
  const dim = useRef<HTMLDivElement>(null);
  const labelId = useId();

  useEffect(() => setMounted(true), []);

  const finish = useCallback(() => {
    leaving.current = false;
    setShown(false);
    setClosing(false);
    onClose();
  }, [onClose]);

  // Closing plays out, like a native sheet, instead of blinking away. After a pull it carries on
  // from where the finger left it, at the speed the finger left it.
  const start = useCallback(
    (velocity?: number) => {
      if (leaving.current) return;
      const el = panel.current;
      if (!el) return finish();
      leaving.current = true;
      setClosing(true);
      const v = typeof velocity === "number" && velocity > 0 ? velocity : 0;
      // A finished CSS animation still wins over anything set on the element: let go of it first.
      el.style.animation = "none";
      let ms: number;
      // Android draws a confirmation as a dialog in the middle of the screen at every width.
      const dialog = el.classList.contains("sheet-dialog") && document.documentElement.classList.contains("android");
      if (dialog || window.matchMedia("(min-width: 640px)").matches) {
        // On a wide screen the sheet is a dialog in the middle: it steps back and fades.
        ms = 170;
        el.style.transition = `transform ${ms}ms ease, opacity ${ms}ms ease`;
        el.style.transform = "translate3d(0,10px,0) scale(.98)";
        el.style.opacity = "0";
      } else {
        const now = new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
        const left = Math.max(window.innerHeight - el.getBoundingClientRect().top + 24, 0);
        ms = v > 0 ? Math.round(Math.min(Math.max(left / Math.max(v, 1.4), 160), 340)) : 260;
        el.style.transition = `transform ${ms}ms ${v > 0 ? "cubic-bezier(.22,.68,.36,1)" : "cubic-bezier(.4,0,.85,.55)"}`;
        el.style.transform = `translate3d(0,${now + left}px,0)`;
      }
      if (dim.current) {
        dim.current.style.animation = "none";
        dim.current.style.transition = `opacity ${ms}ms ease-out`;
        dim.current.style.opacity = "0";
      }
      window.setTimeout(finish, ms);
    },
    [finish],
  );

  useEffect(() => {
    if (open) {
      leaving.current = false;
      setShown(true);
      setClosing(false);
      haptic("light");
    } else setShown(false);
  }, [open]);

  useScrollLock(shown);
  useOverlayHistory(shown && !closing, start);
  useSheetDrag(panel, dim, start, mounted && shown);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && start();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, start]);

  if (!mounted || !shown) return null;

  return createPortal(
    // data-over-call: still shown over a call or live whose video the app draws under the page.
    <div data-over-call className="kb-fit fixed inset-0 z-[70] flex items-end justify-center sm:items-center">
      {/* The veil over the page is a layer of its own, beside the sheet and not around it: glass
          can only blur what is painted outside its own wrapper, and a wrapper that fades would
          leave the sheet nothing but its own veil to look through. */}
      <div ref={dim} aria-hidden="true" className="sheet-dim fade-in absolute inset-0" onPointerDown={() => start()} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={label ? undefined : labelId}
        className={`sheet-rise relative overscroll-contain ${
          full
            ? "h-[100dvh] w-full sheet-full bg-card shadow-[0_-8px_40px_-12px_rgba(0,0,0,0.45)] sm:h-auto sm:max-h-[88dvh] sm:max-w-lg sm:rounded-3xl"
            : // Liquid Glass sheet: floats a few points off the screen's edges with deep rounded corners, as on iOS 26/27.
              "glass-thick sheet-glass max-h-[88dvh] w-[calc(100%-16px)] overflow-y-auto rounded-[34px] sm:w-full sm:max-w-lg sm:rounded-[30px]"
        } ${className}`}
      >
        {!bare && (
          <div className={`sheet-grip-row sticky top-0 z-[1] flex justify-center pb-1 pt-2.5 ${full ? "bg-card" : ""}`}>
            <span aria-hidden="true" className="sheet-grip h-[5px] w-10 rounded-full bg-ink/20" />
          </div>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ *
 * Action sheet
 * ------------------------------------------------------------------ */

export type SheetAction = {
  label: string;
  onSelect: () => void;
  icon?: React.ReactNode;
  /** Red, for something that removes or blocks. */
  danger?: boolean;
  hint?: string;
};

export function ActionSheet({
  open,
  onClose,
  actions,
  title,
  cancel = "Annuler",
}: {
  open: boolean;
  onClose: () => void;
  actions: SheetAction[];
  title?: string;
  cancel?: string;
}) {
  return (
    <Sheet open={open} onClose={onClose} label={title}>
      {title && <p className="px-5 pb-1 pt-1 text-center text-[13px] font-semibold text-muted">{title}</p>}
      <div className="px-2 pb-2 pt-1">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            onClick={() => {
              haptic(a.danger ? "medium" : "light");
              // The sheet takes its own step out of the history as it closes (useOverlayHistory),
              // and that step back lands a moment later. Whatever the action opens or visits waits
              // for it: a sheet opened before it landed took that step back for its own and closed
              // at once (seen with "Envoyer dans une discussion"). A short timeout covers a sheet
              // that had no step of its own.
              let ran = false;
              const run = () => {
                if (ran) return;
                ran = true;
                window.removeEventListener("popstate", run);
                window.setTimeout(a.onSelect, 0);
              };
              window.addEventListener("popstate", run);
              window.setTimeout(run, 250);
              onClose();
            }}
            className={`tap-row flex min-h-[56px] w-full items-center gap-4 rounded-2xl px-4 text-left text-[16px] font-semibold active:scale-100 ${
              a.danger ? "text-[#E5484D]" : "text-ink"
            }`}
          >
            {a.icon && <span className="flex h-6 w-6 flex-none items-center justify-center">{a.icon}</span>}
            <span className="flex-1">
              {a.label}
              {a.hint && <span className="mt-0.5 block text-[13px] font-normal text-muted">{a.hint}</span>}
            </span>
          </button>
        ))}
      </div>
      {/* Android's bottom sheets have no "Cancel": the back gesture, the veil or a pull down close them. */}
      <div className="sheet-cancel px-2 pb-1">
        <button type="button" onClick={onClose} className="tap-row h-[52px] w-full rounded-2xl bg-paper text-[16px] font-bold text-ink active:scale-100">
          {cancel}
        </button>
      </div>
    </Sheet>
  );
}

/* ------------------------------------------------------------------ *
 * Confirmation
 * ------------------------------------------------------------------ */

export type ConfirmOptions = {
  title: string;
  body?: string;
  confirm: string;
  cancel?: string;
  danger?: boolean;
};

type Ask = (o: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<Ask | null>(null);

/**
 * `window.confirm` is a web page's box, grey and square, with the site's address on it. This is the
 * app's own: it rises from the bottom like every other question the app asks.
 */
export function ConfirmProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ o: ConfirmOptions; resolve: (v: boolean) => void } | null>(null);

  const ask = useCallback<Ask>(
    (o) => new Promise<boolean>((resolve) => setState({ o, resolve })),
    [],
  );

  const answer = (v: boolean) => {
    state?.resolve(v);
    setState(null);
  };

  return (
    <ConfirmContext.Provider value={ask}>
      {children}
      {/* On Android this is Material's dialog (globals.css, "sheet-dialog"): in the middle of the
          screen, text at the start, the two answers as words at the end of the last line. */}
      <Sheet open={Boolean(state)} onClose={() => answer(false)} label={state?.o.title} className="sheet-dialog">
        {state && (
          <div className="confirm-body px-5 pb-2 pt-2">
            <h2 className="confirm-title text-center text-[19px] font-bold tracking-[-0.01em]">{state.o.title}</h2>
            {state.o.body && <p className="confirm-text mt-2 text-center text-[15px] leading-relaxed text-muted">{state.o.body}</p>}
            <div className="confirm-actions mt-5 space-y-2">
              <button
                type="button"
                onClick={() => {
                  haptic(state.o.danger ? "warning" : "medium");
                  answer(true);
                }}
                data-danger={state.o.danger ? "" : undefined}
                className={`btn w-full active:scale-[0.98] ${state.o.danger ? "bg-[#E5484D] text-white" : "btn-primary"}`}
              >
                {state.o.confirm}
              </button>
              <button type="button" onClick={() => answer(false)} className="btn btn-ghost w-full active:scale-[0.98]">
                {state.o.cancel ?? "Annuler"}
              </button>
            </div>
          </div>
        )}
      </Sheet>
    </ConfirmContext.Provider>
  );
}

/**
 * Ask the member to confirm. Outside the provider (a page rendered on its own) it falls back to
 * the browser's own box rather than going ahead unasked.
 */
export function useConfirm(): Ask {
  const ask = useContext(ConfirmContext);
  return (
    ask ??
    ((o: ConfirmOptions) =>
      Promise.resolve(typeof window !== "undefined" ? window.confirm(`${o.title}${o.body ? `\n\n${o.body}` : ""}`) : false))
  );
}
