"use client";

import { shareLink } from "@/lib/native-media";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { communes, placeName } from "@/lib/ci-geo";
import { APPLICATION_LABEL, contractLabel, JOB_REPORT_LABEL, JOB_REPORT_REASONS, OPPORTUNITY_KINDS, OPPORTUNITY_LABEL, type ApplicationStatus, type JobReportReason } from "@/lib/everyday";
import { publishOpportunity } from "@/lib/everyday-actions";
import { haptic } from "@/lib/haptics";
import { applyToOpportunity, cvLink, reportOpportunity, saveOpportunity, setApplicationStatus, setOpportunityOpen, withdrawApplication } from "@/lib/jobs-actions";
import { joinHref } from "@/lib/join";
import { useServerValue } from "@/lib/server-value";
import { useSafeTransition } from "@/lib/safe-transition";
import { browserClient } from "@/lib/supabase/lazy";
import { I } from "./ui/icons";
import { ActionSheet } from "./ui/sheet";
import { SendToChatSheet } from "./share/send-to-chat";

type Lang = "fr" | "en";
const CV_TYPES = ["application/pdf", "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "image/jpeg", "image/png"];
const CV_MAX = 5 * 1024 * 1024;

/** Keeps an offer for later. The mark changes at once and goes back if the save fails. */
export function SaveJob({ id, saved, signedIn, lang, wide = false }: { id: string; saved: boolean; signedIn: boolean; lang: Lang; wide?: boolean }) {
  const router = useRouter();
  const [on, setOn] = useServerValue(saved);
  const [pending, start] = useSafeTransition();
  const fr = lang === "fr";
  const label = on ? (fr ? "Enregistrée" : "Saved") : fr ? "Enregistrer" : "Save";
  const toggle = () => {
    if (!signedIn) return router.push(joinHref());
    const next = !on;
    setOn(next);
    haptic(next ? "medium" : "light");
    start(async () => {
      const r = await saveOpportunity(id, next);
      if (!r.ok) setOn(!next);
    });
  };
  if (wide) {
    return (
      <button type="button" onClick={toggle} disabled={pending} aria-pressed={on} className="btn-ghost h-11 flex-1">
        <I.bookmark className={`h-[18px] w-[18px] ${on ? "fill-current text-green-deep" : ""}`} />{label}
      </button>
    );
  }
  return (
    <button type="button" onClick={toggle} disabled={pending} aria-pressed={on} aria-label={on ? (fr ? "Retirer des offres enregistrées" : "Remove from saved") : fr ? "Enregistrer l'offre" : "Save the offer"} className="tap flex h-11 w-11 items-center justify-center rounded-full text-muted">
      <I.bookmark className={`h-5 w-5 ${on ? "fill-current text-green-deep" : ""}`} />
    </button>
  );
}

/**
 * Sends the offer to someone. A signed-in member picks first: one of their chats (WhatsApp style,
 * app/components/share/send-to-chat.tsx), or anywhere else through the phone's share sheet.
 */
export function ShareJob({ id, title, lang, signedIn = false }: { id: string; title: string; lang: Lang; signedIn?: boolean }) {
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState(false);
  const [toChat, setToChat] = useState(false);
  const fr = lang === "fr";
  const elsewhere = async () => {
    const url = `${location.origin}/demarches/emplois/${id}`;
    haptic("light");
    if ((await shareLink({ url, title })) !== "none") return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* no clipboard: nothing to say */ }
  };
  return (
    <>
      <button type="button" onClick={() => (signedIn ? setMenu(true) : void elsewhere())} className="btn-ghost h-11 flex-1">
        <I.share className="h-[18px] w-[18px]" />{copied ? (fr ? "Lien copié" : "Link copied") : fr ? "Partager" : "Share"}
      </button>
      {signedIn && (
        <ActionSheet
          open={menu}
          onClose={() => setMenu(false)}
          cancel={fr ? "Annuler" : "Cancel"}
          actions={[
            { label: fr ? "Envoyer dans une discussion" : "Send to a chat", onSelect: () => setToChat(true), icon: <I.send className="h-[18px] w-[18px]" /> },
            { label: fr ? "Partager via…" : "Share via…", onSelect: () => void elsewhere(), icon: <I.share className="h-[18px] w-[18px]" /> },
          ]}
        />
      )}
      {toChat && <SendToChatSheet lang={lang} shared={{ text: `${location.origin}/demarches/emplois/${id}`, title }} onClose={() => setToChat(false)} />}
    </>
  );
}

