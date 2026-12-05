import { getSettings } from "@/lib/settings";
import type { createClient } from "@/lib/supabase/server";
import { AppUpdateForm } from "./app-update-form";

type Client = Awaited<ReturnType<typeof createClient>>;
type BuildRow = { platform: "ios" | "android"; build: number; version: string; installs: number; members: number; last_seen: string };

/**
 * "Version des applications" in the control center's settings tab: how many phones run each build
 * of the apps (seen in the last 30 days, from app_installs, migration 0019) and the minimum build
 * that forces an update (app/components/shell/app-update.tsx).
 */
export async function AppVersions({ supabase, lang, owner }: { supabase: Client; lang: "fr" | "en"; owner: boolean }) {
  const fr = lang === "fr";
  const [s, res] = await Promise.all([getSettings(), owner ? supabase.rpc("owner_app_builds", { days: 30 }) : Promise.resolve({ data: null, error: null })]);
  const rows = ((res.data ?? []) as BuildRow[]).map((r) => ({ ...r, installs: Number(r.installs), members: Number(r.members) }));
  const latest = { ios: 0, android: 0 };
  for (const r of rows) latest[r.platform] = Math.max(latest[r.platform], r.build);
  const nf = (n: number) => n.toLocaleString(fr ? "fr-FR" : "en-GB");

  return (
    <div className="border-t border-line px-4 py-5">
      <h2 className="font-display text-[18px] font-bold">{fr ? "Version des applications" : "App versions"}</h2>
      {owner && (
        <div className="mt-3 flex flex-col gap-3">
          {(["ios", "android"] as const).map((p) => {
            const list = rows.filter((r) => r.platform === p);
            const total = list.reduce((a, r) => a + r.installs, 0);
            const onLatest = list.filter((r) => r.build === latest[p]).reduce((a, r) => a + r.installs, 0);
            const min = p === "ios" ? s.app_update.ios_min : s.app_update.android_min;
            return (
              <div key={p} className="rounded-2xl border border-line bg-card p-4">
                <p className="text-[15px] font-semibold">{p === "ios" ? "iPhone" : "Android"}</p>
                {total === 0 ? (
                  <p className="mt-1 text-[13px] text-muted">{fr ? "Aucun téléphone n'a encore signalé sa version." : "No phone has reported its version yet."}</p>
                ) : (
                  <>
                    <p className="mt-1 text-[14px]">
                      <span className="font-display text-[22px] font-bold">{nf(onLatest)}</span>
                      <span className="text-muted"> / {nf(total)} {fr ? `sur la dernière build (${latest[p]})` : `on the latest build (${latest[p]})`}</span>
                    </p>
                    <ul className="mt-2 flex flex-col gap-1 text-[13px]">
                      {list.map((r) => (
                        <li key={r.build} className="flex justify-between gap-3">
                          <span>
                            {r.version} ({r.build}){min > 0 && r.build < min && <span className="ml-2 font-semibold text-orange">{fr ? "doit mettre à jour" : "must update"}</span>}
                          </span>
                          <span className="text-muted">
                            {nf(r.installs)} {fr ? "téléphone(s)" : "phone(s)"} · {nf(r.members)} {fr ? "membre(s)" : "member(s)"}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            );
          })}
          <p className="text-[12px] text-muted">
            {fr
              ? "Téléphones ayant ouvert l'application ces 30 derniers jours. Un téléphone est compté dès qu'il ouvre l'app, connecté ou non."
              : "Phones that opened the app in the last 30 days, counted as soon as they open it, signed in or not."}
          </p>
        </div>
      )}
      <div className="mt-4">
        <AppUpdateForm initial={s.app_update} latest={latest} disabled={!owner} lang={lang} />
      </div>
    </div>
  );
}
