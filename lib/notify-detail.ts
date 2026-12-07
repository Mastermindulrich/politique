/**
 * What a notification is about, when its row only points at another row (ref_id): the alert's
 * title, the document that expires, this week's pharmacies, the month's prices, a job offer, a
 * public question... Shared by the push sender (service client) and the Notifications page (the
 * member's own client), so the phone and the list say the same thing.
 */
import { communeById } from "@/lib/ci-geo";
import { DOC_LABEL, OPPORTUNITY_LABEL, REPORT_STATUS, daysUntil, type DocType, type OpportunityKind } from "@/lib/everyday";
import type { Lang, NotifType } from "@/lib/notify";
import type { Db } from "@/lib/supabase/schema";

export type Detail = {
  text: (l: Lang) => string;
  title?: (l: Lang) => string;
  href?: string;
  /** Without message previews: the text that does not quote a private message. */
  private?: (l: Lang) => string;
};
type Row = { type: NotifType; ref_id: string | null };

const fcfa = (n: number, l: Lang) => `${Number(n).toLocaleString(l === "fr" ? "fr-FR" : "en-GB").replace(/ /g, " ")} F`;
const dayMonth = (iso: string, l: Lang) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(l === "fr" ? "fr-FR" : "en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const monthName = (iso: string, l: Lang) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(l === "fr" ? "fr-FR" : "en-GB", { month: "long", timeZone: "UTC" });
const SHORT: Record<string, { fr: string; en: string }> = {
  super: { fr: "Super", en: "Petrol" },
  gasoil: { fr: "Gasoil", en: "Diesel" },
  petrole: { fr: "Pétrole", en: "Kerosene" },
  butane_6: { fr: "Gaz 6 kg", en: "Gas 6 kg" },
  butane_12: { fr: "Gaz 12,5 kg", en: "Gas 12.5 kg" },
};

export async function loadDetails(db: Db, rows: Row[]): Promise<Map<string, Detail>> {
  const refs = (t: NotifType) => Array.from(new Set(rows.filter((r) => r.type === t && r.ref_id).map((r) => r.ref_id as string)));
  const none = Promise.resolve({ data: [] as unknown[] });
  const ids = {
    alert: refs("alert"),
    reminder: refs("reminder"),
    report: refs("report_update"),
    pharmacy: refs("pharmacy"),
    price: refs("price"),
    job: Array.from(new Set([...refs("opportunity"), ...refs("job_application"), ...refs("application_update")])),
    question: refs("interpellation_new"),
    idea: refs("proposition_new"),
    surgery: refs("permanence"),
    reaction: refs("message_reaction"),
  };
  const [alerts, reminders, reports, pharmacies, prices, jobs, questions, ideas, surgeries, reacted] = await Promise.all([
    ids.alert.length ? db.from("commune_alerts").select("id, title, commune_id").in("id", ids.alert) : none,
    ids.reminder.length ? db.from("document_reminders").select("id, doc_type, label, expires_on").in("id", ids.reminder) : none,
    ids.report.length ? db.from("propositions").select("id, title, status, kind").in("id", ids.report) : none,
    ids.pharmacy.length ? db.from("pharmacies_garde").select("id, commune_id, starts_on, ends_on").in("id", ids.pharmacy) : none,
    ids.price.length ? db.from("price_notices").select("id, valid_from").in("id", ids.price) : none,
    ids.job.length ? db.from("opportunities").select("id, kind, title, organisation, commune_id, deadline").in("id", ids.job) : none,
    ids.question.length ? db.from("interpellations").select("id, title").in("id", ids.question) : none,
    ids.idea.length ? db.from("propositions").select("id, title, kind, commune_id").in("id", ids.idea) : none,
    ids.surgery.length ? db.from("permanences").select("id, title, starts_at, official_id").in("id", ids.surgery) : none,
    ids.reaction.length ? db.from("messages").select("id, conversation_id, text").in("id", ids.reaction) : none,
  ]);
  const out = new Map<string, Detail>();

  for (const a of (alerts.data ?? []) as { id: string; title: string; commune_id: number | null }[]) {
    out.set(a.id, { text: () => a.title, href: a.commune_id ? `/ma-commune/alertes?commune=${a.commune_id}` : undefined });
  }
  for (const r of (reminders.data ?? []) as { id: string; doc_type: DocType; label: string | null; expires_on: string }[]) {
    out.set(r.id, {
      text: (l) => {
        const d = daysUntil(r.expires_on);
        const doc = (DOC_LABEL[r.doc_type] ?? DOC_LABEL.autre)[l] + (r.label ? ` (${r.label})` : "");
        if (d < 0) return l === "fr" ? `${doc} : expiré.` : `${doc}: expired.`;
        if (d === 0) return l === "fr" ? `${doc} : expire aujourd'hui.` : `${doc}: expires today.`;
        return l === "fr" ? `${doc} : expire dans ${d} jours.` : `${doc}: expires in ${d} days.`;
      },
    });
  }
  for (const p of (reports.data ?? []) as { id: string; title: string; status: keyof typeof REPORT_STATUS; kind: string }[]) {
    out.set(p.id, { text: (l) => `${p.title}${l === "fr" ? " : " : ": "}${(REPORT_STATUS[p.status] ?? REPORT_STATUS.nouvelle)[l]}`, href: p.kind === "signalement" ? "/idees?type=signalement" : "/idees" });
  }

  // Pharmacies: how many are on duty this week in that commune, and until when.
  const ph = (pharmacies.data ?? []) as { id: string; commune_id: number | null; starts_on: string; ends_on: string }[];
  const counts = new Map<string, number>();
  await Promise.all(
    Array.from(new Set(ph.map((p) => `${p.commune_id}|${p.ends_on}`))).map(async (k) => {
      const [cid, ends] = k.split("|");
      if (cid === "null") return;
      const { count } = await db.from("pharmacies_garde").select("id", { count: "exact", head: true }).eq("commune_id", Number(cid)).eq("ends_on", ends);
      counts.set(k, count ?? 0);
    }),
  );
  for (const p of ph) {
    const name = p.commune_id ? communeById.get(p.commune_id)?.name : null;
    const n = counts.get(`${p.commune_id}|${p.ends_on}`) ?? 0;
    out.set(p.id, {
      title: (l) => (name ? (l === "fr" ? `Pharmacies de garde à ${name}` : `On-duty pharmacies in ${name}`) : l === "fr" ? "Pharmacies de garde de la semaine" : "This week's on-duty pharmacies"),
      text: (l) =>
        l === "fr"
          ? `${n > 1 ? `${n} pharmacies sont de garde` : "La liste de la semaine est disponible"} jusqu'au ${dayMonth(p.ends_on, l)}, 8 h. Touchez pour les numéros.`
          : `${n > 1 ? `${n} pharmacies are on duty` : "This week's list is out"} until ${dayMonth(p.ends_on, l)}, 8 AM. Tap for the numbers.`,
      href: p.commune_id ? `/ma-commune/pharmacies?commune=${p.commune_id}` : "/ma-commune/pharmacies",
    });
  }

  // Prices: the month's list against the month before, in one line.
  const pr = (prices.data ?? []) as { id: string; valid_from: string }[];
  if (pr.length) {
    const months = Array.from(new Set(pr.map((p) => p.valid_from)));
    const { data: all } = await db.from("price_notices").select("product, price_fcfa, valid_from").lte("valid_from", months.sort().at(-1)!).order("valid_from", { ascending: false }).limit(200);
    const list = (all ?? []) as { product: string; price_fcfa: number; valid_from: string }[];
    for (const month of months) {
      const now = list.filter((x) => x.valid_from === month);
      const parts = now.map((x) => {
        const before = list.find((y) => y.product === x.product && y.valid_from < month);
        const diff = before ? Number(x.price_fcfa) - Number(before.price_fcfa) : 0;
        return { x, diff };
      });
      const changed = parts.some((p) => p.diff !== 0);
      const line = (l: Lang) =>
        parts
          .map(({ x, diff }) => `${SHORT[x.product]?.[l] ?? x.product} ${fcfa(x.price_fcfa, l)}${diff ? ` (${diff > 0 ? "+" : "−"}${fcfa(Math.abs(diff), l)})` : ""}`)
          .join(" · ");
      for (const p of pr.filter((y) => y.valid_from === month)) {
        out.set(p.id, {
          title: (l) =>
            changed
              ? l === "fr" ? `Les prix changent en ${monthName(month, l)}` : `Prices change in ${monthName(month, l)}`
              : l === "fr" ? `Prix inchangés en ${monthName(month, l)}` : `Prices unchanged in ${monthName(month, l)}`,
          text: line,
        });
      }
    }
  }

  for (const j of (jobs.data ?? []) as { id: string; kind: OpportunityKind; title: string; organisation: string; commune_id: number | null; deadline: string | null }[]) {
    const where = j.commune_id ? communeById.get(j.commune_id)?.name : null;
    out.set(j.id, {
      title: (l) => `${(OPPORTUNITY_LABEL[j.kind] ?? OPPORTUNITY_LABEL.emploi)[l]}${where ? ` · ${where}` : ""}`,
      text: (l) => `${j.title} · ${j.organisation}${j.deadline ? (l === "fr" ? ` · jusqu'au ${dayMonth(j.deadline, l)}` : ` · until ${dayMonth(j.deadline, l)}`) : ""}`,
      href: `/demarches/emplois/${j.id}`,
    });
  }
  for (const q of (questions.data ?? []) as { id: string; title: string }[]) out.set(q.id, { text: () => `« ${q.title} »`, href: `/interpellations/${q.id}` });
  for (const i of (ideas.data ?? []) as { id: string; title: string; kind: string; commune_id: number }[]) {
    out.set(i.id, {
      text: (l) => `${i.kind === "signalement" ? (l === "fr" ? "Signalement" : "Report") : l === "fr" ? "Idée" : "Idea"} : ${i.title}`,
      href: `/idees?commune=${i.commune_id}${i.kind === "signalement" ? "&type=signalement" : ""}`,
    });
  }
  for (const s of (surgeries.data ?? []) as { id: string; title: string; starts_at: string; official_id: string }[]) {
    out.set(s.id, {
      text: (l) => `${s.title} · ${new Date(s.starts_at).toLocaleString(l === "fr" ? "fr-FR" : "en-GB", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Abidjan" })}`,
      href: `/elus/${s.official_id}`,
    });
  }

  // Reactions: which emoji, on which message (the reactor is the notification's actor).
  const msgs = (reacted.data ?? []) as { id: string; conversation_id: string; text: string | null }[];
  if (msgs.length) {
    const { data: rx } = await db.from("message_reactions").select("message_id, user_id, emoji").in("message_id", msgs.map((m) => m.id));
    for (const m of msgs) {
      const emoji = ((rx ?? []) as { message_id: string; emoji: string }[]).find((r) => r.message_id === m.id)?.emoji ?? "";
      const said = (m.text ?? "").replace(/\s+/g, " ").trim();
      out.set(m.id, {
        text: (l) => `${emoji}${said ? (l === "fr" ? ` : « ${said.slice(0, 80)} »` : `: “${said.slice(0, 80)}”`) : ""}`.trim(),
        href: `/messages/${m.conversation_id}`,
        private: () => emoji,
      });
    }
  }
  return out;
}
