"use client";

import { createContext, useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
      history.pushState({ ...history.state, overlay: stamp }, "");
    } catch {
      ours = false;
    }
    const onPop = () => {
      // Only the layer on top answers; the ones underneath wait for their own gesture.
      if (stack[stack.length - 1] !== me) return;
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
      const at = stack.lastIndexOf(me);
      if (at >= 0) stack.splice(at, 1);
      // Closed by a tap, staying on this page: take our own step out of the history again.
      if (ours && !leaving && (history.state as { overlay?: number } | null)?.overlay === stamp) history.back();
    };
  }, [open]);
}

/** How far down the sheet must be pulled, or how fast it must be flicked, to let it go. */
const CLOSE_DISTANCE = 96;
const CLOSE_SPEED = 0.5; // px per ms

type DragState = { id: number; y: number; t: number; dy: number; dragging: boolean; from: number };

/**
 * Pull the sheet down with your finger. It follows, the backdrop fades with it, and it either
 * flies away or springs back when you let go. Dragging only starts when the content is at its
 * top, so scrolling inside the sheet keeps working.
 */
export function useSheetDrag(panel: React.RefObject<HTMLElement | null>, backdrop: React.RefObject<HTMLElement | null>, close: () => void) {
  const drag = useRef<DragState | null>(null);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === "mouse" || !panel.current) return;
    const target = e.target as HTMLElement | null;
    // Inside a field, a slider or a sideways list the gesture belongs to that control.
    if (target?.closest("input,textarea,select,[contenteditable=true],[data-no-sheet-drag]")) return;
    drag.current = { id: e.pointerId, y: e.clientY, t: e.timeStamp, dy: 0, dragging: false, from: scrollTopOf(target, panel.current) };
  }, [panel]);

  const onPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== e.pointerId || !panel.current) return;
      const dy = e.clientY - d.y;
      if (!d.dragging) {
        if (dy < 10) return;
        // Only from the very top of the content, so a scroll is never stolen.
        if (d.from > 0) {
          drag.current = null;
          return;
        }
        d.dragging = true;
        panel.current.style.transition = "none";
        try {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        } catch {}
      }
      // Pulling up past the top gives, it does not stretch.
      const next = Math.max(0, dy);
      d.dy = next;
      d.t = e.timeStamp;
      panel.current.style.transform = `translate3d(0,${next}px,0)`;
      if (backdrop.current) backdrop.current.style.opacity = String(Math.max(0, 1 - next / 420));
    },
    [panel, backdrop],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (!d || !d.dragging || !panel.current) return;
      const speed = d.dy / Math.max(1, e.timeStamp - d.t + 16);
      if (d.dy > CLOSE_DISTANCE || speed > CLOSE_SPEED) {
        close();
        return;
      }
      const el = panel.current;
      el.style.transition = "transform .28s cubic-bezier(.2,.8,.2,1)";
      el.style.transform = "";
      if (backdrop.current) {
        backdrop.current.style.transition = "opacity .28s ease";
        backdrop.current.style.opacity = "";
      }
    },
    [panel, backdrop, close],
  );

  return { onPointerDown, onPointerMove, onPointerUp, onPointerCancel: onPointerUp };
}

/** How far the scrollable part of the sheet under the finger has been scrolled. */
function scrollTopOf(target: HTMLElement | null, panel: HTMLElement) {
  for (let n: HTMLElement | null = target; n && n !== panel.parentElement; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight + 1) {
      const o = getComputedStyle(n).overflowY;
      if (o === "auto" || o === "scroll") return n.scrollTop;
    }
  }
  return panel.scrollTop;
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
  const panel = useRef<HTMLDivElement>(null);
  const backdrop = useRef<HTMLDivElement>(null);
  const labelId = useId();

  useEffect(() => setMounted(true), []);

  const finish = useCallback(() => {
    setShown(false);
    setClosing(false);
    onClose();
  }, [onClose]);

  // Closing plays out, like a native sheet, instead of blinking away.
  const start = useCallback(() => {
    if (closing) return;
    const el = panel.current;
    if (!el) return finish();
    setClosing(true);
    const dy = el.getBoundingClientRect().height + 40;
    el.style.transition = "transform .22s cubic-bezier(.4,0,1,1)";
    el.style.transform = `translate3d(0,${dy}px,0)`;
    if (backdrop.current) {
      backdrop.current.style.transition = "opacity .22s ease";
      backdrop.current.style.opacity = "0";
    }
    window.setTimeout(finish, 210);
  }, [closing, finish]);

  useEffect(() => {
    if (open) {
      setShown(true);
      setClosing(false);
      haptic("light");
    } else setShown(false);
  }, [open]);

  useScrollLock(shown);
  useOverlayHistory(shown && !closing, start);
  const drag = useSheetDrag(panel, backdrop, start);

  useEffect(() => {
    if (!shown) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && start();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [shown, start]);

  if (!mounted || !shown) return null;

  return createPortal(
    <div
      ref={backdrop}
      className="kb-fit fade-in fixed inset-0 z-[70] flex items-end justify-center bg-black/50 sm:items-center"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) start();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={label ? undefined : labelId}
        onPointerDown={drag.onPointerDown}
        onPointerMove={drag.onPointerMove}
        onPointerUp={drag.onPointerUp}
        onPointerCancel={drag.onPointerCancel}
        className={`sheet-rise w-full overscroll-contain bg-card shadow-[0_-8px_40px_-12px_rgba(0,0,0,0.45)] ${
          full
            ? "h-[100dvh] sheet-full sm:h-auto sm:max-h-[88dvh] sm:max-w-lg sm:rounded-3xl"
            : "max-h-[88dvh] overflow-y-auto rounded-t-[28px] sm:max-w-lg sm:rounded-3xl"
        } ${className}`}
        style={full ? undefined : { paddingBottom: "calc(env(safe-area-inset-bottom) + 10px)" }}
      >
        {!bare && (
          <div className="sticky top-0 z-[1] flex justify-center bg-card pb-1 pt-2.5">
            <span aria-hidden="true" className="h-1 w-10 rounded-full bg-line" />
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
              onClose();
              // Let the sheet start closing before the page changes under it.
              window.setTimeout(a.onSelect, 10);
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
      <div className="px-2 pb-1">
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
      <Sheet open={Boolean(state)} onClose={() => answer(false)} label={state?.o.title}>
        {state && (
          <div className="px-5 pb-2 pt-2">
            <h2 className="text-center text-[19px] font-bold tracking-[-0.01em]">{state.o.title}</h2>
            {state.o.body && <p className="mt-2 text-center text-[15px] leading-relaxed text-muted">{state.o.body}</p>}
            <div className="mt-5 space-y-2">
              <button
                type="button"
                onClick={() => {
                  haptic(state.o.danger ? "warning" : "medium");
                  answer(true);
                }}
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
