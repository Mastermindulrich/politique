"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { startOAuth, usableProviders, type Provider } from "@/lib/oauth";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Spinner } from "@/app/components/ui/spinner";

export type Linked = { provider: string; email: string | null };

const NAME: Record<Provider, string> = { google: "Google", apple: "Apple" };

/**
 * Settings > Account and sign-in: attach Google or Apple to the account, so that "Continue with
 * Google / Apple" opens THIS account even when the Google or Apple address is not the account's
 * e-mail (another Gmail, Apple's "Hide my e-mail"). Same address: nothing to do, the sign-in
 * finds the account by itself.
 */
export function LinkedAccounts({ lang, enabled, linked, total }: { lang: "fr" | "en"; enabled: Provider[]; linked: Linked[]; total: number }) {
  const fr = lang === "fr";
  const router = useRouter();
  const params = useSearchParams();
  const [shown, setShown] = useState<Provider[]>([]);
  const [busy, setBusy] = useState<Provider | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => setShown(usableProviders(enabled)), [enabled]);

  // Back from Google / Apple (/auth/confirm adds ?liaison=…).
  useEffect(() => {
    const r = params.get("liaison");
    if (!r) return;
    const text: Record<string, string> = fr
      ? { ok: "C'est lié : vous pouvez maintenant vous connecter à ce compte avec ce bouton.", annule: "Liaison annulée.", deja: "Ce compte Google ou Apple est déjà lié à un autre compte POLITIQUE. Connectez-vous à cet autre compte pour le retirer d'abord.", fournisseur: "La liaison n'a pas abouti. Réessayez.", lien: "La liaison n'a pas abouti. Réessayez." }
      : { ok: "Linked: you can now log in to this account with that button.", annule: "Linking cancelled.", deja: "This Google or Apple account is already linked to another POLITIQUE account. Log in to that account to remove it first.", fournisseur: "Linking did not go through. Try again.", lien: "Linking did not go through. Try again." };
    setMsg({ ok: r === "ok", text: text[r] ?? text.fournisseur });
    // Clean the address so a reload does not show the message again.
    const u = new URL(window.location.href);
    u.searchParams.delete("liaison");
    window.history.replaceState(window.history.state, "", u.pathname + u.search + u.hash);
  }, [params, fr]);

  const rows = enabled.filter((p) => shown.includes(p) || linked.some((l) => l.provider === p));
  if (!rows.length) return null;

  const link = async (p: Provider) => {
    setMsg(null);
    setBusy(p);
    const r = await startOAuth(p, "/parametres#compte", "link").catch(() => "failed" as const);
    if (r !== "redirecting") setBusy(null);
    if (r === "failed") setMsg({ ok: false, text: fr ? "La liaison n'a pas abouti. Réessayez." : "Linking did not go through. Try again." });
  };

  const unlink = async (p: Provider) => {
    setMsg(null);
    setBusy(p);
    try {
      const supabase = supabaseBrowser();
      const { data } = await supabase.auth.getUserIdentities();
      const all = data?.identities ?? [];
      const id = all.find((i: { provider: string }) => i.provider === p);
      // Never remove the last way in.
      if (!id || all.length < 2) throw new Error("last");
      const { error } = await supabase.auth.unlinkIdentity(id);
      if (error) throw error;
      setMsg({ ok: true, text: fr ? `${NAME[p]} n'ouvre plus ce compte.` : `${NAME[p]} no longer opens this account.` });
      router.refresh();
    } catch {
      setMsg({ ok: false, text: fr ? "Impossible de retirer cette connexion pour le moment." : "This sign-in method could not be removed right now." });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {rows.map((p) => {
        const l = linked.find((x) => x.provider === p);
        return (
          <div key={p} className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 text-[15px]">
              <span className="block text-[13px] text-muted">{NAME[p]}</span>
              <b className="break-all">{l ? l.email || (fr ? "Lié" : "Linked") : fr ? "Non lié" : "Not linked"}</b>
            </p>
            {l ? (
              total > 1 && (
                <button type="button" className="btn-ghost btn-sm" disabled={busy !== null} onClick={() => void unlink(p)}>
                  {busy === p && <Spinner className="h-4 w-4" />}
                  <span>{fr ? "Retirer" : "Remove"}</span>
                </button>
              )
            ) : (
              shown.includes(p) && (
                <button type="button" className="btn-ghost btn-sm" disabled={busy !== null} onClick={() => void link(p)}>
                  {busy === p && <Spinner className="h-4 w-4" />}
                  <span>{fr ? "Lier" : "Link"}</span>
                </button>
              )
            )}
          </div>
        );
      })}
      {msg && <p role={msg.ok ? "status" : "alert"} className={`text-[14px] font-medium ${msg.ok ? "text-green-deep" : "text-orange"}`}>{msg.text}</p>}
    </div>
  );
}
