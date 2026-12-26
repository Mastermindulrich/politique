"use client";

import { nativeBackground, nativeLook, NO_EFFECTS, type EffectsState, type EffectsStatus } from "./call-effects";
import { useEffect, useState } from "react";
import { currentNativeEffects, listenNativeEffects, nativeEffectsAvailable, setNativeEffects } from "./native-rtc";

/**
 * Effects of a call or live run by the app itself: the page keeps the panel and the choice, the app
 * draws (EffectsRenderer.swift, VideoEffects.java). Same shape for calls and lives.
 */
export class NativeEffects {
  state: EffectsState = NO_EFFECTS;
  status: EffectsStatus = "idle";
  private photo: { key: string; data: string } | null = null;
  /** The background picture the app already holds. */
  private sentKey = "";
  private turn = 0;
  private unlisten: (() => void) | null = null;

  constructor(private onChange: (state: EffectsState, status: EffectsStatus) => void) {}

  private set(state: EffectsState, status: EffectsStatus) {
    this.state = state;
    this.status = status;
    this.onChange(state, status);
  }

  private listen() {
    this.unlisten ??= listenNativeEffects(() => {
      // The phone's graphics gave up: the app sends the plain camera again.
      this.turn++;
      this.set(NO_EFFECTS, "error");
    });
  }

  /** The look the app is showing already: the page was reloaded, or the go-live screen became the room. */
  async restore() {
    const turn = this.turn;
    const was = readTag(await currentNativeEffects());
    if (!was || turn !== this.turn) return;
    this.listen();
    if (was.key) this.photo = { key: was.key, data: "" };
    this.sentKey = nativeLook(was.state, was.key).imageKey;
    this.set(was.state, "ready");
  }

  /** Shows this look. When the app cannot, the picture stays as it was and the panel says so. */
  async apply(next: EffectsState): Promise<boolean> {
    const before = this.state;
    const turn = ++this.turn;
    this.listen();
    // The first background or face effect reads its model: the panel shows it is coming.
    const reads = (next.bg !== "none" && before.bg === "none") || (next.face !== "none" && before.face === "none");
    this.set(next, reads ? "loading" : "idle");
    const look = nativeLook(next, this.photo?.key);
    const image = look.imageKey && look.imageKey !== this.sentKey ? (next.bg === "photo" ? this.photo?.data : nativeBackground(next.bg)) : undefined;
    const ok = await setNativeEffects({ ...look, image, tag: JSON.stringify({ state: next, key: this.photo?.key ?? "" }) });
    if (ok && image) this.sentKey = look.imageKey;
    if (turn !== this.turn) return ok; // another choice was made meanwhile: it speaks for the panel
    if (ok) this.set(next, "ready");
    else this.set(before, "error");
    return ok;
  }

  /** A photo of the member's own behind them. */
  async setPhoto(file: Blob, over = this.state): Promise<boolean> {
    try {
      this.photo = { key: `photo-${Date.now()}`, data: await shrink(file) };
    } catch {
      this.set(this.state, "error");
      return false;
    }
    return this.apply({ ...over, bg: "photo" });
  }

  /** The call or live ended: the app dropped its look, the page forgets its own and the photo. */
  forget() {
    this.turn++;
    this.unlisten?.();
    this.unlisten = null;
    this.photo = null;
    this.sentKey = "";
    this.state = NO_EFFECTS;
    this.status = "idle";
  }
}

function readTag(tag: string | null): { state: EffectsState; key: string } | null {
  try {
    const t = JSON.parse(tag || "null") as { state?: Partial<EffectsState>; key?: string } | null;
    return t?.state ? { state: { ...NO_EFFECTS, ...t.state }, key: t.key ?? "" } : null;
  } catch {
    return null;
  }
}

/** Whether the effects button has something behind it: always on the web engine, from the builds that draw them in the app's own. */
export function useEffectsOffered(nat: boolean) {
  const [app, setApp] = useState(false);
  useEffect(() => {
    if (!nat) return;
    let gone = false;
    void nativeEffectsAvailable().then((ok) => !gone && setApp(ok));
    return () => {
      gone = true;
    };
  }, [nat]);
  return !nat || app;
}

/** The photo at a size that fills the picture, as a JPEG data address. */
async function shrink(file: Blob): Promise<string> {
  const img = await createImageBitmap(file);
  const k = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(img.width * k));
  c.height = Math.max(1, Math.round(img.height * k));
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  img.close();
  return c.toDataURL("image/jpeg", 0.88);
}
