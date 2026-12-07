"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { communes } from "@/lib/ci-geo";
import {
  ALERT_KINDS, ALERT_LABEL, ALERT_LEVELS, DOC_LABEL, DOC_TYPES, LEVEL_LABEL, OPPORTUNITY_KINDS, OPPORTUNITY_LABEL,
  REPORT_CATEGORIES, REPORT_LABEL, type DocType, type ReportCategory,
} from "@/lib/everyday";
import {
  cancelAlert, createReportOrIdea, deleteReminder, importPharmacies, publishAlert, publishOpportunity, removeOpportunity, saveReminder, savePrice,
} from "@/lib/everyday-actions";
import { prepareImage } from "@/lib/image-shrink";
import { uploadDisplayCopy } from "@/lib/display-copy";
import { browserClient } from "@/lib/supabase/lazy";
import { FormActions, Reveal, useSubmit } from "./civic";
import { I } from "./ui/icons";
import { useSafeTransition } from "@/lib/safe-transition";

type Lang = "fr" | "en";
const sorted = [...communes].sort((a, b) => a.name.localeCompare(b.name, "fr"));

function CommuneSelect({ value, onChange, lang, allowNone = false, required = true }: { value: number | ""; onChange: (v: number | "") => void; lang: Lang; allowNone?: boolean; required?: boolean }) {
  return (
    <select className="select" required={required && !allowNone} value={value} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : "")}>
      <option value="" disabled={!allowNone}>{allowNone ? (lang === "fr" ? "Toute la Côte d'Ivoire" : "Whole country") : "—"}</option>
      {sorted.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>
  );
}

