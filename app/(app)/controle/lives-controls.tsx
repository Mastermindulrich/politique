"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useConfirm } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { liveApi } from "@/lib/live-api";
import { setLiveLimits } from "@/lib/owner-actions";
import type { LiveLimits } from "@/lib/settings";
import { useSafeTransition } from "@/lib/safe-transition";

type Lang = "fr" | "en";
const tr = (lang: Lang, fr: string, en: string) => (lang === "fr" ? fr : en);

/** The month's ceiling and the best picture quality (site setting 'live_limits'). Owner only. */
export function LiveLimitsForm({ initial, disabled, lang }: { initial: LiveLimits; disabled?: boolean; lang: Lang }) {
  const router = useRouter();
  const [pending, start] = useSafeTransition();
  const [v, setV] = useState(initial);
  const [state, setState] = useState<"idle" | "saved" | "error">("idle");
  const set = (patch: Partial<LiveLimits>) => {
    setState("idle");
    setV((x) => ({ ...x, ...patch }));
  };
  // Past the free 1,000 GB, each extra GB is $0.05.
  const extra = Math.max(0, v.monthly_gb - 1000) * 0.05;
  return (
    <form
      className="flex flex-col gap-3 rounded-2xl border border-line p-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await setLiveLimits(v);
          setState(r.ok ? "saved" : "error");
          if (r.ok) router.refresh();
        });
      }}
    >
      <div className="flex flex-wrap gap-3">
        <label className="min-w-[160px] flex-1">
          <span className="label">{tr(lang, "Plafond mensuel en Go (0 = aucun)", "Monthly ceiling in GB (0 = none)")}</span>
          <input className="input" inputMode="numeric" disabled={disabled} value={String(v.monthly_gb)} onChange={(e) => set({ monthly_gb: Math.min(100_000, Math.max(0, Math.floor(Number(e.target.value) || 0))) })} />
        </label>
        <label className="min-w-[160px] flex-1">
          <span className="label">{tr(lang, "Meilleure qualité d'image", "Best picture quality")}</span>
          <select className="select" disabled={disabled} value={v.max_height} onChange={(e) => set({ max_height: e.target.value === "720" ? 720 : 1080 })}>
            <option value="1080">{tr(lang, "Full HD 1080p", "Full HD 1080p")}</option>
            <option value="720">{tr(lang, "HD 720p (environ 40 % de données en moins)", "HD 720p (about 40% less data)")}</option>
          </select>
        </label>
      </div>
      <p className="text-[13px] text-muted">
        {v.monthly_gb === 0
          ? tr(lang, "Sans plafond : au-delà de 1 000 Go dans le mois, Cloudflare facture 0,05 $ par Go, sans limite.", "No ceiling: past 1,000 GB in the month Cloudflare charges $0.05 per GB, with no limit.")
          : v.monthly_gb <= 1000
            ? tr(lang, "Sous 1 000 Go : les directs restent gratuits. Une fois le plafond atteint, les directs en cours passent en qualité réduite et aucun nouveau direct ne démarre jusqu'au mois suivant.", "Under 1,000 GB: lives stay free. Once the ceiling is reached, lives on air drop to reduced quality and no new live starts until next month.")
            : tr(lang, `Au-delà du gratuit : jusqu'à ${extra.toFixed(2)} $ par mois au plus. Une fois le plafond atteint, les directs en cours passent en qualité réduite et aucun nouveau direct ne démarre.`, `Past the free allowance: at most $${extra.toFixed(2)} a month. Once the ceiling is reached, lives on air drop to reduced quality and no new live starts.`)}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="btn-primary btn-sm" disabled={disabled || pending}>{tr(lang, "Enregistrer", "Save")}</button>
        {state === "saved" && <span className="text-[13px] font-semibold text-green-deep">{tr(lang, "Enregistré", "Saved")}</span>}
        {state === "error" && <span role="alert" className="text-[13px] font-medium text-orange">{tr(lang, "Une erreur s'est produite. Réessayez.", "Something went wrong. Try again.")}</span>}
      </div>
    </form>
  );
}

/** Stops a live for everyone, after a confirmation. Written to the log. */
export function StopLive({ liveId, name, lang }: { liveId: string; name: string; lang: Lang }) {
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const [pending, start] = useSafeTransition();
  return (
    <button
      type="button"
      disabled={pending}
      className="btn-ghost btn-sm text-orange"
      onClick={async () => {
        if (!(await confirm({ title: tr(lang, `Arrêter le direct de ${name} ?`, `Stop ${name}'s live?`), body: tr(lang, "Le direct s'arrête pour tout le monde. L'action est inscrite au journal.", "The live stops for everyone. The action is written to the log."), confirm: tr(lang, "Arrêter", "Stop"), danger: true }))) return;
        start(async () => {
          const r = await liveApi.staffEndLive(liveId);
          if (!r?.ok) toast({ text: tr(lang, "Le direct n'a pas pu être arrêté. Réessayez.", "The live could not be stopped. Try again."), error: true });
          router.refresh();
        });
      }}
    >
      {tr(lang, "Arrêter", "Stop")}
    </button>
  );
}
