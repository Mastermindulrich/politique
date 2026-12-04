"use client";

import { nameHelp } from "@/lib/names";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Avatar } from "@/app/components/ui/avatar";
import { useConfirm } from "@/app/components/ui/sheet";
import { haptic, hapticsAvailable } from "@/lib/haptics";
import { VotingPlaceFields, votingPlaceComplete, type VotingPlace } from "@/app/components/voting-place";
import { deleteAccount, requestVerification, setReadReceipts, signOut, toggleBlock, toggleMute, updatePrefs, updatePrivateProfile, updateProfile, updateProfileImage } from "@/lib/actions";
import { communes } from "@/lib/ci-geo";
import { t as dict } from "@/lib/i18n";
import { prepareImage } from "@/lib/image-shrink";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { AccountType, Official, Profile } from "@/lib/types";

type Lang = "fr" | "en";

function useSave() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [state, setState] = useState<"idle" | "saved" | string>("idle");
  const run = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>) =>
    start(async () => {
      setState("idle");
      const r = await fn();
      if (!r.ok) return setState(r.error);
      setState("saved");
      router.refresh();
    });
  return { pending, state, run, setState };
}

function SaveRow({ pending, state, label, lang, errors = {} }: { pending: boolean; state: string; label: string; lang: Lang; errors?: Record<string, string> }) {
  const t = dict(lang);
  return (
    <div className="flex items-center gap-3">
      <button type="submit" className="btn-primary btn-sm" disabled={pending}>{label}</button>
      <span role="status" className="text-[14px] font-medium">
        {state === "saved" && <span className="text-green-deep">{t.settings.saved}</span>}
        {state !== "saved" && state !== "idle" && <span className="text-orange">{errors[state] ?? t.common.error}</span>}
      </span>
    </div>
  );
}

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

