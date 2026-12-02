"use client";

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
              onClick={() => { setMode(m); setValue(""); }}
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
          <input className="input" type="tel" inputMode="tel" required autoFocus={autoFocus} autoComplete="tel" placeholder="07 01 02 03 04" value={value} onChange={(e) => setValue(e.target.value)} />
          <span className="mt-1.5 block text-[12px] leading-snug text-muted">{fr ? "Le code arrive par WhatsApp, ou par SMS. Depuis l'étranger, tapez l'indicatif (+33…)." : "The code comes by WhatsApp, or by SMS. From abroad, type the country code (+33…)."}</span>
        </label>
      ) : (
        <label>
          <span className="label">{fr ? "Adresse e-mail" : "Email address"}</span>
          <input className="input" type="email" required autoFocus={autoFocus} autoComplete="email" value={value} onChange={(e) => setValue(e.target.value)} />
        </label>
      )}
    </div>
  );
}
