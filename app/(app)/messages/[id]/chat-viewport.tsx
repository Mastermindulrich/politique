"use client";

import { useEffect, useRef } from "react";

/**
 * Phones: the conversation takes the whole visible screen, above the bottom bar, like a chat app.
 *
 * The message box must sit exactly on top of the keyboard. Two things say where the keyboard is,
 * and neither is enough on its own: the visible part of the page (`window.visualViewport`), which
 * the website relies on, and, inside the app, the keyboard itself, which announces its height as
 * it starts to open. The app's web view does not always shrink the page, and that is what left
 * the keyboard covering the box. Whichever says the keyboard is taller wins.
 *
 * Wider screens keep the normal column layout.
 */

type KeyboardInfo = { keyboardHeight?: number };
type KeyboardPlugin = {
  addListener: (
    event: string,
    cb: (info: KeyboardInfo) => void,
  ) => Promise<{ remove: () => void }> | { remove: () => void };
};

export function ChatViewport({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    const vv = window.visualViewport;
    const phone = window.matchMedia("(max-width: 639px)");
    const html = document.documentElement;
    // What the keyboard itself says, inside the app. -1 means "it has not said anything".
    let native = -1;

    function fit() {
      if (!el) return;
      if (!phone.matches) {
        el.style.removeProperty("height");
        el.style.removeProperty("transform");
        html.classList.remove("chat-open");
        html.style.removeProperty("--kb");
        return;
      }
      html.classList.add("chat-open");
      const full = window.innerHeight;
      const seen = vv ? vv.height : full;
      // The keyboard's height, from whichever source knows about it.
      const keyboard = Math.max(native > 0 ? native : 0, Math.max(0, full - seen));
      const h = Math.max(220, full - keyboard);
      // iOS pans the page when the keyboard opens; follow the visible area.
      const top = vv ? vv.offsetTop : 0;
      el.style.height = `${h}px`;
      el.style.transform = top ? `translateY(${top}px)` : "";
      // Keyboard open: the home-indicator gap is covered by the keyboard, so drop it.
      el.dataset.keyboard = keyboard > 120 ? "open" : "closed";
      html.style.setProperty("--kb", `${Math.round(keyboard)}px`);
      // The emoji and sticker panels open by putting the keyboard away, so they need the height it
      // had, not the nothing it has now.
      if (keyboard > 180) html.style.setProperty("--kb-last", `${Math.round(keyboard)}px`);
      // Keep the newest message in view as the space changes.
      //
      // This has to go on what the list looked like BEFORE the keyboard took its space, not after.
      // Measured after, someone sitting at the newest message is suddenly a keyboard's height from
      // the bottom, the list is left where it was, and the keyboard covers the last messages. That
      // is the whole bug: `atBottom` is kept up to date by the list's own scrolling.
      const log = el.querySelector<HTMLElement>("[data-chat-log]");
      if (log && atBottom) log.scrollTop = log.scrollHeight;
    }

    // Whether the list is sitting at the newest message. Updated as the member scrolls, never
    // during fit(), so a resize cannot change the answer it is about to be asked.
    let atBottom = true;
    function onLogScroll(e: Event) {
      const log = e.target as HTMLElement | null;
      if (!log?.dataset || !("chatLog" in log.dataset)) return;
      atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 200;
    }
    // Capture: the list scrolls, not this element, and scroll events do not bubble.
    el?.addEventListener("scroll", onLogScroll, true);

    // Drag the conversation downwards and the keyboard goes away, leaving the message box where
    // it was, as in WhatsApp. Only blurs: the list keeps scrolling by itself.
    let touch: { y: number; done: boolean } | null = null;
    const onDown = (e: PointerEvent) => {
      if (e.pointerType === "mouse" || el?.dataset.keyboard !== "open") return;
      if (!(e.target as HTMLElement | null)?.closest?.("[data-chat-log]")) return;
      touch = { y: e.clientY, done: false };
    };
    const onMove = (e: PointerEvent) => {
      if (!touch || touch.done) return;
      if (e.clientY - touch.y < 48) return;
      touch.done = true;
      (document.activeElement as HTMLElement | null)?.blur?.();
    };
    const onUp = () => {
      touch = null;
    };
    el?.addEventListener("pointerdown", onDown);
    el?.addEventListener("pointermove", onMove);
    el?.addEventListener("pointerup", onUp);
    el?.addEventListener("pointercancel", onUp);

    // The header and the message box float over the list (Liquid Glass): the list keeps their
    // heights as padding so its first and last messages are never under them. When the box grows
    // (a second line, a reply, the emoji panel) someone at the newest message stays there.
    const head = el?.querySelector<HTMLElement>(".chat-head");
    const dock = el?.querySelector<HTMLElement>(".chat-composer");
    const ro = typeof ResizeObserver === "undefined" || !el ? null : new ResizeObserver(() => {
      const keep = atBottom;
      if (head) el.style.setProperty("--chat-head", `${Math.round(head.offsetHeight)}px`);
      if (dock) el.style.setProperty("--chat-dock", `${Math.round(dock.offsetHeight)}px`);
      const log = el.querySelector<HTMLElement>("[data-chat-log]");
      if (log && keep) log.scrollTop = log.scrollHeight;
    });
    if (head) ro?.observe(head);
    if (dock) ro?.observe(dock);

    fit();
    vv?.addEventListener("resize", fit);
    vv?.addEventListener("scroll", fit);
    window.addEventListener("resize", fit);
    phone.addEventListener("change", fit);

    // Inside the app: the keyboard announces itself before it is on screen, so the message box
    // rises with it instead of after it.
    let stops: Array<{ remove: () => void }> = [];
    let dropped = false;
    const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
    if (cap?.isNativePlatform?.()) {
      void import("@capacitor/core")
        .then(async ({ registerPlugin }) => {
          const keyboard = registerPlugin<KeyboardPlugin>("Keyboard");
          const on = async (event: string, value: (i: KeyboardInfo) => number) => {
            const handle = await keyboard.addListener(event, (info) => {
              native = value(info);
              fit();
              // The keyboard slides in over ~250 ms; follow it to the end.
              window.setTimeout(fit, 60);
              window.setTimeout(fit, 180);
              window.setTimeout(fit, 320);
            });
            if (dropped) handle.remove();
            else stops.push(handle);
          };
          await on("keyboardWillShow", (i) => i.keyboardHeight ?? 0);
          await on("keyboardDidShow", (i) => i.keyboardHeight ?? 0);
          await on("keyboardWillHide", () => 0);
          await on("keyboardDidHide", () => 0);
        })
        .catch(() => {});
    }

    return () => {
      dropped = true;
      ro?.disconnect();
      stops.forEach((s) => s.remove());
      stops = [];
      vv?.removeEventListener("resize", fit);
      vv?.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
      phone.removeEventListener("change", fit);
      el?.removeEventListener("scroll", onLogScroll, true);
      el?.removeEventListener("pointerdown", onDown);
      el?.removeEventListener("pointermove", onMove);
      el?.removeEventListener("pointerup", onUp);
      el?.removeEventListener("pointercancel", onUp);
      html.classList.remove("chat-open");
      html.style.removeProperty("--kb");
    };
  }, []);

  return (
    <div ref={ref} data-keyboard="closed" className="chat-viewport fixed inset-x-0 top-0 z-50 flex h-[100dvh] flex-col overflow-hidden bg-bg sm:relative sm:z-auto sm:h-screen">
      {children}
    </div>
  );
}
