"use client";

import { SmartImg } from "@/app/components/ui/smart-img";
import { ImageCropper } from "@/app/components/ui/image-cropper";
import { nameHelp } from "@/lib/names";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Avatar } from "@/app/components/ui/avatar";
import { useConfirm } from "@/app/components/ui/sheet";
import { useToast } from "@/app/components/ui/toast";
import { LangSwitch } from "@/app/components/lang-switch";
import { Group, GroupNote, GroupTitle, SwitchRow } from "./ui";
import { haptic, hapticsAvailable } from "@/lib/haptics";
import { signOutAndLeave } from "@/lib/sign-out";
import { VotingPlaceFields, votingPlaceComplete, type VotingPlace } from "@/app/components/voting-place";
import { deleteAccount, requestVerification, setDmPolicy, setProtected, setReadReceipts, toggleBlock, toggleMute, updatePrefs, updatePrivateProfile, updateProfile, updateProfileImage } from "@/lib/actions";
import { communes, placeName } from "@/lib/ci-geo";
import { t as dict } from "@/lib/i18n";
import { prepareImage } from "@/lib/image-shrink";
import { uploadDisplayCopy } from "@/lib/display-copy";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { AccountType, DmPolicy, Official, Profile } from "@/lib/types";
import { useSafeTransition } from "@/lib/safe-transition";
import { officialTitle, officialNote } from "@/lib/official-title";

type Lang = "fr" | "en";

function useSave() {
  const router = useRouter();
  const [pending, start] = useSafeTransition();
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
  const toast = useToast();
  // A saved form says so in the strip at the bottom of the screen, where it is seen even when the
  // button has scrolled away; a refusal stays next to the button, with what to fix.
  useEffect(() => {
    if (state === "saved") toast({ text: t.settings.saved });
  }, [state, toast, t.settings.saved]);
  return (
    <div className="flex flex-col gap-2 pt-1 sm:flex-row sm:items-center sm:gap-3">
      <button type="submit" className="btn-primary w-full sm:w-auto" disabled={pending}>{pending ? t.common.loading : label}</button>
      <span role="status" className="text-[14px] font-medium">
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
  // The light copy shown next to every post and on the profile (the original stays for viewing).
  await uploadDisplayCopy(supabase.storage.from("politique-media"), path, file, kind);
  return supabase.storage.from("politique-media").getPublicUrl(path).data.publicUrl as string;
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
export function ProfileForm({ viewer, lang, lockHandle = false }: { viewer: Profile; lang: Lang; lockHandle?: boolean }) {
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

  // A chosen photo is framed first (crop and zoom), then uploaded.
  const [cropping, setCropping] = useState<{ file: File; kind: "avatar" | "banner" } | null>(null);
  const choose = (file: File | undefined, kind: "avatar" | "banner") => {
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) return setState("upload");
    setCropping({ file, kind });
  };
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
          {banner && <SmartImg src={banner} alt="" className="h-full w-full object-cover" />}
          <span className="absolute bottom-2 right-2 rounded-full bg-ink/80 px-3 py-1 text-[12px] font-semibold text-bg">{t.settings.banner}</span>
        </button>
        <div className="-mt-9 ml-4 flex items-end gap-3">
          <button type="button" onClick={() => avatarRef.current?.click()} aria-label={t.settings.avatar} className="relative rounded-full ring-4 ring-bg">
            <Avatar src={avatar} name={displayName || viewer.handle} size={72} />
          </button>
          <button type="button" onClick={() => avatarRef.current?.click()} className="mb-1 text-[13px] font-semibold text-green-deep hover:underline">{uploading ? t.common.loading : t.settings.avatar}</button>
        </div>
        <input ref={avatarRef} type="file" accept={IMAGE_TYPES.join(",")} hidden onChange={(e) => { choose(e.target.files?.[0], "avatar"); e.target.value = ""; }} />
        <input ref={bannerRef} type="file" accept={IMAGE_TYPES.join(",")} hidden onChange={(e) => { choose(e.target.files?.[0], "banner"); e.target.value = ""; }} />
        {cropping && (
          <ImageCropper
            file={cropping.file}
            kind={cropping.kind}
            lang={lang}
            onCancel={() => setCropping(null)}
            onDone={(out) => {
              const kind = cropping.kind;
              setCropping(null);
              void pickFile(out, kind);
            }}
          />
        )}
      </div>
      <label>
        <span className="label">{t.settings.displayName}</span>
        <input className="input" required maxLength={50} autoCorrect="off" enterKeyHint="next" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
      </label>
      <label>
        <span className="label">{t.settings.handle}</span>
        <span className="relative block">
          <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] text-muted">@</span>
          <input className={`input pl-8 ${lockHandle ? "opacity-60" : ""}`} required minLength={3} maxLength={20} autoCapitalize="none" autoCorrect="off" spellCheck={false} enterKeyHint="next" value={handle} readOnly={lockHandle} onChange={(e) => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, ""))} />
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
          {[...communes].sort((a, b) => a.name.localeCompare(b.name, "fr")).map((c) => <option key={c.id} value={c.id}>{placeName(c.name, lang)}</option>)}
        </select>
        <span className="mt-1.5 block text-[13px] leading-relaxed text-muted">
          {lang === "fr"
            ? "Cette commune s'affiche sur votre profil. Elle n'a aucun lien avec votre lieu de vote, qui reste privé."
            : "This commune shows on your profile. It is unrelated to your voting place, which stays private."}
        </span>
      </label>
      <SaveRow pending={pending || uploading} state={state} label={t.settings.save} lang={lang} errors={{ office_profile_locked: lang === "fr" ? "Le nom d'utilisateur et les réglages restent au compte lui-même." : "The username and settings stay with the account itself.", invalid_website: lang === "fr" ? "Adresse du site invalide. Exemple : www.monsite.ci" : "Invalid website address. Example: www.mysite.ci", handle_taken: t.auth.handleTaken, handle_shape: lang === "fr" ? "Nom d'utilisateur : de 3 à 20 caractères, lettres, chiffres ou _." : "Handle: 3 to 20 characters, letters, digits or _.", reserved_name: lang === "fr" ? "Ce nom est réservé à POLITIQUE et à son équipe." : "This name is reserved for POLITIQUE and its team.", invalid_name: nameHelp(lang), upload: lang === "fr" ? "Image refusée (JPG, PNG ou WebP, 5 Mo max)." : "Image rejected (JPG, PNG or WebP, 5 MB max)." }} />
    </form>
  );
}