async function uploadImage(userId: string, original: File, kind: "avatar" | "banner") {
  if (!IMAGE_TYPES.includes(original.type)) return null;
  // Original quality: the same photo, only its hidden metadata (GPS position) removed.
  const small = await prepareImage(original, kind);
  if (!small) return null;
  const file: Blob = small.blob;
  const type = small.mime;
  if (file.size > 10 * 1024 * 1024) return null;
  const supabase = supabaseBrowser();
  const ext = small.ext;
  const path = `${userId}/${kind}-${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from("politique-media").upload(path, file, { contentType: type, cacheControl: "31536000" });
  if (error) return null;
  return supabase.storage.from("politique-media").getPublicUrl(path).data.publicUrl as string;
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
export function ProfileForm({ viewer, lang }: { viewer: Profile; lang: Lang }) {
  const t = dict(lang);
  const { pending, state, run, setState } = useSave();
  const [displayName, setDisplayName] = useState(viewer.display_name);
  const [handle, setHandle] = useState(viewer.handle);
  const [bio, setBio] = useState(viewer.bio ?? "");
  const [website, setWebsite] = useState(viewer.website ?? "");
  const [avatar, setAvatar] = useState(viewer.avatar_url);
  const [banner, setBanner] = useState(viewer.banner_url);
  const [commune, setCommune] = useState<number | null>(viewer.shown_commune_id);
  const [uploading, setUploading] = useState(false);
  const avatarRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLInputElement>(null);

  const pickFile = async (file: File | undefined, kind: "avatar" | "banner") => {
    if (!file) return;
    setUploading(true);
    const url = await uploadImage(viewer.id, file, kind);
    setUploading(false);
    if (!url) return setState("upload");
    if (kind === "avatar") setAvatar(url);
    else setBanner(url);
    run(() => updateProfileImage(kind, url));
  };

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // Each field says what is wrong itself, so the browser's own bubble never has to.
        if (displayName.trim().length < 2) return setState("invalid_name");
        if (!/^[a-z0-9_]{3,20}$/.test(handle)) return setState("handle_shape");
        const site = website.trim();
        run(() => updateProfile({ display_name: displayName.trim(), handle, bio: bio.trim() || null, website: site ? (/^https?:\/\//i.test(site) ? site : `https://${site}`) : null, avatar_url: avatar, banner_url: banner, shown_commune_id: commune }));
      }}
    >
      <div>
        <button type="button" onClick={() => bannerRef.current?.click()} aria-label={t.settings.banner} className="relative block h-28 w-full overflow-hidden active:scale-100 active:opacity-90 rounded-2xl border border-line bg-[linear-gradient(135deg,rgb(var(--green-soft))_0%,rgb(var(--paper))_55%,rgb(var(--orange-soft))_100%)] sm:h-36">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {banner && <img src={banner} alt="" className="h-full w-full object-cover" />}
          <span className="absolute bottom-2 right-2 rounded-full bg-ink/80 px-3 py-1 text-[12px] font-semibold text-bg">{t.settings.banner}</span>
        </button>
        <div className="-mt-9 ml-4 flex items-end gap-3">
          <button type="button" onClick={() => avatarRef.current?.click()} aria-label={t.settings.avatar} className="relative rounded-full ring-4 ring-bg">
            <Avatar src={avatar} name={displayName || viewer.handle} size={72} />
          </button>
          <button type="button" onClick={() => avatarRef.current?.click()} className="mb-1 text-[13px] font-semibold text-green-deep hover:underline">{uploading ? t.common.loading : t.settings.avatar}</button>
        </div>
        <input ref={avatarRef} type="file" accept={IMAGE_TYPES.join(",")} hidden onChange={(e) => pickFile(e.target.files?.[0], "avatar")} />
        <input ref={bannerRef} type="file" accept={IMAGE_TYPES.join(",")} hidden onChange={(e) => pickFile(e.target.files?.[0], "banner")} />
      </div>
      <label>
        <span className="label">{t.settings.displayName}</span>
        <input className="input" required maxLength={50} autoCorrect="off" enterKeyHint="next" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </label>
      <label>
        <span className="label">{t.settings.handle}</span>
        <span className="relative block">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] text-muted">@</span>
          <input className="input pl-8" required minLength={3} maxLength={20} autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" value={handle} onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} />
        </span>
      </label>
      <label>
        <span className="label">{t.settings.bio} <span className="font-normal">({bio.length}/240)</span></span>
        <textarea className="textarea" maxLength={240} value={bio} onChange={(e) => setBio(e.target.value)} />
      </label>
      <label>
        <span className="label">{t.settings.website}</span>
        <input className="input" type="url" maxLength={200} inputMode="url" enterKeyHint="done" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="https://" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </label>
      <label>
        <span className="label">{t.settings.shownCommune}</span>
        <select className="select" value={commune ?? ""} onChange={(e) => setCommune(e.target.value ? Number(e.target.value) : null)}>
          <option value="">{t.settings.none}</option>
          {[...communes].sort((a, b) => a.name.localeCompare(b.name, "fr")).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <span className="mt-1.5 block text-[13px] leading-relaxed text-muted">
          {lang === "fr"
            ? "Cette commune s'affiche sur votre profil. Elle n'a aucun lien avec votre lieu de vote, qui reste privé."
            : "This commune shows on your profile. It is unrelated to your voting place, which stays private."}
        </span>
      </label>
      <SaveRow pending={pending || uploading} state={state} label={t.settings.save} lang={lang} errors={{ handle_taken: t.auth.handleTaken, handle_shape: lang === "fr" ? "Nom d'utilisateur : de 3 à 20 caractères, lettres, chiffres ou _." : "Handle: 3 to 20 characters, letters, digits or _.", reserved_name: lang === "fr" ? "Ce nom est réservé à POLITIQUE et à son équipe." : "This name is reserved for POLITIQUE and its team.", invalid_name: nameHelp(lang), upload: lang === "fr" ? "Image refusée (JPG, PNG ou WebP, 5 Mo max)." : "Image rejected (JPG, PNG or WebP, 5 MB max)." }} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Private voting place
// ---------------------------------------------------------------------------
export function VoteForm({ initial, lang }: { initial: VotingPlace; lang: Lang }) {
  const t = dict(lang);
  const { pending, state, run } = useSave();
  const [place, setPlace] = useState<VotingPlace>(initial);
  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!votingPlaceComplete(place)) return;
        run(() => updatePrivateProfile({ ...place, vote_locality: place.vote_locality.trim() || null }));
      }}
    >
      <VotingPlaceFields value={place} onChange={setPlace} lang={lang} showNotice={false} />
      <SaveRow pending={pending} state={state} label={t.settings.save} lang={lang} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Preferences
