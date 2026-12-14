"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { haptic } from "@/lib/haptics";
import type { Acting } from "@/lib/office-acting";
import { roleLabel } from "@/lib/office-acting";
import { loadMyOffices, switchAccount } from "@/lib/office-actions";
import type { MyOffice } from "@/lib/supabase/server";
import { Avatar } from "../ui/avatar";
import { I } from "../ui/icons";

/**
 * Switching between one's own account and the office accounts one works for (X's Delegate, Ulrich
 * 2026-12-14). The list is asked for when the menu opens, so pages cost nothing more. A switch
 * loads the app again from scratch: every screen, live channel and the browser's database client
 * then belong to the account just chosen.
 */
export async function goTo(officialId: string | null, to = "/accueil") {
  haptic("medium");
  const r = await switchAccount(officialId);
  if (!r.ok) return false;
  window.location.assign(to);
  return true;
}

type Me = { id: string; handle: string; display_name: string; avatar_url: string | null };

/** The accounts part of the menu: who you are now, and the other accounts you can switch to. */
export function AccountsList({ lang, current, self, onPicked }: { lang: "fr" | "en"; current: string | null; self: Me; onPicked?: () => void }) {
  const fr = lang === "fr";
  const [offices, setOffices] = useState<MyOffice[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    loadMyOffices().then((o) => alive && setOffices(o), () => alive && setOffices([]));
    return () => {
      alive = false;
    };
  }, []);

  const accepted = (offices ?? []).filter((o) => o.accepted);
  const invites = (offices ?? []).filter((o) => !o.accepted);
  if (!current && accepted.length === 0 && invites.length === 0) return null;

  const pick = async (id: string | null) => {
    setBusy(id ?? "self");
    onPicked?.();
    if (!(await goTo(id))) setBusy(null);
  };

  return (
    <div data-tour="accounts">
      <p className="px-3 pb-1 pt-2 text-[13px] font-semibold uppercase tracking-wide text-muted">{fr ? "Changer de compte" : "Switch account"}</p>
      <ul>
        {current && (
          <li>
            <button type="button" onClick={() => pick(null)} disabled={busy !== null} className="tap-row flex min-h-[60px] w-full items-center gap-3 rounded-2xl px-3 py-2 text-left active:scale-100">
              <Avatar src={self.avatar_url} name={self.display_name} size={36} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{self.display_name}</span>
                <span className="block truncate text-[13px] text-muted">{fr ? "Mon compte personnel" : "My personal account"} · @{self.handle}</span>
              </span>
              {busy === "self" ? <Dots /> : <I.back className="h-5 w-5 rotate-180 text-muted" />}
            </button>
          </li>
        )}
        {accepted.filter((o) => o.official_id !== current).map((o) => (
          <li key={o.official_id}>
            <button type="button" data-tour="account-office" onClick={() => pick(o.official_id)} disabled={busy !== null} className="tap-row flex min-h-[60px] w-full items-center gap-3 rounded-2xl px-3 py-2 text-left active:scale-100">
              <span className="relative">
                <Avatar src={o.avatar_url} name={o.display_name} size={36} />
                <span className="absolute -bottom-1 -right-1 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-green text-white ring-2 ring-[var(--card,#fff)]">
                  <I.landmark className="h-[11px] w-[11px]" />
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-semibold">{o.title || o.display_name}</span>
                <span className="block truncate text-[13px] text-muted">@{o.handle} · {roleLabel(o.role, fr)}</span>
              </span>
              {busy === o.official_id ? <Dots /> : <I.back className="h-5 w-5 rotate-180 text-muted" />}
            </button>
          </li>
        ))}
        {invites.length > 0 && (
          <li>
            <Link href="/parametres#fonctions" onClick={onPicked} className="tap-row flex min-h-[56px] items-center gap-3 rounded-2xl px-3 text-[15px] font-medium active:scale-100">
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-orange-soft text-orange"><I.mail className="h-5 w-5" /></span>
              <span className="min-w-0 flex-1">
                {fr ? `${invites.length} invitation${invites.length > 1 ? "s" : ""} à rejoindre une équipe` : `${invites.length} team invitation${invites.length > 1 ? "s" : ""}`}
              </span>
              <span className="flex h-[22px] min-w-[22px] items-center justify-center rounded-full bg-orange px-1.5 text-[12px] font-bold text-white">{invites.length}</span>
            </Link>
          </li>
        )}
      </ul>
    </div>
  );
}