// ---------------------------------------------------------------------------
// Private voting place
// ---------------------------------------------------------------------------
export function VoteForm({ initial, teen, lang }: { initial: VotingPlace; teen: boolean; lang: Lang }) {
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
      <VotingPlaceFields value={place} onChange={setPlace} lang={lang} showNotice={false} teen={teen} />
      <SaveRow pending={pending} state={state} label={t.settings.save} lang={lang} />
    </form>
  );
}
// ---------------------------------------------------------------------------
// Display and language
// ---------------------------------------------------------------------------
const THEME_SWATCH: Record<Profile["theme"], string> = {
  system: "bg-[linear-gradient(135deg,#ffffff_0%,#ffffff_50%,#0f1419_50%,#0f1419_100%)]",
  light: "bg-white",
  dark: "bg-[#0f1419]",
};

export function DisplayForm({ lang, theme, lowData }: { lang: Lang; theme: Profile["theme"]; lowData: boolean }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const toast = useToast();
  const { run, state } = useSave();
  const [th, setTh] = useState(theme);
  const [low, setLow] = useState(lowData);

  useEffect(() => {
    if (state !== "idle" && state !== "saved") toast({ text: t.common.error, error: true });
  }, [state, toast, t.common.error]);

  // A preference takes effect the moment it is touched, the way a phone's own settings do.
  const save = (next: { theme?: Profile["theme"]; low_data?: boolean }) =>
    run(() => updatePrefs({ lang, theme: next.theme ?? th, low_data: next.low_data ?? low }));

  return (
    <div>
      <GroupTitle>{t.settings.language}</GroupTitle>
      <div className="px-4">
        <LangSwitch lang={lang} size="md" className="w-full [&>button]:flex-1 [&>button]:justify-center" />
      </div>
      <GroupNote>{fr ? "S'applique tout de suite, sur tous vos appareils." : "Applies at once, on all your devices."}</GroupNote>

      <GroupTitle>{t.settings.theme}</GroupTitle>
      <div role="radiogroup" aria-label={t.settings.theme} className="mx-4 grid grid-cols-3 gap-2.5">
        {(["system", "light", "dark"] as const).map((k) => (
          <label key={k} className={`tap flex cursor-pointer flex-col items-center gap-2 rounded-2xl border p-3 text-[14px] font-semibold ${th === k ? "border-green bg-green-soft/60 text-green-deep ring-2 ring-green/20" : "border-line bg-card text-ink hover:bg-paper"}`}>
            <input
              type="radio"
              name="theme"
              className="sr-only"
              checked={th === k}
              onChange={() => {
                setTh(k);
                haptic("selection");
                save({ theme: k });
              }}
            />
            <span aria-hidden="true" className={`h-10 w-10 rounded-full border border-line shadow-inner ${THEME_SWATCH[k]}`} />
            {t.settings.themes[k]}
          </label>
        ))}
      </div>
      <GroupNote>{fr ? "« Automatique » suit le réglage clair ou sombre de votre téléphone." : "“Automatic” follows your phone's light or dark setting."}</GroupNote>

      <GroupTitle>{fr ? "Données et toucher" : "Data and touch"}</GroupTitle>
      <Group>
        <SwitchRow
          title={t.settings.lowData}
          help={t.settings.lowDataHelp}
          checked={low}
          onChange={(v) => {
            setLow(v);
            save({ low_data: v });
          }}
        />
        <VibrationRow lang={lang} />
      </Group>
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
      className="tap-row flex min-h-[56px] w-full items-center justify-between gap-4 px-4 py-3 text-left active:scale-100 disabled:opacity-60"
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-semibold leading-snug">{fr ? "Vibration au toucher" : "Touch vibration"}</span>
        <span className="mt-0.5 block text-[13px] leading-snug text-muted">
          {available === false
            ? fr ? "Non disponible sur cet appareil" : "Not available on this device"
            : fr ? "Touchez cette ligne pour la sentir. Elle ne fonctionne que dans l'application." : "Tap this row to feel it. It only works in the app."}
        </span>
      </span>
    </button>
  );
}

