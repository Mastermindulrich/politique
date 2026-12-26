"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { emptyVotingPlace, VotingPlaceFields, votingPlaceComplete, type VotingPlace } from "@/app/components/voting-place";
import { completeOnboarding, setDisplayName, submitBirthDate, updatePrivateProfile } from "@/lib/actions";
import { BirthDateField } from "@/app/components/birth-date";
import { TooYoung } from "@/app/components/teen-notes";
import { t as dict } from "@/lib/i18n";
import { nameHelp, nameOk } from "@/lib/names";
import { Spinner } from "@/app/components/ui/spinner";
import { useSafeTransition } from "@/lib/safe-transition";

/** Asks what an account is still missing: a real name, where the person votes, or both. */
export function WelcomeForm({ lang, askName = false, askPlace = true, teen = false }: { teen?: boolean; lang: "fr" | "en"; askName?: boolean; askPlace?: boolean }) {
  const t = dict(lang);
  const router = useRouter();
  const [name, setName] = useState("");
  const [place, setPlace] = useState<VotingPlace>(emptyVotingPlace);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();
  const ready = (!askName || nameOk(name)) && (!askPlace || votingPlaceComplete(place));
  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // The form says what is still missing itself, so the browser's own bubble never has to.
        if (askName && !nameOk(name)) return setError(nameHelp(lang));
        if (!ready) return;
        start(async () => {
          setError(null);
          if (askName) {
            const n = await setDisplayName(name);
            if (!n.ok) return setError(n.error === "invalid_name" ? nameHelp(lang) : n.error === "reserved_name" ? (lang === "fr" ? "Ce nom est réservé." : "This name is reserved.") : t.auth.error);
          }
          if (askPlace) {
            const r = await updatePrivateProfile({ ...place, is_registered_voter: place.is_registered_voter && !teen, vote_locality: place.vote_locality.trim() || null });
            if (!r.ok) return setError(t.auth.error);
          }
          await completeOnboarding();
          router.replace("/ma-commune");
          router.refresh();
        });
      }}
    >
      {askName && (
        <label>
          <span className="label">{t.auth.displayName}</span>
          <input className="input" required minLength={2} maxLength={50} autoFocus autoComplete="name" autoCorrect="off" enterKeyHint={askPlace ? "next" : "done"} value={name} onChange={(e) => setName(e.target.value)} />
          {name.trim().length > 0 && !nameOk(name) && <span className="mt-1 block text-[13px] text-muted">{nameHelp(lang)}</span>}
        </label>
      )}
      {askPlace && <VotingPlaceFields value={place} onChange={setPlace} lang={lang} teen={teen} />}
      {error && <p role="alert" className="text-[14px] font-medium text-orange">{error}</p>}
      <button type="submit" className="btn-primary" disabled={pending || !ready}>{pending && <Spinner />}<span>{t.auth.next}</span></button>
    </form>
  );
}

/** The birth date alone, before anything else: accounts from Google or Apple, or a phone that says "under 18". */
export function BirthForm({ lang }: { lang: "fr" | "en" }) {
  const t = dict(lang);
  const router = useRouter();
  const [birth, setBirth] = useState("");
  const [closed, setClosed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();
  if (closed) return <TooYoung lang={lang} />;
  return (
    <form
      className="flex flex-col gap-5"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!birth) return;
        start(async () => {
          setError(null);
          const r = await submitBirthDate(birth);
          if (!r.ok) return setError(t.auth.error);
          // The page comes back with what is still missing, or leads into the app.
          if (r.data === "too_young") setClosed(true);
          router.refresh();
        });
      }}
    >
      <BirthDateField lang={lang} onChange={setBirth} />
      {error && <p role="alert" className="text-[14px] font-medium text-orange">{error}</p>}
      <button type="submit" className="btn-primary" disabled={pending || !birth}>{pending && <Spinner />}<span>{t.auth.next}</span></button>
    </form>
  );
}
