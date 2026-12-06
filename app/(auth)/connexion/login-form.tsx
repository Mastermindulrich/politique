"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { requestLoginCode, requestPhoneLoginCode } from "@/lib/auth-actions";
import { t as dict } from "@/lib/i18n";
import { normalizePhone } from "@/lib/phone";
import { CodeStep } from "../code-step";
import { ContactField } from "../contact-field";
import { Spinner } from "@/app/components/ui/spinner";
import { useSafeTransition } from "@/lib/safe-transition";

export function LoginForm({ lang, next, phoneEnabled = false }: { lang: "fr" | "en"; next: string; phoneEnabled?: boolean }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const router = useRouter();
  const [mode, setMode] = useState<"email" | "phone">("email");
  const [value, setValue] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();

  const message = (code: string) =>
    code === "no_account"
      ? mode === "phone"
        ? fr ? "Aucun compte n'utilise ce numéro. Connectez-vous par e-mail, puis ajoutez votre numéro dans les paramètres, ou créez un compte." : "No account uses this number. Log in by email and add your number in Settings, or create an account."
        : fr ? "Aucun compte n'est associé à cette adresse. Créez-en un." : "No account with this address. Create one."
      : code === "rate"
        ? fr ? "Trop de tentatives. Patientez une minute avant de réessayer." : "Too many attempts. Wait a minute."
        : code === "invalid" && mode === "phone"
          ? fr ? "Ce numéro n'est pas valide. Exemple : 07 01 02 03 04." : "This number is not valid. Example: 07 01 02 03 04."
          : t.auth.error;

  const request = (to: string) => (to.includes("@") ? requestLoginCode(to, lang) : requestPhoneLoginCode(to));

  /** The form says what is wrong itself, so the browser's own bubble never has to. */
  const emailProblem = (v: string) =>
    !v ? (fr ? "Tapez votre adresse e-mail." : "Type your email address.")
      : !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? (fr ? "Cette adresse e-mail n'est pas valide." : "This email address is not valid.")
        : null;

  if (sentTo) {
    return (
      <CodeStep
        email={sentTo}
        lang={lang}
        onBack={() => setSentTo(null)}
        onResend={async () => (await request(sentTo)).ok}
        onDone={() => { router.replace(next); router.refresh(); }}
      />
    );
  }

  return (
    <form
      className="flex flex-col gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        if (mode === "email") {
          const problem = emailProblem(value.trim());
          if (problem) return setError(problem);
        }
        start(async () => {
          setError(null);
          const to = mode === "phone" ? normalizePhone(value) : value.trim();
          if (!to) return setError(message("invalid"));
          const r = await request(to);
          if (!r.ok) return setError(message(r.error));
          setSentTo(to);
        });
      }}
    >
      <ContactField lang={lang} phoneEnabled={phoneEnabled} mode={mode} setMode={setMode} value={value} setValue={setValue} autoFocus />
      {error && <p role="alert" className="text-[14px] font-medium text-orange">{error}</p>}
      <button type="submit" className="btn-primary" disabled={pending}>{pending && <Spinner />}<span>{t.auth.sendCode}</span></button>
    </form>
  );
}