// --- Reports and ideas ----------------------------------------------------------------------
/** One form for both: a problem to fix (with a category, place and photo) or an idea. */
export function ReportIdeaForm({ communeId, lang, signedIn, initialKind, open: startOpen = false }: { communeId: number | null; lang: Lang; signedIn: boolean; initialKind: "idee" | "signalement"; open?: boolean }) {
  const fr = lang === "fr";
  const router = useRouter();
  const [kind, setKind] = useState(initialKind);
  const [commune, setCommune] = useState<number | "">(communeId ?? "");
  const [category, setCategory] = useState<ReportCategory>("voirie");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [place, setPlace] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();
  const fileRef = useRef<HTMLInputElement>(null);
  const isReport = kind === "signalement";

  const upload = async (file: File) => {
    setUploading(true);
    setError(null);
    try {
      const supabase = await browserClient();
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      const small = await prepareImage(file, "post");
      if (!uid || !small) throw new Error("image");
      const path = `${uid}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${small.ext}`;
      const { error: e } = await supabase.storage.from("politique-media").upload(path, small.blob, { contentType: small.mime, cacheControl: "31536000" });
      if (e) throw e;
      await uploadDisplayCopy(supabase.storage.from("politique-media"), path, small.blob, "post");
      setPhoto(supabase.storage.from("politique-media").getPublicUrl(path).data.publicUrl);
    } catch {
      setError(fr ? "La photo n'a pas pu être envoyée." : "The photo could not be uploaded.");
    } finally {
      setUploading(false);
    }
  };

  const form = (close: () => void) => (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (commune === "") return;
        start(async () => {
          setError(null);
          const r = await createReportOrIdea({ communeId: Number(commune), kind, category: isReport ? category : null, title, body, place, photoUrl: photo ?? undefined });
          if (!r.ok) return setError(fr ? "L'envoi a échoué. Vérifiez les champs et réessayez." : "Sending failed. Check the fields and try again.");
          close();
          router.refresh();
        });
      }}
    >
      <div role="radiogroup" aria-label={fr ? "Type" : "Type"} className="grid grid-cols-2 gap-2">
        {(["signalement", "idee"] as const).map((k) => (
          <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={`rounded-xl border px-3 py-2.5 text-left text-[14px] font-semibold ${kind === k ? "border-green bg-green-soft/50" : "border-line"}`}>
            {k === "signalement" ? (fr ? "⚠️ Un problème à régler" : "⚠️ A problem to fix") : fr ? "💡 Une idée pour la commune" : "💡 An idea for the commune"}
          </button>
        ))}
      </div>
      <label>
        <span className="label">{fr ? "Commune" : "Commune"}</span>
        <CommuneSelect value={commune} onChange={setCommune} lang={lang} />
        <span className="mt-1.5 block text-[12px] leading-snug text-muted">{fr ? "Public, sans dire où vous votez. Le maire et ses services le voient." : "Public, without saying where you vote. The mayor and the town hall see it."}</span>
      </label>
      {isReport && (
        <label>
          <span className="label">{fr ? "De quoi s'agit-il ?" : "What is it about?"}</span>
          <select className="select" value={category} onChange={(e) => setCategory(e.target.value as ReportCategory)}>
            {REPORT_CATEGORIES.map((c) => <option key={c} value={c}>{REPORT_LABEL[c].emoji} {REPORT_LABEL[c][lang]}</option>)}
          </select>
        </label>
      )}
      <label><span className="label">{isReport ? (fr ? "En quelques mots" : "In a few words") : fr ? "Titre de l'idée" : "Idea title"}</span><input className="input" required minLength={5} maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={isReport ? (fr ? "Ex. : Gros nid-de-poule devant l'école" : "E.g. Big pothole outside the school") : ""} /></label>
      {isReport && (
        <label><span className="label">{fr ? "Où exactement ? (quartier, rue, repère)" : "Where exactly? (area, street, landmark)"}</span><input className="input" maxLength={160} value={place} onChange={(e) => setPlace(e.target.value)} /></label>
      )}
      <label><span className="label">{isReport ? (fr ? "Détails" : "Details") : fr ? "Votre proposition" : "Your proposal"}</span><textarea className="textarea" required maxLength={2000} value={body} onChange={(e) => setBody(e.target.value)} /></label>
      {isReport && (
        <div>
          {/* No `capture`: a report is often written at home from a photo already taken, so the phone
              must offer the library as well as the camera. */}
          <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
          {photo ? (
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo} alt="" className="h-16 w-16 rounded-xl object-cover" />
              <button type="button" className="btn-ghost btn-sm" onClick={() => setPhoto(null)}>{fr ? "Retirer la photo" : "Remove photo"}</button>
            </div>
          ) : (
            <button type="button" className="btn-ghost btn-sm" disabled={uploading} onClick={() => fileRef.current?.click()}><I.camera className="h-4 w-4" />{uploading ? (fr ? "Envoi…" : "Uploading…") : fr ? "Ajouter une photo" : "Add a photo"}</button>
          )}
          <p className="mt-1.5 text-[12px] text-muted">{fr ? "Évitez les visages et les plaques d'immatriculation. La position GPS de la photo est retirée." : "Avoid faces and number plates. The photo's GPS position is removed."}</p>
        </div>
      )}
      <FormActions pending={pending || uploading} error={Boolean(error)} submit={isReport ? (fr ? "Envoyer le signalement" : "Send report") : fr ? "Proposer" : "Propose"} onCancel={close} lang={lang} />
    </form>
  );

  const [open, setOpen] = useState(startOpen && signedIn);
  if (open) return <div className="sheet-up w-full card p-4">{form(() => setOpen(false))}</div>;
  return (
    <div className="flex flex-wrap gap-2">
      <button type="button" className="btn-primary btn-sm" onClick={() => { if (!signedIn) return router.push("/rejoindre?next=/idees"); setKind("signalement"); setOpen(true); }}><I.alert className="h-4 w-4" />{fr ? "Signaler un problème" : "Report a problem"}</button>
      <button type="button" className="btn-ghost btn-sm" onClick={() => { if (!signedIn) return router.push("/rejoindre?next=/idees"); setKind("idee"); setOpen(true); }}><I.bulb className="h-4 w-4" />{fr ? "Proposer une idée" : "Propose an idea"}</button>
    </div>
  );
}