const APPLY_ERRORS: Record<string, { fr: string; en: string }> = {
  phone: { fr: "Confirmez d'abord votre numéro de téléphone.", en: "Confirm your phone number first." },
  closed: { fr: "Cette offre ne prend plus de candidatures.", en: "This offer no longer takes applications." },
  twice: { fr: "Vous avez déjà postulé à cette offre.", en: "You already applied to this offer." },
  file: { fr: "Le fichier doit être un PDF, un document Word ou une photo, de 5 Mo au plus.", en: "The file must be a PDF, a Word document or a photo, 5 MB at most." },
  upload: { fr: "Le CV n'a pas pu être envoyé. Vérifiez votre connexion et réessayez.", en: "The CV could not be sent. Check your connection and try again." },
  failed: { fr: "La candidature n'est pas partie. Réessayez.", en: "The application was not sent. Try again." },
};

/**
 * Applying here: a few words, a number to be called back on, a CV. The CV goes to a private folder
 * only the applicant and this employer can open. What was typed stays if the sending fails.
 */
export function ApplyForm({ id, organisation, userId, phone, lang }: { id: string; organisation: string; userId: string; phone: string | null; lang: Lang }) {
  const fr = lang === "fr";
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [tel, setTel] = useState(phone ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();
  const input = useRef<HTMLInputElement>(null);

  if (!open) {
    return (
      <button type="button" className="btn-primary h-12 w-full text-[16px]" onClick={() => { haptic("light"); setOpen(true); }}>
        {fr ? "Postuler ici" : "Apply here"}
      </button>
    );
  }
  const pick = (f: File | null) => {
    if (f && (!CV_TYPES.includes(f.type) || f.size > CV_MAX)) return setError("file");
    setError(null);
    setFile(f);
  };
  const send = () =>
    start(async () => {
      setError(null);
      let cvPath: string | undefined;
      if (file) {
        const ext = (file.name.split(".").pop() || "pdf").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) || "pdf";
        cvPath = `${userId}/${id}-${Date.now()}.${ext}`;
        const { error: up } = await (await browserClient()).storage.from("politique-cv").upload(cvPath, file, { contentType: file.type, upsert: false });
        if (up) return setError("upload");
      }
      const r = await applyToOpportunity({ id, message, phone: tel, cvPath, cvName: file?.name.slice(0, 200) });
      if (!r.ok) {
        if (cvPath) void browserClient().then((sb) => sb.storage.from("politique-cv").remove([cvPath]));
        return setError(APPLY_ERRORS[r.error] ? r.error : "failed");
      }
      haptic("success");
      router.refresh();
    });

  return (
    <form className="sheet-up card flex flex-col gap-3 p-4" onSubmit={(e) => { e.preventDefault(); send(); }}>
      <h3 className="font-display text-[17px] font-bold">{fr ? "Votre candidature" : "Your application"}</h3>
      <p className="-mt-1.5 text-[13px] leading-snug text-muted">{fr ? `Elle est envoyée à ${organisation}, et à personne d'autre.` : `It goes to ${organisation}, and no one else.`}</p>
      <label>
        <span className="label">{fr ? "Quelques mots sur vous" : "A few words about you"}</span>
        <textarea className="textarea min-h-[110px]" maxLength={3000} required minLength={20} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={fr ? "Votre expérience, ce qui vous intéresse dans ce poste, quand vous êtes disponible." : "Your experience, why this job, when you can start."} />
      </label>
      <label>
        <span className="label">{fr ? "Numéro où vous joindre" : "Number to reach you"}</span>
        <input className="input" type="tel" inputMode="tel" autoComplete="tel" maxLength={40} required value={tel} onChange={(e) => setTel(e.target.value)} />
      </label>
      <div>
        <span className="label">{fr ? "CV (facultatif)" : "CV (optional)"}</span>
        <input ref={input} type="file" accept=".pdf,.doc,.docx,image/jpeg,image/png" className="sr-only" tabIndex={-1} onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        {file ? (
          <p className="flex items-center gap-2 rounded-2xl border border-line px-3 py-2.5 text-[14px]">
            <I.file className="h-[18px] w-[18px] flex-none text-green-deep" />
            <span className="min-w-0 flex-1 truncate font-semibold">{file.name}</span>
            <button type="button" className="text-[13px] font-semibold text-orange" onClick={() => { setFile(null); if (input.current) input.current.value = ""; }}>{fr ? "Retirer" : "Remove"}</button>
          </p>
        ) : (
          <button type="button" className="btn-ghost h-11 w-full" onClick={() => input.current?.click()}><I.clip className="h-[18px] w-[18px]" />{fr ? "Joindre un CV (PDF, Word ou photo)" : "Attach a CV (PDF, Word or photo)"}</button>
        )}
      </div>
      {error && <p role="alert" className="text-[13.5px] font-medium text-orange">{APPLY_ERRORS[error][lang]}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-ghost h-11 flex-1" onClick={() => setOpen(false)}>{fr ? "Annuler" : "Cancel"}</button>
        <button type="submit" className="btn-primary h-11 flex-[2]" disabled={pending}>{pending ? (fr ? "Envoi…" : "Sending…") : fr ? "Envoyer ma candidature" : "Send my application"}</button>
      </div>
    </form>
  );
}

/** Takes an application back, after a second tap so a slip of the finger does nothing. */
export function WithdrawApplication({ id, lang }: { id: string; lang: Lang }) {
  const router = useRouter();
  const [sure, setSure] = useState(false);
  const [pending, start] = useSafeTransition();
  const fr = lang === "fr";
  return (
    <button type="button" disabled={pending} className="text-[13px] font-semibold text-orange disabled:opacity-50"
      onClick={() => (sure ? start(async () => { await withdrawApplication(id); router.refresh(); }) : setSure(true))}>
      {sure ? (fr ? "Touchez encore pour retirer" : "Tap again to withdraw") : fr ? "Retirer ma candidature" : "Withdraw my application"}
    </button>
  );
}

/** "A problem with this offer?": closed, asks for money, or wrong. One tap each, said back plainly. */
export function ReportJob({ id, reported, signedIn, lang }: { id: string; reported: JobReportReason | null; signedIn: boolean; lang: Lang }) {
  const router = useRouter();
  const fr = lang === "fr";
  const [open, setOpen] = useState(false);
  const [done, setDone] = useServerValue<JobReportReason | null>(reported);
  const [failed, setFailed] = useState(false);
  const [pending, start] = useSafeTransition();
  if (done) {
    return (
      <p className="flex items-start gap-2 text-[13.5px] leading-relaxed text-muted">
        <I.check className="mt-0.5 h-4 w-4 flex-none text-green-deep" />
        {fr ? `Merci. Vous avez signalé : « ${JOB_REPORT_LABEL[done].fr} ». Nous vérifions, et l'offre est retirée si d'autres membres le confirment.` : `Thank you. You reported: “${JOB_REPORT_LABEL[done].en}”. We check, and the offer is removed if other members confirm.`}
      </p>
    );
  }
  if (!open) {
    return (
      <button type="button" className="flex items-center gap-2 text-[14px] font-semibold text-muted" onClick={() => (signedIn ? setOpen(true) : router.push(joinHref()))}>
        <I.flag className="h-4 w-4" />{fr ? "Un problème avec cette offre ?" : "A problem with this offer?"}
      </button>
    );
  }
  const send = (reason: JobReportReason) =>
    start(async () => {
      setFailed(false);
      const r = await reportOpportunity({ id, reason });
      if (!r.ok) return setFailed(true);
      haptic("success");
      setDone(reason);
      router.refresh();
    });
  return (
    <div className="sheet-up">
      <p className="text-[14px] font-bold">{fr ? "Que se passe-t-il ?" : "What is wrong?"}</p>
      <ul className="mt-2 divide-y divide-line overflow-hidden rounded-2xl border border-line">
        {JOB_REPORT_REASONS.map((r) => (
          <li key={r}>
            <button type="button" disabled={pending} onClick={() => send(r)} className="tap-row block w-full px-3.5 py-3 text-left disabled:opacity-50">
              <span className="block text-[14.5px] font-semibold">{JOB_REPORT_LABEL[r][lang]}</span>
              <span className="block text-[13px] leading-snug text-muted">{JOB_REPORT_LABEL[r].help[lang]}</span>
            </button>
          </li>
        ))}
      </ul>
      {failed && <p role="alert" className="mt-2 text-[13px] font-medium text-orange">{fr ? "Le signalement n'est pas parti. Réessayez." : "The report was not sent. Try again."}</p>}
      <button type="button" className="mt-2 text-[13px] font-semibold text-muted" onClick={() => setOpen(false)}>{fr ? "Annuler" : "Cancel"}</button>
    </div>
  );
}

/** The employer closes the offer once the post is filled, or opens it again. */
export function ToggleOffer({ id, open, lang }: { id: string; open: boolean; lang: Lang }) {
  const router = useRouter();
  const [pending, start] = useSafeTransition();
  const fr = lang === "fr";
  return (
    <button type="button" disabled={pending} className="btn-ghost btn-sm" onClick={() => start(async () => { await setOpportunityOpen(id, !open); router.refresh(); })}>
      {open ? (fr ? "Fermer l'offre" : "Close the offer") : fr ? "Rouvrir l'offre" : "Reopen the offer"}
    </button>
  );
}

export type Applicant = { id: string; name: string; handle: string; message: string; phone: string | null; cvName: string | null; status: ApplicationStatus; at: string };
const NEXT: { status: ApplicationStatus; fr: string; en: string }[] = [
  { status: "shortlisted", fr: "Retenir", en: "Shortlist" },
  { status: "declined", fr: "Ne pas retenir", en: "Decline" },
  { status: "hired", fr: "Embaucher", en: "Hire" },
];

/** One applicant, as the employer sees them: their words, a call, the CV, and the answer to give. */
export function ApplicantCard({ a, lang }: { a: Applicant; lang: Lang }) {
  const router = useRouter();
  const fr = lang === "fr";
  const [status, setStatus] = useState(a.status);
  const [pending, start] = useSafeTransition();
  const [cvError, setCvError] = useState(false);
  const openCv = () =>
    start(async () => {
      setCvError(false);
      const r = await cvLink(a.id);
      if (!r.ok || !r.data) return setCvError(true);
      if (status === "sent") setStatus("seen");
      // The same view, not a new window: a window opened after a wait is blocked on iPhone and in the apps.
      window.location.assign(r.data);
    });
  const move = (s: ApplicationStatus) =>
    start(async () => {
      const before = status;
      setStatus(s);
      const r = await setApplicationStatus({ id: a.id, status: s });
      if (!r.ok) setStatus(before);
      else router.refresh();
    });
  return (
    <li className="px-4 py-3.5">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <Link href={`/u/${a.handle}`} className="text-[15px] font-bold">{a.name}</Link>
        <span className="text-[12.5px] text-muted">{a.at}</span>
        <span className={`chip ${status === "declined" ? "bg-line/50 text-muted" : status === "sent" ? "bg-orange-soft text-orange" : "bg-green-soft text-green-deep"}`}>{status === "sent" ? (fr ? "Nouvelle" : "New") : APPLICATION_LABEL[status][lang]}</span>
      </p>
      <p className="mt-1 whitespace-pre-wrap text-[14px] leading-relaxed text-ink/90">{a.message}</p>
      <p className="mt-2.5 flex flex-wrap gap-2">
        {a.phone && <a href={`tel:${a.phone.replace(/[^\d+]/g, "")}`} className="btn-soft btn-sm"><I.phone className="h-4 w-4" />{a.phone}</a>}
        {a.cvName && <button type="button" disabled={pending} onClick={openCv} className="btn-soft btn-sm"><I.file className="h-4 w-4" />{fr ? "Ouvrir le CV" : "Open the CV"}</button>}
      </p>
      {cvError && <p role="alert" className="mt-1.5 text-[13px] font-medium text-orange">{fr ? "Le CV n'a pas pu être ouvert. Réessayez." : "The CV could not be opened. Try again."}</p>}
      <p className="mt-2.5 flex flex-wrap gap-2">
        {NEXT.filter((n) => n.status !== status).map((n) => (
          <button key={n.status} type="button" disabled={pending} onClick={() => move(n.status)} className="pill h-8 px-3 text-[13px]">{n[lang]}</button>
        ))}
      </p>
    </li>
  );
}

const sorted = [...communes].sort((a, b) => a.name.localeCompare(b.name, "fr"));
const CONTRACTS = ["CDI", "CDD", "Stage", "Intérim", "Temps partiel", "Freelance", "Alternance"];

/** A verified employer writes an offer: the essentials first, then how candidates apply. */
export function PostJobForm({ lang, organisation }: { lang: Lang; organisation: string }) {
  const fr = lang === "fr";
  const router = useRouter();
  const [pending, start] = useSafeTransition();
  const [error, setError] = useState<string | null>(null);
  const [commune, setCommune] = useState<number | "">("");
  const [how, setHow] = useState<"app" | "link" | "contact">("app");
  const [f, setF] = useState({ kind: "emploi", title: "", organisation, place: "", description: "", url: "", contact: "", deadline: "", contract: "CDI", salary: "", education: "", experience: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const submit = () =>
    start(async () => {
      setError(null);
      const r = await publishOpportunity({
        ...f, kind: f.kind as (typeof OPPORTUNITY_KINDS)[number], communeId: commune === "" ? null : commune,
        url: how === "link" ? f.url : "", contact: how === "contact" ? f.contact : "", inApp: how === "app",
        contract: ["emploi", "stage"].includes(f.kind) ? f.contract : "",
      });
      if (!r.ok) return setError(r.error === "forbidden" ? (fr ? "Votre compte ne peut pas publier d'offre." : "Your account cannot post offers.") : fr ? "L'offre n'a pas pu être publiée. Vérifiez les champs et réessayez." : "The offer could not be posted. Check the fields and try again.");
      haptic("success");
      router.push(r.data ? `/demarches/emplois/${r.data}` : "/demarches/emplois");
    });
  const HOW: { v: typeof how; l: string; d: string }[] = [
    { v: "app", l: fr ? "Ici, dans POLITIQUE" : "Here, in POLITIQUE", d: fr ? "Message, numéro et CV arrivent dans votre espace. Recommandé." : "Message, number and CV arrive in your space. Recommended." },
    { v: "link", l: fr ? "Sur votre site" : "On your site", d: fr ? "Le bouton « Postuler » ouvre votre page." : "The “Apply” button opens your page." },
    { v: "contact", l: fr ? "Par téléphone ou e-mail" : "By phone or e-mail", d: fr ? "Le numéro ou l'adresse est affiché à tous." : "The number or address is shown to everyone." },
  ];
  return (
    <form className="flex flex-col gap-4 px-4 py-4" onSubmit={(e) => { e.preventDefault(); submit(); }}>
      <fieldset className="flex flex-col gap-3">
        <legend className="section-title mb-2">{fr ? "Le poste" : "The position"}</legend>
        <div className="grid grid-cols-2 gap-2">
          <label><span className="label">Type</span><select className="select" value={f.kind} onChange={set("kind")}>{OPPORTUNITY_KINDS.map((k) => <option key={k} value={k}>{OPPORTUNITY_LABEL[k][lang]}</option>)}</select></label>
          {["emploi", "stage"].includes(f.kind) && <label><span className="label">{fr ? "Contrat" : "Contract"}</span><select className="select" value={f.contract} onChange={set("contract")}>{CONTRACTS.map((c) => <option key={c} value={c}>{contractLabel(c, lang)}</option>)}</select></label>}
        </div>
        <label><span className="label">{fr ? "Intitulé" : "Title"}</span><input className="input" required minLength={5} maxLength={160} value={f.title} onChange={set("title")} placeholder={fr ? "Ex. : Comptable, Chauffeur-livreur" : "E.g. Accountant, Delivery driver"} /></label>
        <label><span className="label">{fr ? "Employeur ou organisme" : "Employer or organisation"}</span><input className="input" required minLength={2} maxLength={160} value={f.organisation} onChange={set("organisation")} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label><span className="label">{fr ? "Commune" : "Commune"}</span>
            <select className="select" value={commune} onChange={(e) => setCommune(e.target.value ? Number(e.target.value) : "")}>
              <option value="">{fr ? "Tout le pays" : "Whole country"}</option>
              {sorted.map((c) => <option key={c.id} value={c.id}>{placeName(c.name, lang)}</option>)}
            </select>
          </label>
          <label><span className="label">{fr ? "Quartier, lieu" : "Area, place"}</span><input className="input" maxLength={160} value={f.place} onChange={set("place")} /></label>
        </div>
        <label><span className="label">{fr ? "Missions, profil recherché" : "Duties, profile"}</span><textarea className="textarea min-h-[130px]" required minLength={40} maxLength={4000} value={f.description} onChange={set("description")} /></label>
        <div className="grid grid-cols-2 gap-2">
          <label><span className="label">{fr ? "Salaire (conseillé)" : "Pay (advised)"}</span><input className="input" maxLength={80} value={f.salary} onChange={set("salary")} placeholder="150 000 FCFA / mois" /></label>
          <label><span className="label">{fr ? "Date limite" : "Deadline"}</span><input className="input" type="date" value={f.deadline} onChange={set("deadline")} /></label>
          <label><span className="label">{fr ? "Niveau d'études" : "Education"}</span><input className="input" maxLength={120} value={f.education} onChange={set("education")} placeholder="Bac+2" /></label>
          <label><span className="label">{fr ? "Expérience" : "Experience"}</span><input className="input" maxLength={120} value={f.experience} onChange={set("experience")} placeholder={fr ? "2 ans" : "2 years"} /></label>
        </div>
      </fieldset>
      <fieldset>
        <legend className="section-title mb-2">{fr ? "Comment postuler" : "How to apply"}</legend>
        <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line">
          {HOW.map((h) => (
            <label key={h.v} className="tap-row flex cursor-pointer items-start gap-3 px-3.5 py-3">
              <input type="radio" name="how" className="mt-1 h-4 w-4 accent-[rgb(var(--green-deep))]" checked={how === h.v} onChange={() => setHow(h.v)} />
              <span><span className="block text-[14.5px] font-semibold">{h.l}</span><span className="block text-[13px] leading-snug text-muted">{h.d}</span></span>
            </label>
          ))}
        </div>
        {how === "link" && <label className="mt-3 block"><span className="label">{fr ? "Adresse de la page (https)" : "Page address (https)"}</span><input className="input" type="url" required pattern="https://.*" value={f.url} onChange={set("url")} placeholder="https://" /></label>}
        {how === "contact" && <label className="mt-3 block"><span className="label">{fr ? "Téléphone ou e-mail" : "Phone or e-mail"}</span><input className="input" required maxLength={200} value={f.contact} onChange={set("contact")} /></label>}
      </fieldset>
      <p className="text-[13px] leading-relaxed text-muted">{fr ? "En publiant, vous confirmez que le poste existe et qu'aucune somme n'est demandée aux candidats. Une offre qui demande de l'argent est retirée et le compte suspendu." : "By posting, you confirm the position exists and applicants are never asked for money. An offer that asks for money is removed and the account suspended."}</p>
      {error && <p role="alert" className="text-[13.5px] font-medium text-orange">{error}</p>}
      <button type="submit" className="btn-primary h-12 text-[16px]" disabled={pending}>{pending ? (fr ? "Publication…" : "Posting…") : fr ? "Publier l'offre" : "Post the offer"}</button>
    </form>
  );
}
