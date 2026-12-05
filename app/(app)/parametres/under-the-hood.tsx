import Link from "next/link";
import { Group, GroupNote, GroupTitle, InfoRow, PanelIntro, StatusChip } from "./ui";

/** What my_visibility_report() returns (0020_feed_controls.sql). */
export type VisibilityReport = {
  suspended_until: string | null;
  verified: boolean | null;
  labels: { post_id: string; excerpt: string; label: string; note: string | null; source_url: string | null; created_at: string; by: "moderation" | "media" }[];
  hidden_posts: { post_id: string; excerpt: string; created_at: string; reason: string | null }[];
  actions: { action: string; reason: string | null; created_at: string; expires_at: string | null }[];
  reports_90d: { open: number; actioned: number; dismissed: number };
} | null;

type Lang = "fr" | "en";

const LABELS: Record<string, [string, string]> = {
  contexte: ["Contexte ajouté", "Context added"],
  contestee: ["Contestée", "Disputed"],
  fausse: ["Fausse information", "False information"],
  satire: ["Satire", "Satire"],
  officiel: ["Source officielle", "Official source"],
};
const ACTIONS: Record<string, [string, string]> = {
  hide_post: ["Publication masquée", "Post hidden"],
  delete_post: ["Publication supprimée", "Post removed"],
  warn: ["Avertissement", "Warning"],
  suspend: ["Suspension", "Suspension"],
  ban: ["Compte banni", "Account banned"],
  unban: ["Compte rétabli", "Account restored"],
  unverify: ["Badge retiré", "Badge removed"],
  label: ["Étiquette ajoutée", "Label added"],
  dismiss: ["Signalement classé", "Report dismissed"],
};

/**
 * "Sous le capot": everything that limits how far your own account and posts travel, and why.
 * Modelled on X's "Under the Hood" (github.com/xai-org/x-algorithm, Apache-2.0). It never names
 * who reported you or which moderator acted.
 */
