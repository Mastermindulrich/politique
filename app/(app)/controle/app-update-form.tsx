"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { setAppUpdate } from "@/lib/owner-actions";
import type { AppUpdate } from "@/lib/settings";
import { useSafeTransition } from "@/lib/safe-transition";

type Lang = "fr" | "en";
const tr = (lang: Lang, fr: string, en: string) => (lang === "fr" ? fr : en);

/** Minimum build per platform and the update links (site setting 'app_update'). Owner only. */
export function AppUpdateForm({ initial, latest, disabled, lang }: { initial: AppUpdate; latest: { ios: number; android: number }; disabled?: boolean; lang: Lang }) {
  const router = useRouter();
  const [pending, start] = useSafeTransition();
  const [v, setV] = useState(initial);
  const [state, setState] = useState<"idle" | "saved" | "error">("idle");
  const set = (patch: Partial<AppUpdate>) => {
    setState("idle");
    setV((x) => ({ ...x, ...patch }));
  };
  const num = (s: string) => Math.max(0, Math.floor(Number(s) || 0));
  const save = (next: AppUpdate) =>
    start(async () => {
      const r = await setAppUpdate(next);
      setState(r.ok ? "saved" : "error");
      if (r.ok) router.refresh();
    });

  const row = (p: "ios" | "android") => {
    const minKey = p === "ios" ? "ios_min" : "android_min";
    const urlKey = p === "ios" ? "ios_url" : "android_url";
    return (
      <fieldset className="flex flex-col gap-2 rounded-2xl border border-line p-3">
        <legend className="px-1 text-[14px] font-semibold">{p === "ios" ? "iPhone" : "Android"}</legend>
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-[140px] flex-1">
            <span className="label">{tr(lang, "Build minimale (0 = aucune)", "Minimum build (0 = none)")}</span>
            <input className="input" inputMode="numeric" disabled={disabled} value={String(v[minKey])} onChange={(e) => set({ [minKey]: num(e.target.value) } as Partial<AppUpdate>)} />
          </label>
          {latest[p] > 0 && v[minKey] !== latest[p] && (
            <button type="button" className="btn-ghost btn-sm" disabled={disabled || pending} onClick={() => set({ [minKey]: latest[p] } as Partial<AppUpdate>)}>
              {tr(lang, `Exiger la dernière (${latest[p]})`, `Require the latest (${latest[p]})`)}
            </button>
          )}
        </div>
        <label>
          <span className="label">{tr(lang, "Lien de mise à jour", "Update link")}</span>
          <input className="input" disabled={disabled} value={v[urlKey]} onChange={(e) => set({ [urlKey]: e.target.value } as Partial<AppUpdate>)} />
        </label>
      </fieldset>
    );
  };

  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        save(v);
      }}
    >
      <p className="text-[13px] text-muted">
        {tr(
          lang,
          "Une application dont la build est plus basse que le minimum affiche à l'ouverture un écran « Mettez POLITIQUE à jour » qu'on ne peut pas fermer. Ne choisissez qu'une build déjà disponible pour tous vos testeurs dans TestFlight (groupes interne et externe), sinon ils resteront bloqués.",
          "An app whose build is below the minimum shows an “Update POLITIQUE” screen on opening that cannot be closed. Only pick a build already available to all your testers in TestFlight (internal and external groups), or they will be stuck.",
        )}
      </p>
      {row("ios")}
      {row("android")}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary btn-sm" disabled={disabled || pending}>{tr(lang, "Enregistrer", "Save")}</button>
        {(initial.ios_min > 0 || initial.android_min > 0) && (
          <button type="button" className="btn-ghost btn-sm" disabled={disabled || pending} onClick={() => { const off = { ...v, ios_min: 0, android_min: 0 }; setV(off); save(off); }}>
            {tr(lang, "Ne plus exiger de mise à jour", "Stop requiring an update")}
          </button>
        )}
        {state === "saved" && <span className="text-[13px] font-semibold text-green-deep">{tr(lang, "Enregistré", "Saved")}</span>}
        {state === "error" && <span role="alert" className="text-[13px] font-medium text-orange">{tr(lang, "Échec. Le lien doit commencer par https:// ou itms-beta://", "Failed. The link must start with https:// or itms-beta://")}</span>}
      </div>
    </form>
  );
}
