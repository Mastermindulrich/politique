"use client";

import { nameHelp, nameOk } from "@/lib/names";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { emptyVotingPlace, VotingPlaceFields, votingPlaceComplete, type VotingPlace } from "@/app/components/voting-place";
import { checkHandle } from "@/lib/actions";
import { requestSignupCode } from "@/lib/auth-actions";
import { slugify } from "@/lib/ci-geo";
import { t as dict } from "@/lib/i18n";
import type { AccountType } from "@/lib/types";
import { BirthDateField } from "@/app/components/birth-date";
import { ADULT_AGE, ageOf, MIN_AGE } from "@/lib/age";
import { CodeStep } from "../code-step";
import { ContactField } from "../contact-field";
import { TeenNote, TooYoung } from "@/app/components/teen-notes";
import { LegalLink } from "../legal-link";
import { normalizePhone } from "@/lib/phone";
import { Spinner } from "@/app/components/ui/spinner";
import { useSafeTransition } from "@/lib/safe-transition";

const TYPES: AccountType[] = ["citoyen", "elu", "institution", "media"];
const TYPE_LABELS: Record<"fr" | "en", Record<AccountType, string>> = {
  fr: { citoyen: "Citoyen", elu: "Élu", institution: "Institution", media: "Média" },
  en: { citoyen: "Citizen", elu: "Elected official", institution: "Institution", media: "Media" },
};

