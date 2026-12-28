import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getLang } from "@/lib/lang";
import { Shell } from "../components/shell/shell";
import { PrefsSync } from "../components/shell/prefs-sync";
import { getSelfViewer, getViewer, getViewerPrivate, staleActing, supabaseConfigured } from "@/lib/supabase/server";
import { ActingBar, ForgetActing } from "../components/shell/accounts";
import { t as dict } from "@/lib/i18n";
import { allowed, getSettings } from "@/lib/settings";
import { callsConfigured, inboxTopic } from "@/lib/calls";
import { CallProvider } from "../components/call/call-provider-lazy";
import { AppSetup } from "../components/shell/app-setup";
import { AgeCheck } from "../components/shell/age-check";
import { Guides } from "../components/guide/guides";
import { ActivityPing } from "../components/shell/activity-ping";
import { OutboxSender } from "../components/shell/outbox-sender";
import { DebugConsole } from "../components/shell/debug-console";
import { WebVitals } from "../components/shell/web-vitals";
import { isTeen } from "@/lib/age";
import { ProtectedFlag } from "../components/shell/protected-flag";
import { LivesFlag } from "../components/live/lives-flag";
import { livesConfigured } from "@/lib/live";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // One database trip for the member and their voting place; the switches come from the server cache.
  const [viewer, priv, settings, stale] = await Promise.all([getViewer(), getViewerPrivate(), getSettings(), staleActing()]);
  // Working for an office account (lib/office-acting.ts): the member behind it.
  const acting = viewer?.acting ?? null;
  const self = acting ? await getSelfViewer() : viewer;
  // Every person must say where they vote before using the app. Institution and media
  // accounts (such as the platform's editorial account) don't vote anywhere.
  if (viewer && !priv?.vote_region_id && viewer.account_type !== "institution" && viewer.account_type !== "media") redirect("/bienvenue");
  // The birth date, for accounts that have not given it (0036); an account closed for being under 16
  // finds the way out (support, deletion) on the same page.
  if (viewer && !acting && (priv?.needs_birth_date || priv?.underage)) redirect("/bienvenue");
  // Everyone has a real name: accounts that joined without one are asked for it first.
  if (viewer?.needs_name) redirect("/bienvenue");
  if (!supabaseConfigured) {
    const t = dict("fr");
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <span className="flag" aria-hidden="true"><span /><span /><span /></span>
        <p className="text-[15px] text-muted">{t.auth.notConfigured}</p>
      </div>
    );
  }
  const lang = viewer?.lang ?? (await getLang());
  // A conversation's bubble on Android (lib/native.ts, inBubble) is the app's page for that one
  // conversation: no calls from it, no first-launch screen, no tour.
  const bubble = /PolitiqueBubble\//.test((await headers()).get("user-agent") ?? "");
  const staff = Boolean(viewer?.is_admin || viewer?.is_owner);
  if (settings.maintenance && !staff) {
    return (
      <div className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
        <span className="flag" aria-hidden="true"><span /><span /><span /></span>
        <h1 className="font-display text-[24px] font-bold">{lang === "fr" ? "POLITIQUE revient très vite" : "POLITIQUE will be back shortly"}</h1>
        <p className="text-[15px] text-muted">
          {lang === "fr" ? "Le site est en maintenance pendant quelques instants. Merci de votre patience." : "The site is briefly down for maintenance. Thank you for your patience."}
        </p>
      </div>
    );
  }
  // Tell members plainly when the owner has paused something, instead of letting actions fail silently.
  const names: Record<string, [string, string]> = {
    posting: ["les publications", "posting"], interactions: ["les réactions et abonnements", "likes and follows"],
    messages: ["les messages privés", "direct messages"], interpellations: ["les interpellations", "questions to officials"],
    promises: ["les promesses", "promises"], ideas: ["la boîte à idées", "the idea box"], barometer: ["le baromètre", "the barometer"],
    media_uploads: ["l'envoi de photos et vidéos", "photo and video uploads"], verification_requests: ["les demandes de certification", "verification requests"],
    lives: ["les directs vidéo", "live video"],
  };
  const paused = viewer && !staff ? Object.keys(names).filter((k) => !settings[k as keyof typeof settings]).map((k) => names[k][lang === "fr" ? 0 : 1]) : [];
  const a = settings.announcement;
  const text = (lang === "en" && a.en) || a.fr;
  return (
    <>
      {settings.maintenance && staff && (
        <p role="status" className="bg-orange px-4 py-2 text-center text-[13px] font-semibold text-white">
          {lang === "fr" ? "Mode maintenance actif : seule l'équipe voit le site." : "Maintenance mode is on: only staff can see the site."}
        </p>
      )}
      {text && (
        <p role="status" className={`px-4 py-2 text-center text-[14px] font-medium ${a.tone === "warning" ? "bg-orange-soft text-orange" : "bg-green-soft text-green-deep"}`}>{text}</p>
      )}
      {paused.length > 0 && (
        <p role="status" className="bg-paper px-4 py-2 text-center text-[13px] text-muted">
          {lang === "fr" ? "Momentanément suspendu : " : "Temporarily paused: "}{paused.join(", ")}.
        </p>
      )}
      {stale && <ForgetActing />}
      {acting && <ActingBar acting={acting} lang={lang} name={viewer!.display_name} />}
      {viewer && <PrefsSync theme={viewer.theme} lang={viewer.lang} />}
      <WebVitals />
      {viewer ? (
        <CallProvider viewerId={viewer.id} me={{ id: viewer.id, display_name: viewer.display_name, handle: viewer.handle, avatar_url: viewer.avatar_url }} inbox={inboxTopic(viewer.id)} enabled={!bubble && !acting && callsConfigured() && allowed(settings, "messages", staff)} lang={lang}>
          {/* Calls and lives are the person's own: not while working for an office account. */}
          <LivesFlag on={!acting && !isTeen(priv) && livesConfigured() && allowed(settings, "lives", staff) && allowed(settings, "posting", staff)}>
            <ProtectedFlag on={Boolean(viewer.protected)}><Shell viewer={viewer} lang={lang}>{children}</Shell></ProtectedFlag>
          </LivesFlag>
          {!bubble && <AppSetup viewerId={viewer.id} lang={lang} />}
          {!bubble && <AgeCheck viewerId={viewer.id} />}
          {!bubble && <Guides key={`${self?.id ?? viewer.id}:${acting?.officialId ?? ""}`} lang={lang} name={(self ?? viewer).display_name.trim().split(/\s+/)[0] ?? ""} account={(self ?? viewer).id} createdAt={(self ?? viewer).created_at ?? null} acting={acting} />}
          <ActivityPing />
          <OutboxSender viewerId={viewer.id} />
          <DebugConsole owner={Boolean(viewer.is_owner)} />
        </CallProvider>
      ) : (
        <Shell viewer={viewer} lang={lang}>{children}</Shell>
      )}
    </>
  );
}