// ---------------------------------------------------------------------------
// Privacy
// ---------------------------------------------------------------------------
/**
 * Read receipts, as on WhatsApp: one switch for both directions. Turned off, nothing is recorded
 * when this member reads a message, so there is nothing for anyone to be shown, and the ticks of
 * the other members stop being shown here in exchange.
 */
export function ReadReceiptsRow({ lang, on }: { lang: Lang; on: boolean }) {
  const t = dict(lang);
  const toast = useToast();
  const { state, run } = useSave();
  const [value, setValue] = useState(on);
  useEffect(() => {
    if (state !== "idle" && state !== "saved") {
      toast({ text: t.common.error, error: true });
      setValue(on);
    }
  }, [state, toast, t.common.error, on]);
  return (
    <SwitchRow
      title={t.settings.readReceipts}
      help={lang === "fr" ? "Désactivées, personne ne voit quand vous lisez ses messages, et vous ne voyez plus quand les vôtres sont lus." : "Off: nobody sees when you read their messages, and you no longer see when yours are read."}
      checked={value}
      onChange={(next) => {
        setValue(next);
        run(() => setReadReceipts(next));
      }}
    />
  );
}

/** Protected posts (0036), the same switch as on X. Turning it off shows older posts to everyone: asked first. */
export function ProtectedRow({ lang, on }: { lang: Lang; on: boolean }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const toast = useToast();
  const ask = useConfirm();
  const { state, run } = useSave();
  const [value, setValue] = useState(on);
  useEffect(() => {
    if (state !== "idle" && state !== "saved") {
      toast({ text: t.common.error, error: true });
      setValue(on);
    }
  }, [state, toast, t.common.error, on]);
  return (
    <SwitchRow
      title={fr ? "Publications protégées" : "Protected posts"}
      help={fr ? "Seuls les abonnés que vous acceptez voient vos publications. Personne d'autre ne peut les republier." : "Only followers you accept see your posts. Nobody else can repost them."}
      checked={value}
      onChange={(next) =>
        void (async () => {
          if (!next && !(await ask({
            title: fr ? "Rendre vos publications publiques ?" : "Make your posts public?",
            body: fr ? "Tout le monde pourra voir vos publications, les anciennes aussi, et s'abonner sans demander." : "Anyone will be able to see your posts, older ones included, and follow you without asking.",
            confirm: fr ? "Rendre publiques" : "Make public",
            cancel: t.common.cancel,
          }))) return;
          setValue(next);
          run(() => setProtected(next));
        })()
      }
    />
  );
}