function Dots() {
  return <span className="h-5 w-5 animate-spin rounded-full border-2 border-line border-t-green" aria-hidden="true" />;
}

/**
 * The strip above every screen while a member works for an office account: it says for which
 * office, as whom, and takes them back to their own account in one tap.
 */
export function ActingBar({ acting, lang, name }: { acting: Acting; lang: "fr" | "en"; name: string }) {
  const fr = lang === "fr";
  const [busy, setBusy] = useState(false);
  return (
    <div data-tour="acting-bar" role="status" className="sticky top-0 z-50 flex items-center gap-2.5 bg-green-deep px-3 py-2 text-white" style={{ paddingTop: "max(0.5rem, env(safe-area-inset-top))" }}>
      <Avatar src={acting.by.avatar_url} name={acting.by.display_name} size={26} className="ring-2 ring-white/40" />
      <p className="min-w-0 flex-1 text-[13px] leading-tight">
        <span className="block truncate font-semibold">{fr ? `Vous agissez pour ${name}` : `You are acting for ${name}`}</span>
        <span className="block truncate opacity-80">
          {acting.by.display_name} · {roleLabel(acting.role, fr)}
        </span>
      </p>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          if (!(await goTo(null))) setBusy(false);
        }}
        className="flex h-9 flex-none items-center rounded-full bg-white px-3.5 text-[13px] font-bold text-green-deep active:scale-95"
      >
        {busy ? <Dots /> : fr ? "Mon compte" : "My account"}
      </button>
    </div>
  );
}

/** Wide screens: a button beside the account at the bottom of the left rail opens the same list. */
export function DesktopSwitcher({ lang, current, self }: { lang: "fr" | "en"; current: string | null; self: Me }) {
  const fr = lang === "fr";
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open]);
  return (
    <div className="relative">
      <button type="button" data-tour="nav-accounts" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={fr ? "Changer de compte" : "Switch account"} title={fr ? "Changer de compte" : "Switch account"} className="tap flex h-10 w-10 items-center justify-center rounded-full text-muted hover:bg-paper">
        <I.people className="h-5 w-5" />
      </button>
      {open && (
        <>
          <button type="button" aria-hidden="true" tabIndex={-1} className="fixed inset-0 z-40 cursor-default" onClick={() => setOpen(false)} />
          <div className="card absolute bottom-12 left-0 z-50 w-[320px] p-2 shadow-xl">
            <AccountsList lang={lang} current={current} self={self} onPicked={() => setOpen(false)} />
            <Link href="/parametres#fonctions" onClick={() => setOpen(false)} className="tap-row flex min-h-[48px] items-center gap-3 rounded-2xl px-3 text-[14px] font-medium text-muted active:scale-100">
              <I.landmark className="h-5 w-5" /> {fr ? "Comptes de fonction et équipes" : "Office accounts and teams"}
            </Link>
          </div>
        </>
      )}
    </div>
  );
}

/**
 * The cookie names an office this member no longer works for (removed from its team, or the
 * office changed hands): it goes, and the page loads again on their own account.
 */
export function ForgetActing() {
  useEffect(() => {
    document.cookie = "pq-act=; path=/; max-age=0; samesite=lax";
    try {
      if (sessionStorage.getItem("pq-act-forgot")) return;
      sessionStorage.setItem("pq-act-forgot", "1");
    } catch {}
    window.location.reload();
  }, []);
  return null;
}