export function UnderTheHood({ lang, report }: { lang: Lang; report: VisibilityReport }) {
  const fr = lang === "fr";
  const i = fr ? 0 : 1;
  const date = (d: string) => new Date(d).toLocaleDateString(fr ? "fr-FR" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
  if (!report) return <PanelIntro>{fr ? "Rapport indisponible pour le moment." : "Report unavailable right now."}</PanelIntro>;

  const clear = !report.suspended_until && !report.labels.length && !report.hidden_posts.length && !report.actions.length;
  const r = report.reports_90d;

  return (
    <div className="pb-8">
      <PanelIntro>
        {fr
          ? "Ce qui peut limiter la portée de votre compte et de vos publications, et pourquoi. Vous voyez ici exactement ce que voit l'équipe de modération."
          : "What can limit how far your account and posts travel, and why. You see exactly what the moderation team sees."}
      </PanelIntro>

      <div className="px-4 pt-3">
        {clear ? (
          <p className="flex items-center gap-2 rounded-2xl bg-green-soft px-4 py-3.5 text-[14px] font-semibold text-green-deep">
            {fr ? "Aucune limite : vos publications peuvent apparaître dans « Pour vous » pour tout le monde." : "No limits: your posts can appear in everyone's “For you”."}
          </p>
        ) : (
          <p className="rounded-2xl bg-orange-soft px-4 py-3.5 text-[14px] font-semibold text-orange">
            {fr ? "Certaines limites s'appliquent. Le détail est ci-dessous." : "Some limits apply. Details below."}
          </p>
        )}
      </div>

      <GroupTitle>{fr ? "Votre compte" : "Your account"}</GroupTitle>
      <Group>
        <InfoRow
          title={fr ? "État du compte" : "Account status"}
          value={report.suspended_until ? <StatusChip tone="orange">{fr ? `Suspendu jusqu'au ${date(report.suspended_until)}` : `Suspended until ${date(report.suspended_until)}`}</StatusChip> : <StatusChip tone="green">{fr ? "Actif" : "Active"}</StatusChip>}
        />
        <InfoRow
          title={fr ? "Signalements reçus (90 jours)" : "Reports received (90 days)"}
          help={fr ? `${r.open} en attente · ${r.actioned} retenus · ${r.dismissed} classés` : `${r.open} pending · ${r.actioned} upheld · ${r.dismissed} dismissed`}
          value={String(r.open + r.actioned + r.dismissed)}
        />
      </Group>
      <GroupNote>
        {fr
          ? "Un signalement seul ne réduit jamais votre portée. Seule une décision de l'équipe de modération le peut, et elle apparaît ici."
          : "A report alone never lowers your reach. Only a moderation decision can, and it shows here."}
      </GroupNote>

      {report.actions.length > 0 && (
        <>
          <GroupTitle>{fr ? "Décisions de modération" : "Moderation decisions"}</GroupTitle>
          <Group>
            {report.actions.map((a, k) => (
              <InfoRow
                key={k}
                title={ACTIONS[a.action]?.[i] ?? a.action}
                help={[a.reason, date(a.created_at), a.expires_at ? (fr ? `jusqu'au ${date(a.expires_at)}` : `until ${date(a.expires_at)}`) : null].filter(Boolean).join(" · ")}
              />
            ))}
          </Group>
        </>
      )}

      {report.hidden_posts.length > 0 && (
        <>
          <GroupTitle>{fr ? "Publications masquées" : "Hidden posts"}</GroupTitle>
          <Group>
            {report.hidden_posts.map((p) => (
              <Link key={p.post_id} href={`/p/${p.post_id}`} className="tap-row block px-4 py-3">
                <span className="block truncate text-[15px] font-semibold">{p.excerpt || (fr ? "(sans texte)" : "(no text)")}</span>
                <span className="mt-0.5 block text-[13px] text-muted">{[p.reason, date(p.created_at)].filter(Boolean).join(" · ")}</span>
              </Link>
            ))}
          </Group>
        </>
      )}

      {report.labels.length > 0 && (
        <>
          <GroupTitle>{fr ? "Étiquettes sur vos publications" : "Labels on your posts"}</GroupTitle>
          <Group>
            {report.labels.map((l, k) => (
              <Link key={k} href={`/p/${l.post_id}`} className="tap-row block px-4 py-3">
                <span className="flex items-center gap-2">
                  <StatusChip tone={l.label === "fausse" ? "orange" : l.label === "officiel" ? "green" : "muted"}>{LABELS[l.label]?.[i] ?? l.label}</StatusChip>
                  <span className="text-[12px] text-muted">{l.by === "moderation" ? (fr ? "par la modération" : "by moderators") : fr ? "par un média vérifié" : "by a verified media"}</span>
                </span>
                <span className="mt-1 block truncate text-[14px]">{l.excerpt}</span>
                {l.note && <span className="mt-0.5 block text-[13px] text-muted">{l.note}</span>}
              </Link>
            ))}
          </Group>
        </>
      )}

      <GroupTitle>{fr ? "Comment « Pour vous » choisit" : "How “For you” chooses"}</GroupTitle>
      <Group>
        <div className="space-y-2 px-4 py-3.5 text-[14px] leading-relaxed text-muted">
          <p>{fr ? "Les réponses et citations comptent plus que les « j'aime ». Les comptes que vous suivez et vos élus passent devant." : "Replies and quotes count more than likes. Accounts you follow and your officials come first."}</p>
          <p>{fr ? "Un même compte ne peut pas remplir votre fil. Les nouveaux venus reçoivent un coup de pouce pendant leurs premières heures." : "One account can't fill your feed. Newcomers get a boost in their first hours."}</p>
          <p>{fr ? "« Pas intéressé », masquer, bloquer et vos mots masqués ne changent que votre fil, jamais celui des autres." : "“Not interested”, mute, block and your muted words only change your own feed, never anyone else's."}</p>
          <p>{fr ? "Inspiré des règles publiées par X pour son fil « For You »." : "Inspired by the rules X published for its For You feed."}</p>
        </div>
      </Group>
    </div>
  );
}