// ---------------------------------------------------------------------------
export function PrefsForm({ lang, theme, lowData }: { lang: Lang; theme: Profile["theme"]; lowData: boolean }) {
  const t = dict(lang);
  const { state, run } = useSave();
  const [th, setTh] = useState(theme);
  const [low, setLow] = useState(lowData);

  // A preference takes effect the moment it is touched, the way a phone's own settings do. Nothing
  // here is worth a Save button, and the notification settings next door already work this way.
  const save = (next: { theme?: Profile["theme"]; low_data?: boolean }) =>
    run(() => updatePrefs({ lang, theme: next.theme ?? th, low_data: next.low_data ?? low }));

  return (
    <div className="flex flex-col gap-2">
      <label className="mb-2 block">
        <span className="label">{t.settings.theme}</span>
        <select
          className="select"
          value={th}
          onChange={(e) => {
            const v = e.target.value as Profile["theme"];
            setTh(v);
            haptic("selection");
            save({ theme: v });
          }}
        >
          <option value="system">{t.settings.themes.system}</option>
          <option value="light">{t.settings.themes.light}</option>
          <option value="dark">{t.settings.themes.dark}</option>
        </select>
      </label>
      <label className="tap-row -mx-4 flex min-h-[52px] items-center justify-between gap-4 px-4">
        <span className="text-[14px]">
          <span className="font-semibold">{t.settings.lowData}</span>
          <span className="block text-muted">{t.settings.lowDataHelp}</span>
        </span>
        <input
          type="checkbox"
          className="h-5 w-5 flex-none accent-[#0A7A4A]"
          checked={low}
          onChange={(e) => {
            setLow(e.target.checked);
            haptic("selection");
            save({ low_data: e.target.checked });
          }}
        />
      </label>
      <VibrationRow lang={lang} />
      <p role="status" className="min-h-[20px] px-0 text-[14px] font-medium">
        {state === "saved" && <span className="text-green-deep">{t.settings.saved}</span>}
        {state !== "saved" && state !== "idle" && <span className="text-orange">{t.common.error}</span>}
      </p>
    </div>
  );
}

/**
 * Read receipts, as on WhatsApp: one switch for both directions. Turned off, nothing is recorded
 * when this member reads a message, so there is nothing for anyone to be shown, and the ticks of
 * the other members stop being shown here in exchange.
 */
export function ReadReceiptsForm({ lang, on }: { lang: Lang; on: boolean }) {
  const t = dict(lang);
  const { state, run } = useSave();
  const [value, setValue] = useState(on);
  return (
    <div className="flex flex-col gap-2">
      <label className="tap-row -mx-4 flex min-h-[52px] items-center justify-between gap-4 px-4">
        <span className="text-[14px]">
          <span className="font-semibold">{t.settings.readReceipts}</span>
          <span className="block text-muted">{t.settings.readReceiptsHelp}</span>
        </span>
        <input
          type="checkbox"
          className="h-5 w-5 flex-none accent-[#0A7A4A]"
          checked={value}
          onChange={(e) => {
            const next = e.target.checked;
            setValue(next);
            haptic("selection");
            run(() => setReadReceipts(next));
          }}
        />
      </label>
      <p role="status" className="min-h-[20px] text-[14px] font-medium">
        {state === "saved" && <span className="text-green-deep">{t.settings.saved}</span>}
        {state !== "saved" && state !== "idle" && <span className="text-orange">{t.common.error}</span>}
      </p>
    </div>
  );
}

/**
 * A row to check that the phone answers a tap. Haptics only exist inside the app: a web page on an
 * iPhone is given no access to the Taptic Engine at all, so the row says so rather than feeling broken.
 */
