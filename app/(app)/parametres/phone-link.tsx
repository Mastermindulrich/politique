"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { confirmPhoneLink, requestPhoneLink } from "@/lib/auth-actions";
import { formatPhone, normalizePhone } from "@/lib/phone";

/** Add a phone number to log in with a code by WhatsApp or SMS, as well as by e-mail. */
export function PhoneLink({ lang, current }: { lang: "fr" | "en"; current: string | null }) {
  const fr = lang === "fr";
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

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
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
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
          <input className="input" type="tel" inputMode="tel" autoComplete="tel" required placeholder="07 01 02 03 04" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      ) : (
        <label>
          <span className="label">{fr ? `Code envoyé au ${formatPhone(sent)}` : `Code sent to ${formatPhone(sent)}`}</span>
          <input className="input text-center font-display text-[20px] tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code" required maxLength={9} value={code} onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ""))} />
        </label>
      )}
      {msg && <p role="alert" className="text-[14px] font-medium text-orange">{msg}</p>}
      <div className="flex gap-2">
        <button type="button" className="btn-ghost btn-sm" onClick={() => { setOpen(false); setSent(null); setMsg(null); }}>{fr ? "Annuler" : "Cancel"}</button>
        <button type="submit" className="btn-primary btn-sm" disabled={pending}>{sent ? (fr ? "Valider" : "Confirm") : fr ? "Recevoir un code" : "Send a code"}</button>
      </div>
    </form>
  );
}