/** Who can start a conversation (0036). Under 18, "everyone" is not on offer, as on X. */
export function DmPolicyRows({ lang, policy, teen }: { lang: Lang; policy: DmPolicy; teen: boolean }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const toast = useToast();
  const { state, run } = useSave();
  const [value, setValue] = useState(policy);
  useEffect(() => {
    if (state !== "idle" && state !== "saved") {
      toast({ text: t.common.error, error: true });
      setValue(policy);
    }
  }, [state, toast, t.common.error, policy]);
  const choices: [DmPolicy, string][] = [
    ...(teen ? [] : [["everyone", fr ? "Tout le monde" : "Everyone"] as [DmPolicy, string]]),
    ["following", fr ? "Les comptes que vous suivez" : "Accounts you follow"],
    ["nobody", fr ? "Personne" : "Nobody"],
  ];
  return (
    <div role="radiogroup" aria-labelledby="dm-policy-title">
      <p id="dm-policy-title" className="px-4 pb-1 pt-3.5 text-[15px] font-semibold text-ink">{fr ? "Qui peut vous écrire" : "Who can message you"}</p>
      {choices.map(([k, label]) => (
        <label key={k} className="tap-row flex min-h-[48px] cursor-pointer items-center gap-3 px-4 py-2.5 text-[15px]">
          <input type="radio" name="dm-policy" className="h-5 w-5 flex-none accent-[#0A7A4A]" checked={value === k} onChange={() => { haptic("selection"); setValue(k); run(() => setDmPolicy(k)); }} />
          {label}
        </label>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Verification request
// ---------------------------------------------------------------------------
const DOC_TYPES = ["image/jpeg", "image/png", "application/pdf"];
const BADGES: Exclude<AccountType, "citoyen">[] = ["elu", "institution", "media"];

export type OfficeOption = Pick<Official, "id" | "full_name" | "mandate" | "title" | "institution" | "profile_id" | "personal_profile_id" | "vacant">;

const INSTITUTION_LABEL_EN: Record<string, string> = { presidence: "Presidency", gouvernement: "Government", assemblee: "National Assembly", senat: "Senate", district: "Autonomous districts", region: "Regional councils", commune: "Town halls", prefectoral: "Prefectoral corps" };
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

export function VerificationForm({ lang, userId, defaultType, defaultName, officials, defaultOfficial = "", defaultKind = "office", history = 0 }: { lang: Lang; userId: string; defaultType: AccountType; defaultName: string; officials: OfficeOption[]; defaultOfficial?: string; defaultKind?: "office" | "personal"; history?: number }) {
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
          {linkKind === "office" ? (
            // The office account is the institution's, not the person's (Ulrich, 2026-12-14): it is
            // claimed from an account made with the institution's address, and passes to the next holder.
            <div className="rounded-2xl border border-orange/30 bg-orange-soft px-4 py-3.5 text-[14px] leading-snug text-ink" data-tour="claim-warning">
              <p className="font-semibold text-orange">{lang === "fr" ? "Le compte avec lequel vous faites cette demande devient le compte de la fonction" : "The account you send this from becomes the office account"}</p>
              <p className="mt-1.5">
                {lang === "fr"
                  ? "Faites-la depuis un compte créé avec l'adresse e-mail de l'institution (par exemple mairie.commune@…), jamais depuis votre compte personnel : ce compte appartient à la fonction et passera à votre successeur, ses publications rejoindront alors les archives."
                  : "Send it from an account made with the institution's e-mail address (for example townhall.commune@…), never from your personal account: this account belongs to the office and will pass to your successor, its posts then going to the archives."}
              </p>
              <p className="mt-1.5">
                {lang === "fr"
                  ? "Ensuite, depuis votre compte personnel, choisissez « Relier mon compte personnel ». Vos collaborateurs n'ont pas besoin du code de connexion : invitez-les dans Paramètres › Équipe du compte."
                  : "Then, from your personal account, pick “Link my personal account”. Your staff don't need the sign-in code: invite them in Settings › Account team."}
              </p>
              {history > 0 && (
                <p className="mt-1.5 font-semibold text-orange">
                  {lang === "fr" ? `Ce compte a déjà ${history} publication${history > 1 ? "s" : ""} : elles deviendraient celles de la fonction.` : `This account already has ${history} post${history > 1 ? "s" : ""}: they would become the office's.`}
                </p>
              )}
            </div>
          ) : (
            <p className="rounded-2xl bg-paper px-4 py-3 text-[14px] leading-snug text-muted">
              {lang === "fr"
                ? "Votre compte reste le vôtre : il est simplement affiché sur la page de la fonction, et vous pourrez agir pour le compte de la fonction depuis le menu, sans changer de connexion."
                : "Your account stays yours: it is shown on the office's page, and you can act for the office account from the menu, without signing in again."}
            </p>
          )}
          <label>
            <span className="label">{t.settings.official}</span>
            <select className="select" value={officialId} onChange={(e) => setOfficialId(e.target.value)}>
              <option value="">{lang === "fr" ? "Ma fonction n'est pas dans la liste" : "My office is not listed"}</option>
              {groups.map((g) => (
                <optgroup key={g} label={(lang === "fr" ? INSTITUTION_LABEL : INSTITUTION_LABEL_EN)[g] ?? g}>
                  {choices.filter((o) => (o.institution ?? "autre") === g).map((o) => <option key={o.id} value={o.id}>{officialTitle(o.title, lang) || t.officials.mandates[o.mandate]}{o.vacant ? "" : ` · ${o.full_name}`}</option>)}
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
    <li className="flex min-h-[60px] items-center gap-3 px-4 py-2.5">
      <Avatar src={p.avatar_url} name={p.display_name} size={40} />
      <Link href={`/u/${p.handle}`} className="min-w-0 flex-1 text-[14px] leading-snug">
        <b className="block truncate">{p.display_name}</b>
        <span className="block truncate text-muted">@{p.handle}</span>
      </Link>
      <button type="button" className="btn-ghost btn-sm flex-none" onClick={onRemove}>{label}</button>
    </li>
  );
}

export function PeopleList({ lang, blocked, muted }: { lang: Lang; blocked: Person[]; muted: Person[] }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const router = useRouter();
  const toast = useToast();
  const [, start] = useSafeTransition();
  const [gone, setGone] = useState<string[]>([]);
  const remove = (key: string, fn: () => Promise<{ ok: boolean }>, done: string) => {
    setGone((g) => [...g, key]);
    const back = () => setGone((g) => g.filter((k) => k !== key));
    start(async () => {
      const r = await fn();
      // The person comes back in the list when it did not go through.
      if (!r.ok) {
        back();
        toast({ text: fr ? "Ça n'a pas marché. Réessayez." : "That didn't work. Try again.", error: true });
        return;
      }
      toast({ text: done });
      router.refresh();
    }, back);
  };
  const b = blocked.filter((p) => !gone.includes(`b${p.id}`));
  const m = muted.filter((p) => !gone.includes(`m${p.id}`));
  const empty = (text: string) => <p className="px-4 py-5 text-center text-[14px] text-muted">{text}</p>;
  return (
    <div>
      <GroupTitle>{t.settings.blocked} {b.length > 0 && <span className="font-normal">· {b.length}</span>}</GroupTitle>
      <Group>
        {b.length ? (
          <ul className="divide-y divide-line">{b.map((p) => <PersonRow key={p.id} p={p} label={fr ? "Débloquer" : "Unblock"} onRemove={() => remove(`b${p.id}`, () => toggleBlock(p.id, false), fr ? `@${p.handle} est débloqué` : `@${p.handle} unblocked`)} />)}</ul>
        ) : empty(fr ? "Vous n'avez bloqué personne." : "You haven't blocked anyone.")}
      </Group>
      <GroupNote>{fr ? "Un compte bloqué ne peut plus vous suivre, vous écrire, vous appeler ni répondre à vos publications. Vous ne voyez plus les siennes." : "A blocked account can no longer follow, message or call you, or reply to your posts. You no longer see theirs."}</GroupNote>

      <GroupTitle>{t.settings.muted} {m.length > 0 && <span className="font-normal">· {m.length}</span>}</GroupTitle>
      <Group>
        {m.length ? (
          <ul className="divide-y divide-line">{m.map((p) => <PersonRow key={p.id} p={p} label={fr ? "Réafficher" : "Unmute"} onRemove={() => remove(`m${p.id}`, () => toggleMute(p.id, false), fr ? `@${p.handle} est réaffiché` : `@${p.handle} unmuted`)} />)}</ul>
        ) : empty(fr ? "Vous n'avez masqué personne." : "You haven't muted anyone.")}
      </Group>
      <GroupNote>{fr ? "Les publications d'un compte masqué n'apparaissent plus dans votre fil. Il n'en sait rien." : "A muted account's posts no longer show in your feed. They are not told."}</GroupNote>
      <GroupNote>{fr ? "Pour bloquer ou masquer quelqu'un, ouvrez son profil et touchez « ⋯ »." : "To block or mute someone, open their profile and tap “⋯”."}</GroupNote>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Account
// ---------------------------------------------------------------------------
/**
 * Sign out. The form stays: signing out also unsubscribes this phone from the account's
 * notifications, which the app watches for by its submit ([data-signout]). The button only asks first.
 */
export function SignOutButton({ lang }: { lang: Lang }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const ask = useConfirm();
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      ref={form}
      data-signout
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void signOutAndLeave();
      }}
    >
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
        className="tap-row flex min-h-[56px] w-full items-center justify-center gap-2 px-4 text-[15px] font-semibold text-orange active:scale-100"
        onClick={async () => {
          haptic("medium");
          const ok = await ask({
            title: fr ? "Se déconnecter ?" : "Sign out?",
            body: fr ? "Vous devrez entrer un nouveau code pour revenir. Ce téléphone ne recevra plus vos notifications." : "You will need a new code to come back. This phone will stop getting your notifications.",
            confirm: t.settings.logout,
            cancel: t.common.cancel,
            danger: true,
          });
          if (ok) form.current?.requestSubmit();
        }}
      >
        {busy ? (fr ? "Déconnexion…" : "Logging out…") : t.settings.logout}
      </button>
    </form>
  );
}

export function DeleteAccount({ lang, handle }: { lang: Lang; handle: string }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const ask = useConfirm();
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState(false);
  const [pending, start] = useSafeTransition();
  const matches = confirm.replace(/^@/, "").toLowerCase() === handle.toLowerCase();

  return (
    <div className="px-4 py-4">
      <p className="text-[15px] font-semibold">{t.settings.delete}</p>
      <p className="mt-0.5 text-[13px] leading-snug text-muted">{t.settings.deleteHelp}</p>
      {!open ? (
        <button type="button" className="btn-ghost btn-sm mt-3 !border-orange/40 !text-orange" onClick={() => setOpen(true)}>{fr ? "Supprimer…" : "Delete…"}</button>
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
            <button type="button" className="btn-ghost btn-sm" onClick={() => { setOpen(false); setConfirm(""); setError(false); }}>{t.common.cancel}</button>
            <button type="submit" className="btn-sm btn bg-orange text-white" disabled={pending || !matches}>{t.settings.delete}</button>
          </div>
        </form>
      )}
    </div>
  );
}
