"use client";
// Speed as members feel it, measured on their phones with web-vitals (Google, Apache-2.0,
// https://github.com/GoogleChrome/web-vitals). One page view in four reports, in one small beacon
// when the page is hidden. Shown to the owner in /controle?onglet=vitesse.
import { useEffect } from "react";
import { usePathname } from "next/navigation";

type Row = { route: string; metric: string; value: number; rating?: string; device: string; connection?: string };

/** /p/3f2a…, /u/aya_kone → /p/[id], /u/[handle]: the kind of page, never which one. */
export function routeKind(path: string): string {
  return (
    path
      .split("?")[0]
      .replace(/\/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, "/[id]")
      .replace(/^\/u\/[^/]+/, "/u/[handle]")
      .replace(/^\/t\/[^/]+/, "/t/[tag]")
      .replace(/^\/decouvertes\/[^/]+/, "/decouvertes/[slug]")
      .replace(/^\/elus\/[^/]+/, "/elus/[id]")
      .replace(/^\/listes\/[^/]+/, "/listes/[id]")
      .replace(/^\/demarches\/[^/]+/, "/demarches/[id]")
      .replace(/^\/messages\/[^/]+/, "/messages/[id]")
      .replace(/\/\d+(?=\/|$)/g, "/[n]")
      .slice(0, 80) || "/"
  );
}

let started = false;

export function WebVitals() {
  const path = usePathname();
  useEffect(() => {
    if (started || Math.random() > 0.25) return;
    started = true;
    const w = window as Window & { Capacitor?: { isNativePlatform?: () => boolean } };
    const device = w.Capacitor?.isNativePlatform?.() ? "app" : matchMedia("(pointer: coarse)").matches ? "mobile" : "desktop";
    const nav = navigator as Navigator & { connection?: { effectiveType?: string } };
    const queue: Row[] = [];
    const send = () => {
      if (!queue.length) return;
      const batch = JSON.stringify(queue.splice(0, 10));
      if (!navigator.sendBeacon?.("/api/vitals", new Blob([batch], { type: "application/json" }))) {
        void fetch("/api/vitals", { method: "POST", body: batch, keepalive: true, headers: { "content-type": "application/json" } }).catch(() => undefined);
      }
    };
    const add = (m: { name: string; value: number; rating?: string }) =>
      queue.push({ route: routeKind(location.pathname), metric: m.name, value: Math.round(m.name === "CLS" ? m.value * 1000 : m.value), rating: m.rating, device, connection: nav.connection?.effectiveType?.slice(0, 10) });
    void import("web-vitals").then(({ onLCP, onINP, onCLS, onTTFB, onFCP }) => {
      onLCP(add);
      onINP(add);
      onCLS(add);
      onTTFB(add);
      onFCP(add);
    });
    const hide = () => document.visibilityState === "hidden" && send();
    document.addEventListener("visibilitychange", hide);
    addEventListener("pagehide", send);
  }, [path]);
  return null;
}