export function SignupForm({ lang, phoneEnabled = false, quick }: { lang: "fr" | "en"; phoneEnabled?: boolean; quick?: React.ReactNode }) {
  const t = dict(lang);
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [displayName, setDisplayName] = useState("");
  const [handle, setHandle] = useState("");
  const [handleTouched, setHandleTouched] = useState(false);
  const [handleFree, setHandleFree] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [contactMode, setContactMode] = useState<"email" | "phone">("email");
  const phone = contactMode === "phone" ? normalizePhone(email) : null;
  const [type, setType] = useState<AccountType>("citoyen");
  const [place, setPlace] = useState<VotingPlace>(emptyVotingPlace);
  const [birth, setBirth] = useState("");
  const age = birth ? ageOf(birth) : null;
  const teen = age !== null && age < ADULT_AGE;
  // Under 16: a closed door, said kindly, with no way back to the question.
  const [tooYoung, setTooYoung] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();
  const seq = useRef(0);

  // Suggest a handle from the name until the person edits it.
  useEffect(() => {
    if (!handleTouched) setHandle(slugify(displayName).replace(/-/g, "_").slice(0, 20));
  }, [displayName, handleTouched]);

  // Debounced availability check.
  useEffect(() => {
    setHandleFree(null);
    if (!/^[a-z0-9_]{3,20}$/.test(handle)) return;
    const id = ++seq.current;
    const timer = setTimeout(async () => {
      const free = await checkHandle(handle);
      if (id === seq.current) setHandleFree(free);
    }, 350);
    return () => clearTimeout(timer);
  }, [handle]);

  const handleValid = /^[a-z0-9_]{3,20}$/.test(handle);
  /** The form says what is missing itself, so the browser's own bubble never has to. */
  const emailProblem = () => {
    if (contactMode !== "email") return null;
    const v = email.trim();
    if (!v) return lang === "fr" ? "Tapez votre adresse e-mail." : "Type your email address.";
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : lang === "fr" ? "Cette adresse e-mail n'est pas valide." : "This email address is not valid.";
  };

  const form = () => ({
    email: contactMode === "email" ? email.trim() : undefined,
    phone: phone ?? undefined,
    display_name: displayName.trim(),
    handle,
    lang,
    birth_date: birth,
    vote_region_id: place.vote_region_id as number,
    vote_department_id: place.vote_department_id as number,
    vote_commune_id: place.vote_commune_id,
    vote_locality: place.vote_locality,
    is_registered_voter: place.is_registered_voter && !teen,
  });

  const send = async () => {
    const r = await requestSignupCode(form());
    if (!r.ok) {
      if (r.error === "too_young") {
        setTooYoung(true);
        return false;
      }
      setError(
        r.error === "handle_taken" ? t.auth.handleTaken
          : r.error === "rate" ? (lang === "fr" ? "Trop de tentatives. Patientez une minute avant de réessayer." : "Too many attempts. Wait a minute.")
          : r.error === "closed" ? (lang === "fr" ? "Les inscriptions sont momentanément fermées. Revenez un peu plus tard." : "Sign-ups are closed for the moment. Please come back a little later.")
          : t.auth.error,
      );
      if (r.error === "handle_taken") setStep(1);
      return false;
    }
    return true;
  };

  if (tooYoung) return <TooYoung lang={lang} />;

  const steps = [t.auth.step1, t.auth.step2, t.auth.step3];

  return (
    <div>
      {/* Google / Apple: one tap, then only "where do you vote" is left to answer. */}
      {step === 1 && quick}
      <ol className="mb-6 flex gap-2" aria-label={lang === "fr" ? "Étapes" : "Steps"}>
        {steps.map((label, i) => (
          <li key={label} className="flex-1" aria-current={step === i + 1 ? "step" : undefined}>
            <span className={`block h-1.5 rounded-full ${i + 1 <= step ? "bg-green" : "bg-line"}`} />
            <span className={`mt-1.5 block text-[12px] font-semibold ${i + 1 === step ? "text-ink" : "text-muted"}`}>{label}</span>
          </li>
        ))}
      </ol>

      {step === 1 && (
        <form
          className="flex flex-col gap-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            setError(null);
            if (!nameOk(displayName)) return setError(nameHelp(lang));
            if (!handleValid || handleFree === false) return;
            if (!birth) return setError(lang === "fr" ? "Indiquez votre date de naissance." : "Enter your date of birth.");
            const problem = emailProblem();
            if (problem) return setError(problem);
            if (contactMode === "phone" && !phone) return setError(lang === "fr" ? "Numéro non valide. Exemple : 07 01 02 03 04." : "Invalid number. Example: 07 01 02 03 04.");
            if (age !== null && age < MIN_AGE) {
              // The server remembers the answer for a day before the form closes.
              start(async () => {
                await send();
                setTooYoung(true);
              });
              return;
            }
            setStep(2);
          }}
        >
          <label>
            <span className="label">{t.auth.displayName}</span>
            <input className="input" required minLength={2} maxLength={50} autoFocus autoComplete="name" autoCorrect="off" enterKeyHint="next" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
            {displayName.trim().length > 0 && !nameOk(displayName) && <span className="mt-1 block text-[13px] text-muted">{nameHelp(lang)}</span>}
          </label>
          <label>
            <span className="label">{t.auth.handle}</span>
            <span className="relative block">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[15px] text-muted">@</span>
              <input
                className="input pl-8"
                required
                minLength={3}
                maxLength={20}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                value={handle}
                onChange={(e) => { setHandleTouched(true); setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "")); }}
              />
            </span>
            {handle.length > 0 && !handleValid && <span className="mt-1 block text-[13px] text-muted">{lang === "fr" ? "De 3 à 20 caractères : lettres, chiffres ou _" : "3 to 20 characters: letters, digits, _"}</span>}
            {handleValid && handleFree === false && <span role="alert" className="mt-1 block text-[13px] font-medium text-orange">{t.auth.handleTaken}</span>}
            {handleValid && handleFree === true && <span className="mt-1 block text-[13px] font-medium text-green-deep">{lang === "fr" ? "Disponible" : "Available"}</span>}
          </label>
          <BirthDateField lang={lang} onChange={setBirth} />
          <ContactField lang={lang} phoneEnabled={phoneEnabled} mode={contactMode} setMode={setContactMode} value={email} setValue={setEmail} />
          {contactMode === "phone" && email.trim().length >= 8 && !phone && <span role="alert" className="-mt-3 block text-[13px] font-medium text-orange">{lang === "fr" ? "Numéro non valide. Exemple : 07 01 02 03 04." : "Invalid number. Example: 07 01 02 03 04."}</span>}
          <fieldset>
            <legend className="label">{t.auth.accountType}</legend>
            <div className="grid grid-cols-2 gap-2">
              {TYPES.map((k) => (
                <label key={k} className={`flex h-11 cursor-pointer items-center justify-center rounded-2xl border text-[14px] font-semibold ${type === k ? "border-green bg-green-soft text-green-deep" : "border-line bg-card text-ink hover:bg-paper"}`}>
                  <input type="radio" name="type" className="sr-only" checked={type === k} onChange={() => setType(k)} />
                  {TYPE_LABELS[lang][k]}
                </label>
              ))}
            </div>
            {type !== "citoyen" && (
              <p className="mt-2 text-[13px] leading-relaxed text-muted">
                {lang === "fr"
                  ? "Votre compte démarre comme un compte citoyen. Après l'inscription, vous enverrez vos justificatifs pour obtenir le badge."
                  : "Your account starts as a citizen account. After signing up you will send your documents to get the badge."}
              </p>
            )}
          </fieldset>
          {error && <p role="alert" className="text-[14px] font-medium text-orange">{error}</p>}
          <button type="submit" className="btn-primary" disabled={!handleValid || handleFree === false || (contactMode === "phone" && !phone)}>{t.auth.next}</button>
        </form>
      )}

      {step === 2 && (
        <form
          className="flex flex-col gap-5"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (!votingPlaceComplete(place)) return;
            start(async () => {
              setError(null);
              if (await send()) setStep(3);
            });
          }}
        >
          <VotingPlaceFields value={place} onChange={setPlace} lang={lang} teen={teen} />
          {teen && <TeenNote lang={lang} />}
          {error && <p role="alert" className="text-[14px] font-medium text-orange">{error}</p>}
          <p className="text-[13px] leading-relaxed text-muted">
            {lang === "fr" ? "En créant un compte, vous acceptez les " : "By creating an account you accept the "}
            <LegalLink doc="rules" lang={lang}>{lang === "fr" ? "règles de la communauté" : "community rules"}</LegalLink>
            {lang === "fr" ? " et la " : " and the "}
            <LegalLink doc="privacy" lang={lang}>{lang === "fr" ? "politique de confidentialité" : "privacy policy"}</LegalLink>.
          </p>
          <div className="flex gap-2">
            <button type="button" className="btn-ghost" onClick={() => setStep(1)}>{t.auth.back}</button>
            <button type="submit" className="btn-primary flex-1" disabled={pending || !votingPlaceComplete(place)}>{pending && <Spinner />}<span>{t.auth.create}</span></button>
          </div>
        </form>
      )}

      {step === 3 && (
        <CodeStep
          email={phone ?? email.trim()}
          lang={lang}
          onBack={() => setStep(2)}
          onResend={send}
          signup={form()}
          onDone={() => {
            // Officials, institutions and media go straight to the badge request.
            router.replace(type === "citoyen" ? "/ma-commune" : `/parametres?badge=${type}#verification`);
            router.refresh();
          }}
        />
      )}
    </div>
  );
}