// --- Commune alerts -------------------------------------------------------------------------
export function AlertForm({ communeId, lang, national }: { communeId: number | null; lang: Lang; national: boolean }) {
  const fr = lang === "fr";
  const { pending, error, run } = useSubmit();
  const [commune, setCommune] = useState<number | "">(communeId ?? "");
  const [kind, setKind] = useState<(typeof ALERT_KINDS)[number]>("meteo");
  const [level, setLevel] = useState<(typeof ALERT_LEVELS)[number]>("info");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [sourceUrl, setSourceUrl] = useState("");
  const [sourceLabel, setSourceLabel] = useState("");
  const [ends, setEnds] = useState("");
  return (
    <Reveal label={fr ? "Publier une alerte" : "Publish an alert"} signedIn icon={<I.alert className="h-4 w-4" />}>
      {(close) => (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); run(() => publishAlert({ communeId: commune === "" ? null : commune, kind, level, title, body, sourceUrl, sourceLabel, endsAt: ends ? new Date(ends).toISOString() : "" }), close); }}>
          <h3 className="font-display text-[17px] font-bold">{fr ? "Nouvelle alerte" : "New alert"}</h3>
          <p className="text-[13px] text-muted">{fr ? "Elle part en notification à tous les membres qui votent dans la commune. Donnez toujours la source officielle." : "It is pushed to every member who votes in the commune. Always give the official source."}</p>
          <label><span className="label">{fr ? "Commune" : "Commune"}</span><CommuneSelect value={commune} onChange={setCommune} lang={lang} allowNone={national} /></label>
          <div className="grid grid-cols-2 gap-2">
            <label><span className="label">{fr ? "Type" : "Type"}</span><select className="select" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>{ALERT_KINDS.map((k) => <option key={k} value={k}>{ALERT_LABEL[k].emoji} {ALERT_LABEL[k][lang]}</option>)}</select></label>
            <label><span className="label">{fr ? "Niveau" : "Level"}</span><select className="select" value={level} onChange={(e) => setLevel(e.target.value as typeof level)}>{ALERT_LEVELS.map((k) => <option key={k} value={k}>{LEVEL_LABEL[k][lang]}</option>)}</select></label>
          </div>
          <label><span className="label">{fr ? "Titre" : "Title"}</span><input className="input" required minLength={5} maxLength={140} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label><span className="label">{fr ? "Détails, consignes" : "Details, advice"}</span><textarea className="textarea" maxLength={1500} value={body} onChange={(e) => setBody(e.target.value)} /></label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label><span className="label">{fr ? "Source (lien https)" : "Source (https link)"}</span><input className="input" type="url" pattern="https://.*" value={sourceUrl} onChange={(e) => setSourceUrl(e.target.value)} /></label>
            <label><span className="label">{fr ? "Nom de la source" : "Source name"}</span><input className="input" maxLength={120} value={sourceLabel} onChange={(e) => setSourceLabel(e.target.value)} placeholder="SODEXAM, ONPC, CIE…" /></label>
          </div>
          <label><span className="label">{fr ? "Fin (facultatif)" : "Ends (optional)"}</span><input className="input" type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} /></label>
          <FormActions pending={pending} error={error} submit={fr ? "Publier et notifier" : "Publish and notify"} onCancel={close} lang={lang} />
        </form>
      )}
    </Reveal>
  );
}
export function CancelAlertButton({ id, lang }: { id: string; lang: Lang }) {
  const { pending, run } = useSubmit();
  return <button type="button" className="text-[13px] font-semibold text-orange hover:underline disabled:opacity-50" disabled={pending} onClick={() => run(() => cancelAlert(id))}>{lang === "fr" ? "Retirer l'alerte" : "Withdraw alert"}</button>;
}

// --- On-duty pharmacies (moderators) -------------------------------------------------------------
export function PharmacyImport({ lang }: { lang: Lang }) {
  const fr = lang === "fr";
  const router = useRouter();
  const [msg, setMsg] = useState<string | null>(null);
  const [paste, setPaste] = useState("");
  const [label, setLabel] = useState("");
  const [url, setUrl] = useState("");
  const [pending, start] = useSafeTransition();
  const go = (mode: "fetch" | "paste") =>
    start(async () => {
      setMsg(null);
      const r = await importPharmacies(mode, mode === "paste" ? { html: paste, label, url } : undefined);
      setMsg(r.ok ? (fr ? `${r.data?.count} pharmacies importées (${r.data?.week}).` : `${r.data?.count} pharmacies imported (${r.data?.week}).`) : `${fr ? "Échec" : "Failed"} : ${r.error}`);
      if (r.ok) router.refresh();
    });
  return (
    <details className="rounded-2xl border border-dashed border-line p-3.5 text-[14px]">
      <summary className="cursor-pointer font-semibold">{fr ? "Modération : mettre à jour la liste" : "Moderation: update the list"}</summary>
      <div className="mt-3 flex flex-col gap-3">
        <button type="button" className="btn-primary btn-sm self-start" disabled={pending} onClick={() => go("fetch")}>{fr ? "Importer la liste d'Abidjan de la semaine" : "Import this week's Abidjan list"}</button>
        <p className="text-[12px] text-muted">{fr ? "Ou collez une liste : 1re ligne « début ; fin » (AAAA-MM-JJ), puis une pharmacie par ligne « zone ; nom ; téléphone »." : "Or paste a list: first line \"start ; end\" (YYYY-MM-DD), then one pharmacy per line \"zone ; name ; phone\"."}</p>
        <textarea className="textarea font-mono text-[16px] sm:text-[12px]" rows={5} value={paste} onChange={(e) => setPaste(e.target.value)} />
        <div className="grid gap-2 sm:grid-cols-2">
          <input className="input" placeholder={fr ? "Source (ex. : Ordre des pharmaciens, Bouaké)" : "Source"} value={label} onChange={(e) => setLabel(e.target.value)} />
          <input className="input" placeholder="https://…" value={url} onChange={(e) => setUrl(e.target.value)} />
        </div>
        <button type="button" className="btn-ghost btn-sm self-start" disabled={pending || !paste.trim()} onClick={() => go("paste")}>{fr ? "Importer la liste collée" : "Import pasted list"}</button>
        {msg && <p role="status" className="text-[13px] font-medium">{msg}</p>}
      </div>
    </details>
  );
}

