import Link from "next/link";
import { Avatar } from "@/app/components/ui/avatar";
import { liveLength } from "@/app/components/live/live-card";
import { sweepLives } from "@/lib/data/lives";
import { livesConfigured } from "@/lib/live";
import { getSettings } from "@/lib/settings";
import { createServiceClient } from "@/lib/supabase/server";
import { LiveLimitsForm, StopLive } from "./lives-controls";

type Lang = "fr" | "en";
type Row = { id: string; post_id: string | null; author_id: string; started_at: string; viewers_now: number; viewers_peak: number };
type Who = { id: string; handle: string; display_name: string; avatar_url: string | null };

/**
 * Lives in the control center: what the month has used against the free allowance, the ceiling
 * and picture quality (owner), and every live on air with a stop button (owner and admins).
 */
export async function LivesPanel({ lang, owner }: { lang: Lang; owner: boolean }) {
  const fr = lang === "fr";
  const svc = createServiceClient();
  const settings = await getSettings();
  if (!svc) return null;
  await sweepLives();
  const month = new Date().toISOString().slice(0, 7) + "-01";
  const [usage, live] = await Promise.all([
    svc.from("live_usage").select("megabytes, viewer_seconds, lives").eq("month", month).maybeSingle(),
    svc.from("lives").select("id, post_id, author_id, started_at, viewers_now, viewers_peak").eq("status", "live").order("viewers_now", { ascending: false }).limit(50),
  ]);
  // Before migration 0028 the tables do not exist: say so instead of showing zeros.
  const missing = Boolean(live.error);
  const rows = (live.data ?? []) as Row[];
  const u = (usage.data ?? {}) as { megabytes?: number; viewer_seconds?: number; lives?: number };
  const gb = Number(u.megabytes ?? 0) / 1000;
  const hours = Number(u.viewer_seconds ?? 0) / 3600;
  const cap = settings.live_limits.monthly_gb;
  const share = cap > 0 ? Math.min(100, Math.round((gb / cap) * 100)) : 0;
  const { data: who } = rows.length ? await svc.from("profiles").select("id, handle, display_name, avatar_url").in("id", rows.map((r) => r.author_id)) : { data: [] };
  const by = new Map(((who ?? []) as Who[]).map((p) => [p.id, p]));
  const num = (x: number, digits = 0) => x.toLocaleString(fr ? "fr-FR" : "en-US", { maximumFractionDigits: digits });

  return (
    <section className="border-b border-line px-4 py-5" aria-labelledby="lives-panel">
      <h2 id="lives-panel" className="font-display text-[18px] font-bold">{fr ? "Directs vidéo" : "Live video"}</h2>
      {!livesConfigured() ? (
        <p className="mt-2 rounded-2xl border border-orange/40 bg-orange-soft p-3 text-[14px] leading-relaxed">
          {fr
            ? "Les directs ne sont pas encore branchés : il manque les deux clés Cloudflare Realtime (CLOUDFLARE_REALTIME_APP_ID et CLOUDFLARE_REALTIME_APP_TOKEN) sur Vercel. Tant qu'elles manquent, aucun bouton « Passer en direct » ne s'affiche."
            : "Lives are not connected yet: the two Cloudflare Realtime keys (CLOUDFLARE_REALTIME_APP_ID and CLOUDFLARE_REALTIME_APP_TOKEN) are missing on Vercel. Until then no “Go live” button is shown."}
        </p>
      ) : missing ? (
        <p className="mt-2 rounded-2xl border border-orange/40 bg-orange-soft p-3 text-[14px] leading-relaxed">
          {fr ? "Les directs attendent une mise à jour de la base de données (migration 0028)." : "Lives are waiting for a database update (migration 0028)."}
        </p>
      ) : (
        <>
          <p className="mt-1 text-[13px] text-muted">
            {fr
              ? "Cloudflare offre 1 000 Go par mois (partagés avec les appels), puis facture 0,05 $ par Go. Les chiffres ci-dessous sont une estimation à partir du temps regardé ; le compte exact est dans le tableau de bord Cloudflare."
              : "Cloudflare gives 1,000 GB a month (shared with calls), then charges $0.05 per GB. The figures below are an estimate from watch time; the exact count is in the Cloudflare dashboard."}
          </p>
          <dl className="mt-3 grid grid-cols-3 gap-2">
            <div className="rounded-2xl border border-line p-3"><dt className="text-[12px] text-muted">{fr ? "Envoyé ce mois" : "Sent this month"}</dt><dd className="text-[18px] font-bold tabular-nums">{num(gb, 1)} {fr ? "Go" : "GB"}</dd></div>
            <div className="rounded-2xl border border-line p-3"><dt className="text-[12px] text-muted">{fr ? "Heures regardées" : "Hours watched"}</dt><dd className="text-[18px] font-bold tabular-nums">{num(hours, 1)}</dd></div>
            <div className="rounded-2xl border border-line p-3"><dt className="text-[12px] text-muted">{fr ? "Directs lancés" : "Lives started"}</dt><dd className="text-[18px] font-bold tabular-nums">{num(Number(u.lives ?? 0))}</dd></div>
          </dl>
          {cap > 0 && (
            <div className="mt-3">
              <div className="h-2 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={share} aria-label={fr ? "Part du plafond mensuel utilisée" : "Share of the monthly ceiling used"}>
                <div className={`h-full rounded-full ${share >= 90 ? "bg-orange" : "bg-green"}`} style={{ width: `${share}%` }} />
              </div>
              <p className="mt-1 text-[12px] text-muted">{fr ? `${share} % du plafond de ${num(cap)} Go` : `${share}% of the ${num(cap)} GB ceiling`}</p>
            </div>
          )}
        </>
      )}

      <div className="mt-4">
        <LiveLimitsForm initial={settings.live_limits} disabled={!owner} lang={lang} />
      </div>

      <h3 className="mt-6 text-[15px] font-bold">{fr ? `En direct maintenant (${rows.length})` : `Live now (${rows.length})`}</h3>
      {rows.length === 0 ? (
        <p className="mt-1 text-[14px] text-muted">{fr ? "Personne n'est en direct." : "Nobody is live."}</p>
      ) : (
        <ul className="mt-2 divide-y divide-line">
          {rows.map((r) => {
            const p = by.get(r.author_id);
            return (
              <li key={r.id} className="flex items-center gap-3 py-2.5">
                <Avatar src={p?.avatar_url ?? null} name={p?.display_name ?? "?"} size={40} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-semibold">{p?.display_name ?? "?"}</p>
                  <p className="truncate text-[13px] text-muted">
                    {fr ? `${num(r.viewers_now)} spectateur${r.viewers_now > 1 ? "s" : ""} · ${liveLength({ started_at: r.started_at, ended_at: null })}` : `${num(r.viewers_now)} viewer${r.viewers_now === 1 ? "" : "s"} · ${liveLength({ started_at: r.started_at, ended_at: null })}`}
                  </p>
                </div>
                {r.post_id && <Link href={`/direct/${r.post_id}`} className="btn-ghost btn-sm">{fr ? "Regarder" : "Watch"}</Link>}
                <StopLive liveId={r.id} name={p?.display_name ?? ""} lang={lang} />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
