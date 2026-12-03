"use client";

import { useRef, useState } from "react";

/** E-mail or phone: the two ways to receive a log-in code. The phone tab shows only when phone log-in is on. */
export function ContactField({ lang, phoneEnabled, mode, setMode, value, setValue, autoFocus }: {
  lang: "fr" | "en";
  phoneEnabled: boolean;
  mode: "email" | "phone";
  setMode: (m: "email" | "phone") => void;
  value: string;
  setValue: (v: string) => void;
  autoFocus?: boolean;
}) {
  const fr = lang === "fr";
  // What was typed in the tab that is not showing. Switching tabs used to wipe the field, so
  // glancing at the other way of signing in cost you the address you had already typed.
  const [kept, setKept] = useState("");
  const emailRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);

  const switchTo = (m: "email" | "phone") => {
    if (m === mode) return;
    setKept(value);
    setValue(kept);
    setMode(m);
    // The field is only on screen after the switch has been painted.
    window.setTimeout(() => (m === "phone" ? phoneRef : emailRef).current?.focus(), 0);
  };

  return (
    <div>
      {phoneEnabled && (
        <div role="tablist" aria-label={fr ? "Recevoir le code par" : "Get the code by"} className="mb-3 grid grid-cols-2 gap-1 rounded-2xl bg-paper p-1">
          {(["email", "phone"] as const).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => switchTo(m)}
              className={`h-10 rounded-xl text-[14px] font-semibold ${mode === m ? "bg-card text-ink shadow-sm" : "text-muted"}`}
            >
              {m === "email" ? (fr ? "E-mail" : "Email") : fr ? "Téléphone" : "Phone"}
            </button>
          ))}
        </div>
      )}
      {mode === "phone" ? (
        <label>
          <span className="label">{fr ? "Numéro de téléphone" : "Phone number"}</span>
          <input ref={phoneRef} className="input" type="tel" inputMode="tel" enterKeyHint="send" required autoFocus={autoFocus} autoComplete="tel" autoCapitalize="none" autoCorrect="off" spellCheck={false} placeholder="07 01 02 03 04" value={value} onChange={(e) => setValue(e.target.value)} />
          <span className="mt-1.5 block text-[12px] leading-snug text-muted">{fr ? "Le code arrive par WhatsApp, ou par SMS. Depuis l'étranger, tapez l'indicatif (+33…)." : "The code comes by WhatsApp, or by SMS. From abroad, type the country code (+33…)."}</span>
        </label>
      ) : (
        <label>
          <span className="label">{fr ? "Adresse e-mail" : "Email address"}</span>
          <input ref={emailRef} className="input" type="email" inputMode="email" enterKeyHint="send" required autoFocus={autoFocus} autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      )}
    </div>
  );
}
