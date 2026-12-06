"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { confirmPhoneLink, requestPhoneLink } from "@/lib/auth-actions";
import { CODE_MIN, codeDigits, shouldAutoSubmit } from "@/lib/otp-input";
import { formatPhone, normalizePhone } from "@/lib/phone";
import { useSafeTransition } from "@/lib/safe-transition";

/** Add a phone number to log in with a code by WhatsApp or SMS, as well as by e-mail. */
export function PhoneLink({ lang, current }: { lang: "fr" | "en"; current: string | null }) {
  const fr = lang === "fr";
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useSafeTransition();
  const form = useRef<HTMLFormElement>(null);

  if (!open) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[15px]">
          <span className="block text-[13px] text-muted">{fr ? "Téléphone (connexion par WhatsApp ou SMS)" : "Phone (log in by WhatsApp or SMS)"}</span>
          <b>{current ? formatPhone(`+${current.replace(/^\+/, "")}`) : fr ? "Aucun" : "None"}</b>
        </p>
        <button type="button" className="btn-ghost btn-sm" onClick={() => setOpen(true)}>{current ? (fr ? "Changer" : "Change") : fr ? "Ajouter" : "Add"}</button>
      </div>
    );
  }
  return (
    <form
      ref={form}
      className="flex flex-col gap-3"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        // Each case says what is wrong here, so the browser's own bubble never has to.
        if (sent && code.length < CODE_MIN) return setMsg(fr ? "Tapez tous les chiffres du code reçu." : "Type every digit of the code you received.");
        if (!sent && !value.trim()) return setMsg(fr ? "Tapez votre numéro de téléphone." : "Type your phone number.");
        start(async () => {
          setMsg(null);
          if (!sent) {
            const p = normalizePhone(value);
            if (!p) return setMsg(fr ? "Numéro non valide. Exemple : 07 01 02 03 04." : "Invalid number. Example: 07 01 02 03 04.");
            const r = await requestPhoneLink(p);
            if (!r.ok) return setMsg(r.error === "handle_taken" ? (fr ? "Ce numéro est déjà utilisé par un autre compte." : "This number is already used by another account.") : r.error === "rate" ? (fr ? "Trop de tentatives. Patientez un peu." : "Too many attempts. Wait a little.") : fr ? "L'envoi a échoué." : "Sending failed.");
            setSent(p);
          } else {
            const r = await confirmPhoneLink(sent, code);
            if (!r.ok) return setMsg(fr ? "Ce code est incorrect ou a expiré." : "Invalid or expired code.");
            setOpen(false); setSent(null); setCode(""); setValue("");
            router.refresh();
          }
        });
      }}
    >
      {!sent ? (
        <label>
          <span className="label">{fr ? "Numéro de téléphone" : "Phone number"}</span>
          <input className="input" type="tel" inputMode="tel" enterKeyHint="send" autoComplete="tel" autoCapitalize="none" autoCorrect="off" spellCheck={false} required placeholder="07 01 02 03 04" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      ) : (
        <label>
          <span className="label">{fr ? `Code envoyé au ${formatPhone(sent)}` : `Code sent to ${formatPhone(sent)}`}</span>
          <input
            className="input text-center font-display text-[20px] tracking-[0.3em]"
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
              setMsg(null);
              // The phone fills the code in by itself: it should not then wait for a tap.
              if (shouldAutoSubmit(code, digits)) window.setTimeout(() => form.current?.requestSubmit(), 0);
            }}
          />
        </label>
      )}
      {msg && <p role="alert" className="text-[14px] font-medium text-orange">{msg}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-ghost btn-sm" onClick={() => { setOpen(false); setSent(null); setMsg(null); }}>{fr ? "Annuler" : "Cancel"}</button>
        <button type="submit" className="btn-primary btn-sm" disabled={pending || (sent !== null && code.length < CODE_MIN)}>{sent ? (fr ? "Valider" : "Confirm") : fr ? "Recevoir un code" : "Send a code"}</button>
      </div>
    </form>
  );
}