// --- Official prices (moderators) ------------------------------------------------------------------
export function PriceForm({ lang }: { lang: Lang }) {
  const fr = lang === "fr";
  const { pending, error, run } = useSubmit();
  const [f, setF] = useState({ product: "super", label: "Super sans plomb", unit: "litre", price: "", validFrom: "", validTo: "", sourceLabel: "", sourceUrl: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Reveal label={fr ? "Saisir un prix officiel" : "Enter an official price"} signedIn>
      {(close) => (
        <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); run(() => savePrice({ ...f, price: Number(f.price.replace(",", ".")) }), close); }}>
          <label><span className="label">{fr ? "Code produit" : "Product code"}</span><input className="input" required pattern="[a-z0-9_]{2,40}" value={f.product} onChange={set("product")} /></label>
          <label><span className="label">{fr ? "Libellé" : "Label"}</span><input className="input" required value={f.label} onChange={set("label")} /></label>
          <label><span className="label">{fr ? "Unité" : "Unit"}</span><input className="input" required value={f.unit} onChange={set("unit")} /></label>
          <label><span className="label">{fr ? "Prix (FCFA)" : "Price (FCFA)"}</span><input className="input" required inputMode="decimal" value={f.price} onChange={set("price")} /></label>
          <label><span className="label">{fr ? "Valable du" : "Valid from"}</span><input className="input" type="date" required value={f.validFrom} onChange={set("validFrom")} /></label>
          <label><span className="label">{fr ? "au" : "to"}</span><input className="input" type="date" value={f.validTo} onChange={set("validTo")} /></label>
          <label className="sm:col-span-2"><span className="label">{fr ? "Source (arrêté, communiqué)" : "Source (order, notice)"}</span><input className="input" required minLength={3} value={f.sourceLabel} onChange={set("sourceLabel")} /></label>
          <label className="sm:col-span-2"><span className="label">{fr ? "Lien de la source" : "Source link"}</span><input className="input" type="url" pattern="https://.*" value={f.sourceUrl} onChange={set("sourceUrl")} /></label>
          <div className="sm:col-span-2"><FormActions pending={pending} error={error} submit={fr ? "Enregistrer" : "Save"} onCancel={close} lang={lang} /></div>
        </form>
      )}
    </Reveal>
  );
}

// --- Document reminders -----------------------------------------------------------------------------
export function ReminderForm({ lang, initial, id, onDone }: { lang: Lang; initial?: { docType: DocType; label: string; expiresOn: string }; id?: string; onDone?: () => void }) {
  const fr = lang === "fr";
  const router = useRouter();
  const [docType, setDocType] = useState<DocType>(initial?.docType ?? "cni");
  const [label, setLabel] = useState(initial?.label ?? "");
  const [expiresOn, setExpiresOn] = useState(initial?.expiresOn ?? "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();
  return (
    <form
      className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const r = await saveReminder({ docType, label, expiresOn }, id);
          if (!r.ok) return setError(r.error === "too_many" ? (fr ? "30 rappels au maximum." : "30 reminders at most.") : fr ? "Date invalide." : "Invalid date.");
          if (!id) { setLabel(""); setExpiresOn(""); }
          onDone?.();
          router.refresh();
        });
      }}
    >
      <label>
        <span className="label">{fr ? "Document" : "Document"}</span>
        <select className="select" value={docType} onChange={(e) => setDocType(e.target.value as DocType)}>
          {DOC_TYPES.map((d) => <option key={d} value={d}>{DOC_LABEL[d][lang]}</option>)}
        </select>
      </label>
      <label>
        <span className="label">{fr ? "Expire le" : "Expires on"}</span>
        <input className="input" type="date" required value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
      </label>
      <button type="submit" className="btn-primary h-12" disabled={pending}>{id ? (fr ? "Enregistrer" : "Save") : fr ? "Ajouter" : "Add"}</button>
      <label className="sm:col-span-3">
        <span className="label">{fr ? "Précision (facultatif)" : "Note (optional)"}</span>
        <input className="input" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={fr ? "Ex. : passeport de Awa, permis de la Toyota" : "E.g. Awa's passport"} />
      </label>
      {error && <p role="alert" className="text-[13px] font-medium text-orange sm:col-span-3">{error}</p>}
    </form>
  );
}
export function ReminderDelete({ id, lang }: { id: string; lang: Lang }) {
  const { pending, run } = useSubmit();
  return (
    <button type="button" aria-label={lang === "fr" ? "Supprimer le rappel" : "Delete reminder"} className="icon-btn text-muted" disabled={pending} onClick={() => run(() => deleteReminder(id))}>
      <I.trash className="h-[18px] w-[18px]" />
    </button>
  );
}

