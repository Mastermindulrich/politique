"use client";

import { useEffect, useState } from "react";
import { nativePlatform } from "@/lib/native";
import { nativeHeals, nativeRtc, slotOf, type Slot } from "@/lib/native-rtc";

/**
 * Tells the app where to draw the native pictures (calls and lives run by the app's own engine):
 * every [data-native-video] slot of the page ("remote", "local", "g:<device id>"), read each frame
 * and sent when it moved. `under`: the full screen is showing, so the page turns see-through
 * (html.native-call-under: only [data-call-root] stays visible). `mini`: the small floating tile.
 *
 * Said again all along, even when nothing moved: the apps up to January 2027 only show a picture that
 * is already there when they hear its place. Said once, before the camera had started, the call stayed
 * without pictures until something on the screen moved.
 */
export function useNativeSlots(nat: boolean, mini: boolean, under: boolean) {
  useEffect(() => {
    const html = document.documentElement;
    html.classList.toggle("native-call-under", nat && under);
    return () => html.classList.remove("native-call-under");
  }, [nat, under]);
  useEffect(() => {
    if (!nat) return;
    let last = "";
    let sentAt = 0;
    const from = performance.now();
    let raf = 0;
    const read = () => {
      const pick = (who: string): Slot | null => {
        const el = document.querySelector(`[data-native-video="${who}"]`);
        return slotOf(el, el?.getAttribute("data-fit") !== "contain");
      };
      // The effects panel is open: only my own picture, filling its stage.
      const stage = document.querySelector("[data-fx-stage]");
      const remote = stage ? null : pick("remote");
      const local = stage ? slotOf(stage) : pick("local");
      // Group calls: one slot per member, data-native-video="g:<device id>".
      const group: Record<string, Slot> = {};
      if (!stage) document.querySelectorAll('[data-native-video^="g:"]').forEach((el) => {
        const s = slotOf(el, el.getAttribute("data-fit") !== "contain");
        if (s) group[(el.getAttribute("data-native-video") ?? "").slice(2)] = s;
      });
      const key = JSON.stringify([remote, local, mini, group]);
      const now = performance.now();
      if (key !== last || now - sentAt >= (now - from < 15_000 ? 300 : 1000)) {
        last = key;
        sentAt = now;
        nativeRtc.layout(remote, local, mini, group);
      }
      raf = requestAnimationFrame(read);
    };
    raf = requestAnimationFrame(read);
    return () => {
      cancelAnimationFrame(raf);
      nativeRtc.layout(null, null, false);
    };
  }, [nat, mini]);
}

/**
 * May a tap swap the two pictures? iPhone builds before `heals` always draw mine over theirs: once
 * swapped, mine filled the screen and theirs was hidden behind it.
 */
export function useNativeSwap(nat: boolean) {
  const [ok, setOk] = useState(false);
  useEffect(() => {
    if (!nat) return;
    if (nativePlatform() !== "ios") return setOk(true);
    let gone = false;
    void nativeHeals().then((h) => !gone && setOk(h));
    return () => {
      gone = true;
    };
  }, [nat]);
  return !nat || ok;
}
