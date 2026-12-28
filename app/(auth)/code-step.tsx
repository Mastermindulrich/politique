"use client";

import { useEffect, useRef, useState } from "react";
import { verifyCode } from "@/lib/auth-actions";
import { t as dict } from "@/lib/i18n";
import { CODE_MIN, codeDigits, shouldAutoSubmit } from "@/lib/otp-input";
import { formatPhone } from "@/lib/phone";
import { Spinner } from "@/app/components/ui/spinner";
import { useSafeTransition } from "@/lib/safe-transition";

/** How long before a second code can be asked for. */
const RESEND_WAIT = 30;

/** Second half of both log-in and sign-up: type the code received by email. */
export function CodeStep({ email, lang, onDone, onResend, onBack, signup }: { email: string; lang: "fr" | "en"; onDone: () => void; onResend: () => Promise<boolean>; onBack: () => void; signup?: Parameters<typeof verifyCode>[2] }) {
  const t = dict(lang);
  const fr = lang === "fr";
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [left, setLeft] = useState(0);
  const [pending, start] = useSafeTransition();
  const form = useRef<HTMLFormElement>(null);
  const byPhone = !email.includes("@");

  // Counts the wait down so the button can say how long is left instead of just being dead.
  useEffect(() => {
    if (left <= 0) return;
    const id = window.setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(id);
  }, [left]);

  // One check at a time: the phone's autofill submits by itself, and a tap on Enter right after
  // used to send the same code twice, the second one then answering "invalid code" (a code works once).
  const busy = useRef(false);
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy.current || pending) return;
    if (code.length < CODE_MIN) return setError(fr ? "Tapez tous les chiffres du code reçu." : "Type every digit of the code you received.");
    busy.current = true;
    start(async () => {
      setError(null);
      const r = await verifyCode(email, code, signup).catch((err) => { busy.current = false; throw err; });
      // Signed in: stays busy while the next page opens.
      if (!r.ok) busy.current = false;
      if (!r.ok) return setError(r.error === "too_young" ? (fr ? "Il faut avoir 16 ans pour s'inscrire." : "You need to be 16 to join.") : r.error === "rate" ? (fr ? "Trop de tentatives. Patientez quelques minutes avant de réessayer." : "Too many attempts. Wait a few minutes before trying again.") : t.auth.invalidCode);
      onDone();
    });
  };

  return (
    <form ref={form} noValidate onSubmit={submit} className="flex flex-col gap-4">
      <p className="text-[15px] text-muted">
        {t.auth.codeSent} <b className="inline-block max-w-full break-all align-bottom text-ink">{byPhone ? formatPhone(email) : email}</b>{byPhone ? (fr ? " par WhatsApp ou SMS" : " by WhatsApp or SMS") : ""}.
      </p>
      <label>
        <span className="label">{byPhone ? (fr ? "Code reçu" : "Code received") : t.auth.code}</span>
        <input
          className="input text-center font-display text-[22px] tracking-[0.3em]"
          inputMode="numeric"
          enterKeyHint="done"
          autoComplete="one-time-code"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          autoFocus
          value={code}
          onChange={(e) => {
            const digits = codeDigits(e.target.value);
            setCode(digits);
            setError(null);
            // The phone fills the code in by itself: the step should not then wait for a tap.
            if (shouldAutoSubmit(code, digits)) window.setTimeout(() => form.current?.requestSubmit(), 0);
          }}
        />
      </label>
      {!byPhone && <p className="text-[13px] text-muted">{t.auth.spamHint}</p>}
      {error && <p role="alert" className="text-[14px] font-medium text-orange">{error}</p>}
      <button type="submit" className="btn-primary" disabled={pending || code.length < CODE_MIN}>{pending && <Spinner />}<span>{t.auth.verify}</span></button>
      <div className="flex items-center justify-between text-[14px]">
        <button type="button" className="text-action !text-muted" onClick={onBack}>{t.auth.back}</button>
        <button
          type="button"
          className="text-action disabled:opacity-60"
          disabled={pending || left > 0}
          onClick={() => start(async () => {
            if (await onResend()) setLeft(RESEND_WAIT);
            else setError(t.auth.error);
          })}
        >
          {left > 0 ? `${t.auth.resend} · ${left} s` : t.auth.resend}
        </button>
      </div>
    </form>
  );
}