// --- Jobs and opportunities ---------------------------------------------------------------------------
export function OpportunityForm({ lang }: { lang: Lang }) {
  const fr = lang === "fr";
  const { pending, error, run } = useSubmit();
  const [commune, setCommune] = useState<number | "">("");
  const [f, setF] = useState({ kind: "emploi", title: "", organisation: "", place: "", description: "", url: "", contact: "", deadline: "", sourceLabel: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <Reveal label={fr ? "Publier une offre" : "Post an offer"} signedIn icon={<I.plus className="h-4 w-4" />}>
      {(close) => (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); run(() => publishOpportunity({ ...f, kind: f.kind as (typeof OPPORTUNITY_KINDS)[number], communeId: commune === "" ? null : commune }), close); }}>
          <h3 className="font-display text-[17px] font-bold">{fr ? "Nouvelle offre" : "New offer"}</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <label><span className="label">{fr ? "Type" : "Type"}</span><select className="select" value={f.kind} onChange={set("kind")}>{OPPORTUNITY_KINDS.map((k) => <option key={k} value={k}>{OPPORTUNITY_LABEL[k][lang]}</option>)}</select></label>
            <label><span className="label">{fr ? "Commune" : "Commune"}</span><CommuneSelect value={commune} onChange={setCommune} lang={lang} allowNone /></label>
          </div>
          <label><span className="label">{fr ? "Intitulé" : "Title"}</span><input className="input" required minLength={5} maxLength={160} value={f.title} onChange={set("title")} /></label>
          <label><span className="label">{fr ? "Employeur ou organisme" : "Employer or organisation"}</span><input className="input" required minLength={2} maxLength={160} value={f.organisation} onChange={set("organisation")} /></label>
          <label><span className="label">{fr ? "Lieu précis (facultatif)" : "Exact place (optional)"}</span><input className="input" maxLength={160} value={f.place} onChange={set("place")} /></label>
          <label><span className="label">{fr ? "Description, conditions, pièces à fournir" : "Description, requirements"}</span><textarea className="textarea" maxLength={4000} value={f.description} onChange={set("description")} /></label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label><span className="label">{fr ? "Lien pour postuler (https)" : "Link to apply (https)"}</span><input className="input" type="url" pattern="https://.*" value={f.url} onChange={set("url")} /></label>
            <label><span className="label">{fr ? "Ou contact (e-mail, téléphone)" : "Or contact"}</span><input className="input" maxLength={200} value={f.contact} onChange={set("contact")} /></label>
            <label><span className="label">{fr ? "Date limite" : "Deadline"}</span><input className="input" type="date" value={f.deadline} onChange={set("deadline")} /></label>
            <label><span className="label">{fr ? "Source" : "Source"}</span><input className="input" maxLength={160} value={f.sourceLabel} onChange={set("sourceLabel")} /></label>
          </div>
          <FormActions pending={pending} error={error} submit={fr ? "Publier" : "Publish"} onCancel={close} lang={lang} />
        </form>
      )}
    </Reveal>
  );
}
export function RemoveOpportunity({ id, lang }: { id: string; lang: Lang }) {
  const { pending, run } = useSubmit();
  return <button type="button" className="text-[13px] font-semibold text-orange hover:underline disabled:opacity-50" disabled={pending} onClick={() => run(() => removeOpportunity(id))}>{lang === "fr" ? "Retirer" : "Remove"}</button>;
}