function VibrationRow({ lang }: { lang: Lang }) {
  const fr = lang === "fr";
  const [available, setAvailable] = useState<boolean | null>(null);
  useEffect(() => {
    void hapticsAvailable().then(setAvailable);
  }, []);
  return (
    <button
      type="button"
      disabled={available === false}
      onClick={() => haptic("medium")}
      className="tap-row -mx-4 flex min-h-[52px] w-full items-center justify-between gap-4 px-4 text-left active:scale-100 disabled:opacity-60"
    >
      <span className="text-[14px]">
        <span className="font-semibold">{fr ? "Vibration au toucher" : "Touch vibration"}</span>
        <span className="block text-muted">
          {available === false
            ? fr ? "Non disponible sur cet appareil" : "Not available on this device"
            : fr ? "Touchez cette ligne pour sentir la vibration. Elle ne fonctionne que dans l'application." : "Tap this row to feel the vibration. It only works in the app."}
        </span>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Verification request
// ---------------------------------------------------------------------------
const DOC_TYPES = ["image/jpeg", "image/png", "application/pdf"];
const BADGES: Exclude<AccountType, "citoyen">[] = ["elu", "institution", "media"];

export type OfficeOption = Pick<Official, "id" | "full_name" | "mandate" | "title" | "institution" | "profile_id" | "personal_profile_id" | "vacant">;

const INSTITUTION_LABEL: Record<string, string> = { presidence: "Présidence", gouvernement: "Gouvernement", assemblee: "Assemblée nationale", senat: "Sénat", district: "Districts autonomes", region: "Conseils régionaux", commune: "Mairies", prefectoral: "Corps préfectoral" };

/**
 * A document picker that looks like the rest of the app. The browser's own "Choose file" button is
 * a piece of the web page, grey and square, and on a phone it says nothing about what was chosen:
 * this is a tile the size of a thumb that shows the picture once one is picked.
 */
function DocField({ label, file, onPick, lang }: { label: string; file: File | null; onPick: (f: File | null) => void; lang: Lang }) {
  const [preview, setPreview] = useState<string | null>(null);

  // A picked photo is shown straight from the phone, before anything is uploaded.
  useEffect(() => {
    if (!file || !file.type.startsWith("image/")) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <label className="block">
      <span className="label">{label}</span>
      <input type="file" accept={DOC_TYPES.join(",")} className="sr-only" onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
      <span className="tap flex h-24 cursor-pointer items-center gap-3 rounded-2xl border border-dashed border-line bg-paper/50 px-3">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={preview} alt="" className="h-[72px] w-[72px] flex-none rounded-xl object-cover" />
        ) : (
          <span aria-hidden="true" className="flex h-[72px] w-[72px] flex-none items-center justify-center rounded-xl bg-paper text-[20px] font-bold text-muted">
            {file ? "PDF" : "+"}
          </span>
        )}
        <span className="min-w-0 flex-1 text-[13px] font-semibold">
          <span className="block truncate text-ink">{file ? file.name : lang === "fr" ? "Choisir un fichier" : "Choose a file"}</span>
          <span className="block text-muted">{lang === "fr" ? "JPG, PNG ou PDF" : "JPG, PNG or PDF"}</span>
        </span>
      </span>
    </label>
  );
}

export function VerificationForm({ lang, userId, defaultType, defaultName, officials, defaultOfficial = "", defaultKind = "office" }: { lang: Lang; userId: string; defaultType: AccountType; defaultName: string; officials: OfficeOption[]; defaultOfficial?: string; defaultKind?: "office" | "personal" }) {
  const t = dict(lang);
  const { pending, state, run, setState } = useSave();
  const [type, setType] = useState<Exclude<AccountType, "citoyen">>(defaultType === "citoyen" ? "elu" : defaultType);
  const [fullName, setFullName] = useState(defaultName);
  const [organisation, setOrganisation] = useState("");
  const [officialId, setOfficialId] = useState(defaultOfficial);
  const [linkKind, setLinkKind] = useState<"office" | "personal">(defaultKind);
  // An office account can be claimed once; a personal account can be linked to a claimed or unclaimed office.
  const choices = officials.filter((o) => (linkKind === "office" ? !o.profile_id : !o.personal_profile_id) || o.id === defaultOfficial);
  const groups = Array.from(new Set(choices.map((o) => o.institution ?? "autre")));
  const [idDoc, setIdDoc] = useState<File | null>(null);
  const [proof, setProof] = useState<File | null>(null);
  const labels: Record<string, string> = lang === "fr" ? { elu: "Élu", institution: "Institution", media: "Média" } : { elu: "Elected official", institution: "Institution", media: "Media" };

  const upload = async (file: File, kind: string) => {
    if (!DOC_TYPES.includes(file.type) || file.size > 10 * 1024 * 1024) return null;
    const ext = file.type === "application/pdf" ? "pdf" : file.type === "image/png" ? "png" : "jpg";
    const path = `${userId}/${kind}-${Date.now()}.${ext}`;
    const { error } = await supabaseBrowser().storage.from("politique-documents").upload(path, file, { contentType: file.type });
    return error ? null : path;
  };

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // Each case says what is missing here, so the browser's own bubble never has to.
        if (fullName.trim().length < 2) return setState("name");
        if (type !== "elu" && !organisation.trim()) return setState("organisation");
        if (!idDoc || !proof) return setState("docs");
        run(async () => {
          const [documentPath, proofPath] = await Promise.all([upload(idDoc, "piece"), upload(proof, "justificatif")]);
          if (!documentPath || !proofPath) return { ok: false as const, error: "docs" };
          return requestVerification({ requested_type: type, full_name: fullName.trim(), official_id: type === "elu" && officialId ? officialId : null, link_kind: linkKind, organisation: organisation.trim() || null, document_path: documentPath, proof_path: proofPath });
        });
      }}
    >
      <fieldset>
        <legend className="label">{t.settings.requestType}</legend>
        <div className="grid grid-cols-3 gap-2">
          {BADGES.map((k) => (
            <label key={k} className={`flex h-11 cursor-pointer items-center justify-center rounded-2xl border text-[14px] font-semibold ${type === k ? "border-green bg-green-soft text-green-deep" : "border-line bg-card text-ink hover:bg-paper"}`}>
              <input type="radio" name="badge" className="sr-only" checked={type === k} onChange={() => setType(k)} />
              {labels[k]}
            </label>
          ))}
        </div>
      </fieldset>
      <label>
        <span className="label">{t.settings.fullName}</span>
        <input className="input" required minLength={2} maxLength={120} autoCorrect="off" enterKeyHint="next" value={fullName} onChange={(e) => setFullName(e.target.value)} />
      </label>
      {type === "elu" ? (
        <>
          <fieldset>
            <legend className="label">{lang === "fr" ? "Vous demandez" : "You are asking to"}</legend>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {([
                ["office", lang === "fr" ? "Le compte de la fonction" : "Run the office account", lang === "fr" ? "Il reste à la fonction et passe à votre successeur." : "It stays with the office and passes to your successor."],
                ["personal", lang === "fr" ? "Relier mon compte personnel" : "Link my personal account", lang === "fr" ? "Votre compte à vous, affiché sur la page de la fonction." : "Your own account, shown on the office page."],
              ] as const).map(([k, label, help]) => (
                <label key={k} className={`cursor-pointer rounded-2xl border px-3.5 py-3 ${linkKind === k ? "border-green bg-green-soft" : "border-line bg-card hover:bg-paper"}`}>
                  <input type="radio" name="link-kind" className="sr-only" checked={linkKind === k} onChange={() => setLinkKind(k)} />
                  <span className={`block text-[14px] font-semibold ${linkKind === k ? "text-green-deep" : "text-ink"}`}>{label}</span>
                  <span className="block text-[13px] text-muted">{help}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label>
            <span className="label">{t.settings.official}</span>
            <select className="select" value={officialId} onChange={(e) => setOfficialId(e.target.value)}>
              <option value="">{lang === "fr" ? "Ma fonction n'est pas dans la liste" : "My office is not listed"}</option>
              {groups.map((g) => (
                <optgroup key={g} label={INSTITUTION_LABEL[g] ?? g}>
                  {choices.filter((o) => (o.institution ?? "autre") === g).map((o) => <option key={o.id} value={o.id}>{o.title || t.officials.mandates[o.mandate]}{o.vacant ? "" : ` · ${o.full_name}`}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        </>
      ) : (
        <label>
          <span className="label">{t.settings.organisation}</span>
          <input className="input" required maxLength={120} autoCorrect="off" enterKeyHint="next" value={organisation} onChange={(e) => setOrganisation(e.target.value)} />
        </label>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <DocField label={t.settings.document} file={idDoc} onPick={setIdDoc} lang={lang} />
        <DocField label={t.settings.proof} file={proof} onPick={setProof} lang={lang} />
      </div>
      <p className="text-[13px] leading-relaxed text-muted">
        {lang === "fr"
          ? "JPG, PNG ou PDF, 10 Mo max. Vos documents ne sont visibles que par l'équipe de vérification."
          : "JPG, PNG or PDF, 10 MB max. Your documents are only visible to the verification team."}
      </p>
      <SaveRow pending={pending} state={state} label={t.settings.request} lang={lang} errors={{ docs: lang === "fr" ? "Ajoutez les deux documents (JPG, PNG ou PDF, 10 Mo max)." : "Add both documents (JPG, PNG or PDF, 10 MB max).", name: lang === "fr" ? "Tapez vos nom et prénoms." : "Type your full name.", organisation: lang === "fr" ? "Indiquez votre organisation." : "Name your organisation." }} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Blocked and muted accounts
// ---------------------------------------------------------------------------
type Person = { id: string; handle: string; display_name: string; avatar_url: string | null };

function PersonRow({ p, label, onRemove }: { p: Person; label: string; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-3 py-2">
      <Avatar src={p.avatar_url} name={p.display_name} size={36} />
      <Link href={`/u/${p.handle}`} className="min-w-0 flex-1 truncate text-[14px]">
        <b>{p.display_name}</b> <span className="text-muted">@{p.handle}</span>
      </Link>
      <button type="button" className="btn-ghost btn-sm" onClick={onRemove}>{label}</button>
    </li>
  );
}

export function PeopleList({ lang, blocked, muted }: { lang: Lang; blocked: Person[]; muted: Person[] }) {
  const t = dict(lang);
  const router = useRouter();
  const [, start] = useTransition();
  const [gone, setGone] = useState<string[]>([]);
  const remove = (key: string, fn: () => Promise<unknown>) => {
    setGone((g) => [...g, key]);
    start(async () => { await fn(); router.refresh(); });
  };
  const b = blocked.filter((p) => !gone.includes(`b${p.id}`));
  const m = muted.filter((p) => !gone.includes(`m${p.id}`));
  return (
    <div className="flex flex-col gap-4">
      {b.length > 0 && (
        <div>
          <h3 className="text-[13px] font-semibold text-muted">{t.settings.blocked}</h3>
          <ul>{b.map((p) => <PersonRow key={p.id} p={p} label={lang === "fr" ? "Débloquer" : "Unblock"} onRemove={() => remove(`b${p.id}`, () => toggleBlock(p.id, false))} />)}</ul>
        </div>
      )}
      {m.length > 0 && (
        <div>
          <h3 className="text-[13px] font-semibold text-muted">{t.settings.muted}</h3>
          <ul>{m.map((p) => <PersonRow key={p.id} p={p} label={lang === "fr" ? "Réafficher" : "Unmute"} onRemove={() => remove(`m${p.id}`, () => toggleMute(p.id, false))} />)}</ul>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------
export function AccountSection({ lang, email, handle, canDelete }: { lang: Lang; email: string; handle: string; canDelete: boolean }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const ask = useConfirm();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(false);
  const [pending, start] = useTransition();
  const signOutForm = useRef<HTMLFormElement>(null);
  const matches = confirm.replace(/^@/, "").toLowerCase() === handle.toLowerCase();

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[14px]"><span className="text-muted">{t.settings.email} : </span><b className="break-all">{email}</b></p>
      {/* The form stays: signing out also unsubscribes this phone from the account's notifications,
          which the app watches for by its submit. The button only asks first. */}
      <form ref={signOutForm} action={signOut} data-signout>
        <button
          type="button"
          className="btn-ghost btn-sm"
          onClick={async () => {
            haptic("medium");
            const ok = await ask({
              title: fr ? "Se déconnecter ?" : "Sign out?",
              body: fr ? "Vous devrez entrer un nouveau code pour revenir." : "You will need a new code to come back.",
              confirm: t.settings.logout,
              cancel: t.common.cancel,
              danger: true,
            });
            if (ok) signOutForm.current?.requestSubmit();
          }}
        >
          {t.settings.logout}
        </button>
      </form>
      {canDelete && (
        <div className="rounded-2xl border border-line p-4">
          <h3 className="text-[15px] font-bold">{t.settings.delete}</h3>
          <p className="mt-1 text-[14px] text-muted">{t.settings.deleteHelp}</p>
          {!open ? (
            <button type="button" className="text-action mt-3 !text-orange" onClick={() => setOpen(true)}>{t.settings.delete}</button>
          ) : (
            <form
              className="mt-3 flex flex-col gap-3"
              noValidate
              onSubmit={async (e) => {
                e.preventDefault();
                if (!matches) return setError(true);
                haptic("warning");
                const ok = await ask({
                  title: fr ? "Supprimer votre compte ?" : "Delete your account?",
                  body: t.settings.deleteHelp,
                  confirm: t.settings.delete,
                  cancel: t.common.cancel,
                  danger: true,
                });
                if (!ok) return;
                start(async () => {
                  setError(false);
                  const r = await deleteAccount(confirm);
                  if (r && !r.ok) setError(true);
                });
              }}
            >
              <label>
                <span className="label">{fr ? `Tapez @${handle} pour confirmer` : `Type @${handle} to confirm`}</span>
                <input className="input" value={confirm} autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="done" onChange={(e) => { setConfirm(e.target.value); setError(false); }} />
              </label>
              {error && <p role="alert" className="text-[13px] font-medium text-orange">{matches ? t.common.error : fr ? `Tapez @${handle} exactement.` : `Type @${handle} exactly.`}</p>}
              <div className="flex gap-2">
                <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(false)}>{t.common.cancel}</button>
                <button type="submit" className="btn-sm btn bg-orange text-white" disabled={pending || !matches}>{t.settings.delete}</button>
              </div>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
