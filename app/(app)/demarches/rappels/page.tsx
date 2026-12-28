import type { Metadata } from "next";
import { getLang } from "@/lib/lang";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ReminderDelete, ReminderForm } from "@/app/components/everyday-forms";
import { PageHeader } from "@/app/components/shell/shell";
import { DOC_LABEL, daysUntil, type DocumentReminder } from "@/lib/everyday";
import { formatDate } from "@/lib/i18n";
import { createClient, getViewer } from "@/lib/supabase/server";
import { must } from "@/lib/must-read";

// The browser tab says the page's name in the reader's language.
export async function generateMetadata(): Promise<Metadata> {
  const fr = (await getLang()) === "fr";
  return { title: fr ? "Mes rappels" : "My reminders" };
}

/** Expiry dates of the member's documents; a notification comes 90, 30 and 7 days before, and on the day. */
export default async function RemindersPage() {
  const viewer = await getViewer();
  if (!viewer) redirect("/connexion?stale=1&next=/demarches/rappels");
  const lang = viewer.lang;
  const fr = lang === "fr";
  const supabase = await createClient();
  const { data } = must(await supabase.from("document_reminders").select("*").eq("user_id", viewer.id).order("expires_on"), "reminders");
  const rows = (data ?? []) as DocumentReminder[];

  return (
    <>
      <PageHeader title={fr ? "Mes rappels" : "My reminders"} back="/demarches" />
      <section className="border-b border-line px-4 py-4">
        <p className="text-[14px] leading-relaxed text-muted">
          {fr ? "Notez la date d'expiration de vos papiers. POLITIQUE vous prévient 3 mois, 1 mois et 1 semaine avant, puis le jour même, avec la démarche à suivre. Ces dates ne sont visibles que par vous." : "Note when your documents expire. POLITIQUE reminds you 3 months, 1 month and 1 week before, then on the day, with the procedure to follow. Only you can see these dates."}
        </p>
        <div className="mt-4"><ReminderForm lang={lang} /></div>
      </section>
      {rows.length === 0 ? (
        <p className="px-4 py-8 text-center text-[14px] text-muted">{fr ? "Aucun rappel pour l'instant." : "No reminder yet."}</p>
      ) : (
        <ul className="divide-y divide-line border-b border-line">
          {rows.map((r) => {
            const d = daysUntil(r.expires_on);
            const doc = DOC_LABEL[r.doc_type] ?? DOC_LABEL.autre;
            const tone = d < 0 ? "bg-red-500/10 text-red-600 dark:text-red-400" : d <= 30 ? "bg-orange/10 text-orange" : d <= 90 ? "bg-orange/5 text-orange" : "bg-green/10 text-green-deep";
            const when = d < 0 ? (fr ? `Expiré depuis ${-d} j` : `Expired ${-d} d ago`) : d === 0 ? (fr ? "Expire aujourd'hui" : "Expires today") : fr ? `Dans ${d} j` : `In ${d} d`;
            return (
              <li key={r.id} className="flex items-center gap-3 px-4 py-3.5">
                <span className={`flex-none rounded-full px-2.5 py-1 text-[12px] font-bold tabular-nums ${tone}`}>{when}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-bold leading-snug">{doc[lang]}{r.label ? ` · ${r.label}` : ""}</span>
                  <span className="block text-[13px] text-muted">
                    {fr ? "Expire le" : "Expires on"} {formatDate(r.expires_on, lang)}
                    {doc.demarche && <> · <Link href={`/demarches/${doc.demarche}`} className="font-semibold text-green-deep hover:underline">{fr ? "Comment le renouveler" : "How to renew"}</Link></>}
                  </span>
                </span>
                <ReminderDelete id={r.id} lang={lang} />
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
