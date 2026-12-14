"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { haptic } from "@/lib/haptics";
import { handoverOffice } from "@/lib/office-actions";
import { useSafeTransition } from "@/lib/safe-transition";
import { useConfirm } from "@/app/components/ui/sheet";

/**
 * Handover ("passation") of an office account to its next holder, the way X hands @POTUS over:
 * the outgoing term's posts move to the account's archives (still public), the team and the
 * personal link are cleared, every device is signed out, and the login moves to the new holder's
 * address when one is given (owner and admins, migration 0034).
 */
export function HandoverButton({ officialId, holder, title, claimed, lang }: { officialId: string; holder: string; title: string; claimed: boolean; lang: "fr" | "en" }) {
  const fr = lang === "fr";
  const router = useRouter();
  const ask = useConfirm();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [start, setStart] = useState(() => new Date().toISOString().slice(0, 10));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, run] = useSafeTransition();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="btn-ghost btn-sm">
        {fr ? "Passation…" : "Handover…"}
      </button>
    );
  }
  return (
    <form
      className="card mt-2 flex w-[min(92vw,360px)] flex-col gap-3 p-3.5 text-left"
      onSubmit={async (e) => {
        e.preventDefault();
        if (name.trim().length < 3) return setMsg({ ok: false, text: fr ? "Tapez le nom du nouveau titulaire." : "Type the new holder's name." });
        const ok = await ask({
          title: fr ? `Passation : ${title}` : `Handover: ${title}`,
          body: claimed
            ? fr
              ? `Les publications de ${holder} passent dans les archives du compte. L'équipe et le compte personnel relié sont retirés, et tous les appareils connectés au compte sont déconnectés.${email ? ` La connexion passe à ${email}.` : ""}`
              : `${holder}'s posts move to the account's archives. The team and the linked personal account are removed, and every device signed in to the account is signed out.${email ? ` The sign-in moves to ${email}.` : ""}`
            : fr
              ? `Le titulaire devient ${name.trim()}.`
              : `The holder becomes ${name.trim()}.`,
          confirm: fr ? "Faire la passation" : "Hand over",
          danger: true,
        });
        if (!ok) return;
        haptic("warning");
        run(async () => {
          const r = await handoverOffice({ officialId, holder: name, start, email });
          if (!r.ok) {
            setMsg({ ok: false, text: fr ? "La passation a échoué." : "The handover failed." });
            return;
          }
          setMsg({
            ok: true,
            text: email && !r.data?.emailMoved
              ? fr ? "Passation faite, mais l'adresse de connexion n'a pas pu changer : réessayez depuis le tableau Supabase." : "Handover done, but the sign-in address could not change: retry from the Supabase dashboard."
              : fr ? "Passation faite." : "Handover done.",
          });
          router.refresh();
        });
      }}
    >
      <p className="text-[14px] font-semibold">{fr ? `Passation · ${title}` : `Handover · ${title}`}</p>
      <p className="text-[13px] text-muted">{fr ? `Titulaire sortant : ${holder}` : `Outgoing holder: ${holder}`}</p>
      <label>
        <span className="label">{fr ? "Nouveau titulaire" : "New holder"}</span>
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder={fr ? "Prénom et nom" : "Full name"} />
      </label>
      <label>
        <span className="label">{fr ? "Début du mandat" : "Term starts"}</span>
        <input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
      </label>
      {claimed && (
        <label>
          <span className="label">{fr ? "Adresse de connexion du compte (celle de l'institution)" : "Account's sign-in address (the institution's)"}</span>
          <input className="input" type="email" inputMode="email" autoCapitalize="none" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="mairie.commune@…" />
          <span className="mt-1 block text-[12px] text-muted">{fr ? "Laisser vide si l'adresse ne change pas (déjà celle de la mairie)." : "Leave empty if the address stays (already the town hall's)."}</span>
        </label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-ghost h-10" onClick={() => setOpen(false)}>{fr ? "Fermer" : "Close"}</button>
        <button type="submit" className="btn-primary h-10" disabled={pending}>{fr ? "Passation" : "Hand over"}</button>
      </div>
      {msg && <p role="status" className={`rounded-xl px-3 py-2 text-[13px] ${msg.ok ? "bg-green-soft text-green-deep" : "bg-orange-soft text-orange"}`}>{msg.text}</p>}
    </form>
  );
}
