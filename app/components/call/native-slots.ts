"use client";

import { useEffect } from "react";
import { nativeRtc, slotOf, type Slot } from "@/lib/native-rtc";

/**
 * Tells the app where to draw the native pictures (calls and lives run by the app's own engine):
 * every [data-native-video] slot of the page ("remote", "local", "g:<device id>"), read each frame
 * and sent when it moved. `under`: the full screen is showing, so the page turns see-through
 * (html.native-call-under: only [data-call-root] stays visible). `mini`: the small floating tile.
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
      if (key !== last) {
        last = key;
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
