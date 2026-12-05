"use client";
// An on-phone console for the owner only, with vConsole (Tencent, MIT,
// https://github.com/Tencent/vConsole): errors, network calls and storage, right inside the iPhone
// or Android app, where there are no developer tools. Off until the owner turns it on in
// /controle; it is never even downloaded for anyone else.
import { useEffect, useState } from "react";

export const DEBUG_KEY = "politique:debug-console";

export function DebugConsole({ owner }: { owner: boolean }) {
  useEffect(() => {
    if (!owner) return;
    let on = false;
    try {
      on = localStorage.getItem(DEBUG_KEY) === "1";
    } catch {
      return;
    }
    if (!on) return;
    let vc: { destroy: () => void } | null = null;
    void import("vconsole").then(({ default: VConsole }) => {
      vc = new VConsole({ theme: matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light" });
    });
    return () => vc?.destroy();
  }, [owner]);
  return null;
}

/** The switch in the control center. Takes effect on the next page load. */
export function DebugConsoleToggle({ lang }: { lang: "fr" | "en" }) {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      setOn(localStorage.getItem(DEBUG_KEY) === "1");
    } catch {
      setOn(false);
    }
  }, []);
  if (on === null) return null;
  const fr = lang === "fr";
  return (
    <label className="flex items-center justify-between gap-4 border-b border-line px-4 py-3">
      <span className="min-w-0">
        <span className="block text-[15px] font-semibold">{fr ? "Console de diagnostic sur ce téléphone" : "Diagnostics console on this phone"}</span>
        <span className="block text-[13px] text-muted">
          {fr ? "Un bouton vert « vConsole » montre les erreurs et les appels réseau. Pour vous seul, sur cet appareil." : "A green “vConsole” button shows errors and network calls. Only for you, on this device."}
        </span>
      </span>
      <input
        type="checkbox"
        className="h-6 w-6 flex-none accent-[rgb(var(--green))]"
        checked={on}
        onChange={(e) => {
          const next = e.target.checked;
          try {
            if (next) localStorage.setItem(DEBUG_KEY, "1");
            else localStorage.removeItem(DEBUG_KEY);
          } catch {
            /* private mode */
          }
          setOn(next);
          location.reload();
        }}
      />
    </label>
  );
}
