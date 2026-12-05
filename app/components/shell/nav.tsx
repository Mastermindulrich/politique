"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { signOut } from "@/lib/actions";
import { haptic } from "@/lib/haptics";
import { Sheet, useConfirm, useScrollLock } from "../ui/sheet";
import { t as dict } from "@/lib/i18n";
import { site } from "@/lib/content";
import { useUnread } from "@/lib/unread-store";
import { Composer } from "../composer";
import { LangSwitch } from "../lang-switch";
import { Avatar } from "../ui/avatar";
import { I } from "../ui/icons";

type Unread = { notifications: number; messages: number };
/**
 * Main tabs whose whole page is fetched ahead of time, so a tap shows it at once instead of
 * waiting on the server (300-700 ms per tap from Canada or Abidjan). Kept at most 30 s old
 * (next.config staleTimes). Notifications and messages are left out: they must be live.
 */
const warm = (href: string) => href === "/accueil" || href === "/explorer" || href === "/decouvertes" || href === "/ma-commune" || href === "/elus" || href.startsWith("/u/");

type Item = { href: string; label: string; icon: keyof typeof I; badge?: number; match?: string[] };
type Lang = "fr" | "en";

const NONE: Unread = { notifications: 0, messages: 0 };

/** The screens the bottom bar leads to: only these remember where they had got to. */
const TAB_ROOTS = new Set(["/accueil", "/explorer", "/ma-commune", "/notifications", "/messages", "/decouvertes", "/elus", "/demarches", "/bibliotheque", "/connexion"]);

/** Where each tab had got to, so switching tabs never loses your place. */
const SCROLL = "tab-scroll:";
function rememberScroll(path: string) {
  try {
    sessionStorage.setItem(SCROLL + path, String(window.scrollY));
  } catch {}
}
function takeScroll(path: string): number {
  try {
    const v = sessionStorage.getItem(SCROLL + path);
    if (v === null) return 0;
    sessionStorage.removeItem(SCROLL + path);
    return Number(v) || 0;
  } catch {
    return 0;
  }
}

function items(lang: Lang, handle: string | null, unread: Unread, isModerator: boolean, signedIn: boolean, isStaff = false): Item[] {
  const t = dict(lang).nav;
  const pub: Item[] = [
    { href: signedIn ? "/accueil" : "/explorer", label: signedIn ? t.home : t.explore, icon: signedIn ? "home" : "search" },
  ];
  if (!signedIn) return [...pub, { href: "/decouvertes", label: lang === "fr" ? "Découvertes" : "Discoveries", icon: "pin" }, { href: "/elus", label: t.officials, icon: "landmark" }, { href: "/demarches", label: lang === "fr" ? "Démarches" : "Procedures", icon: "clipboard" }, { href: "/bibliotheque", label: lang === "fr" ? "Bibliothèque" : "Library", icon: "book" }];
  return [
    ...pub,
    { href: "/explorer", label: t.explore, icon: "search", match: ["/explorer", "/t/"] },
    { href: "/decouvertes", label: lang === "fr" ? "Découvertes" : "Discoveries", icon: "pin" },
    { href: "/ma-commune", label: lang === "fr" ? "Ma commune" : "My commune", icon: "landmark", match: ["/ma-commune", "/mes-elus", "/elus", "/interpellations", "/barometre", "/idees"] },
    { href: "/demarches", label: lang === "fr" ? "Démarches" : "Procedures", icon: "clipboard" },
    { href: "/bibliotheque", label: lang === "fr" ? "Bibliothèque" : "Library", icon: "book" },
    { href: "/notifications", label: t.notifications, icon: "bell", badge: unread.notifications },
    { href: "/messages", label: t.messages, icon: "mail", badge: unread.messages },
    { href: "/signets", label: t.bookmarks, icon: "bookmark" },
    { href: `/u/${handle}`, label: t.profile, icon: "user" },
    { href: "/parametres", label: t.settings, icon: "settings" },
    ...(isModerator ? [{ href: "/admin", label: t.admin, icon: "shield" as const }] : []),
    ...(isStaff ? [{ href: "/controle", label: lang === "fr" ? "Centre de contrôle" : "Control center", icon: "sliders" as const }] : []),
  ];
}

/**
 * Unread counts live in one shared store: the notification center (mounted once by the
 * shell) fills it from the server and keeps it current over Realtime.
 */
function useLiveUnread(_initial: Promise<Unread> | null, signedIn: boolean): Unread {
  const unread = useUnread();
  return signedIn ? unread : NONE;
}

function active(pathname: string, it: Item) {
  const m = it.match ?? [it.href];
  return m.some((p) => pathname === p || pathname.startsWith(p.endsWith("/") ? p : p + "/"));
}

function Badge({ n, small = false }: { n?: number; small?: boolean }) {
  if (!n) return null;
  return (
    <span className={`pop absolute flex items-center justify-center rounded-full bg-orange px-1 font-bold text-white ring-2 ring-bg ${small ? "-right-1.5 -top-1 h-[17px] min-w-[17px] text-[10px]" : "-right-1.5 -top-1.5 h-[18px] min-w-[18px] text-[11px]"}`}>
      {n > 99 ? "99+" : n}
    </span>
  );
}

/**
 * Closes a dialog on Escape and stops the page behind it from scrolling.
 *
 * The page is held by useScrollLock, which counts every overlay at once. This used to keep the
 * page's state for itself, and the menu puts a Sheet on screen, which holds the page as well: two
 * keepers of one value. The sheet opened first and saw a page that scrolled; this hook opened
 * second and saw one that did not. Tapping an entry let the sheet release the page first and this
 * hook put back "does not scroll" afterwards, and nothing on the site scrolled again until it was
 * reloaded. Reproduced in a headless iPhone against the old code, and gone with this one.
 */
function useDialog(open: boolean, close: () => void) {
  useScrollLock(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);
}

export function NavLinks({ lang, handle, unread: initial, isModerator, isStaff = false, signedIn }: { lang: Lang; handle: string | null; unread: Promise<Unread> | null; isModerator: boolean; isStaff?: boolean; signedIn: boolean }) {
  const pathname = usePathname();
  const unread = useLiveUnread(initial, signedIn);
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const t = dict(lang);
  useDialog(open, () => setOpen(false));
  return (
    <>
      <nav aria-label="Navigation principale" className="flex flex-col gap-0.5">
        {items(lang, handle, unread, isModerator, signedIn, isStaff).map((it) => {
          const Icon = I[it.icon];
          const on = active(pathname, it);
          return (
            <Link key={it.href + it.label} href={it.href} prefetch={warm(it.href) || undefined} aria-current={on ? "page" : undefined} className={`tap flex h-12 items-center gap-4 rounded-full px-3 text-[18px] hover:bg-paper/70 active:bg-line/60 ${on ? "glass font-bold" : "font-medium"}`}>
              <span className="relative">
                <Icon className="h-[26px] w-[26px]" filled={on} />
                <Badge n={it.badge} />
              </span>
              <span className="hidden xl:inline">{it.label}</span>
            </Link>
          );
        })}
      </nav>
      {signedIn && (
        <button type="button" onClick={() => setOpen(true)} className="btn-primary mt-3 h-12 w-12 !px-0 xl:w-full xl:!px-6" aria-label={t.nav.post}>
          <I.plus className="h-6 w-6 xl:hidden" />
          <span className="hidden xl:inline">{t.nav.post}</span>
        </button>
      )}
      {open && (
        <div role="dialog" aria-modal="true" aria-label={t.nav.post} className="fade-in fixed inset-0 z-50 flex items-start justify-center bg-black/35 p-0 sm:p-4 sm:pt-[10vh]" onClick={() => setOpen(false)}>
          <div className="glass-thick sheet-up w-full max-w-xl rounded-b-[28px] p-4 sm:rounded-[28px]" onClick={(e) => e.stopPropagation()}>
            <div className="mb-2 flex justify-end">
              <button type="button" aria-label={t.common.close} onClick={() => setOpen(false)} className="icon-btn"><I.x className="h-5 w-5" /></button>
            </div>
            <Composer lang={lang} autoFocus onPosted={(id) => { setOpen(false); router.push(`/p/${id}`); }} />
          </div>
        </div>
      )}
    </>
  );
}

type MobileProps = {
  lang: Lang;
  handle: string | null;
  name?: string | null;
  avatar?: string | null;
  unread: Promise<Unread> | null;
  signedIn: boolean;
  isModerator?: boolean;
  isStaff?: boolean;
};

export function MobileNav({ lang, handle, name, avatar, unread: initial, signedIn, isModerator = false, isStaff = false }: MobileProps) {
  const pathname = usePathname();
  const unread = useLiveUnread(initial, signedIn);
  const [menu, setMenu] = useState(false);
  const t = dict(lang).nav;
  useDialog(menu, () => setMenu(false));
  // Any navigation closes the menu.
  useEffect(() => setMenu(false), [pathname]);

  // Coming back to a tab puts you where you had got to, as in X or Instagram, instead of at the
  // top of a page that has to load its list again.
  useEffect(() => {
    if (!TAB_ROOTS.has(pathname)) return;
    // Always place the page, even at zero: the links do not scroll by themselves any more, so a
    // tab opened for the first time would otherwise keep the previous screen's offset.
    const y = takeScroll(pathname);
    requestAnimationFrame(() => window.scrollTo(0, y));
  }, [pathname]);

  const list: Item[] = signedIn
    ? [
        { href: "/accueil", label: t.home, icon: "home" },
        { href: "/explorer", label: t.explore, icon: "search", match: ["/explorer", "/t/"] },
        { href: "/ma-commune", label: lang === "fr" ? "Ma commune" : "My commune", icon: "landmark", match: ["/ma-commune", "/mes-elus", "/elus", "/interpellations", "/barometre", "/idees"] },
        { href: "/notifications", label: t.notifications, icon: "bell", badge: unread.notifications },
        { href: "/messages", label: t.messages, icon: "mail", badge: unread.messages },
      ]
    : [
        { href: "/explorer", label: t.explore, icon: "search" },
        { href: "/decouvertes", label: lang === "fr" ? "Découvertes" : "Discoveries", icon: "pin" },
        { href: "/elus", label: t.officials, icon: "landmark" },
        { href: "/demarches", label: lang === "fr" ? "Démarches" : "Procedures", icon: "clipboard" },
        { href: "/bibliotheque", label: lang === "fr" ? "Bibliothèque" : "Library", icon: "book" },
        { href: "/connexion", label: t.login, icon: "user" },
      ];

  // Everything that does not fit in the bar lives in the menu sheet, so a phone reaches every page.
  const more: Item[] = signedIn
    ? [
        // Same order as the desktop sidebar.
        { href: "/decouvertes", label: lang === "fr" ? "Découvertes" : "Discoveries", icon: "pin" },
        { href: "/demarches", label: lang === "fr" ? "Démarches" : "Procedures", icon: "clipboard" },
        { href: "/bibliotheque", label: lang === "fr" ? "Bibliothèque" : "Library", icon: "book" },
        { href: "/signets", label: t.bookmarks, icon: "bookmark" },
        { href: `/u/${handle}`, label: t.profile, icon: "user" },
        { href: "/barometre", label: lang === "fr" ? "Baromètre" : "Barometer", icon: "chart" },
        { href: "/idees", label: lang === "fr" ? "Signalements et idées" : "Reports and ideas", icon: "bulb" },
        { href: "/parametres", label: t.settings, icon: "settings" },
        ...(isModerator ? [{ href: "/admin", label: t.admin, icon: "shield" as const }] : []),
        ...(isStaff ? [{ href: "/controle", label: lang === "fr" ? "Centre de contrôle" : "Control center", icon: "sliders" as const }] : []),
      ]
    : [];
  const menuOn = more.some((it) => active(pathname, it)) && !list.some((it) => active(pathname, it));

  return (
    <>
      <nav aria-label="Navigation" className="tabbar hide-with-keyboard fixed inset-x-0 z-40 px-3 sm:hidden">
        <div className="mx-auto flex max-w-[620px] items-center gap-2">
          <TabTrack list={list} pathname={pathname} />
          {signedIn && (
            <button type="button" aria-label={t.more} aria-haspopup="dialog" aria-expanded={menu} onClick={() => { haptic("selection"); setMenu(true); }} className="glass glass-float tap flex h-[var(--tabbar-h)] w-[var(--tabbar-h)] flex-none items-center justify-center rounded-full active:scale-[0.92]">
              <Avatar src={avatar} name={name || handle || "?"} size={34} className={menuOn ? "ring-2 ring-green ring-offset-2 ring-offset-transparent" : "ring-1 ring-black/5"} />
            </button>
          )}
        </div>
      </nav>

      <Sheet open={menu} onClose={() => setMenu(false)} label={t.more} className="px-2">
        <div>
            <Link href={`/u/${handle}`} onClick={() => setMenu(false)} className="tap-row flex items-center gap-3 rounded-2xl px-3 py-3 active:scale-100">
              <Avatar src={avatar} name={name || handle || "?"} size={48} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[17px] font-bold">{name}</span>
                <span className="block truncate text-[14px] text-muted">@{handle}</span>
              </span>
            </Link>
            <div className="mx-3 my-1 border-t border-line" />
            <ul>
              {/* The profile already heads the sheet; every other entry is listed (Découvertes first). */}
              {more.filter((it) => it.href !== `/u/${handle}`).map((it) => {
                const Icon = I[it.icon];
                const on = active(pathname, it);
                return (
                  <li key={it.href}>
                    <Link href={it.href} onClick={() => setMenu(false)} aria-current={on ? "page" : undefined} className={`tap-row flex h-[56px] items-center gap-4 rounded-2xl px-3 text-[16px] active:scale-100 ${on ? "font-bold" : "font-medium"}`}>
                      <Icon className="h-6 w-6" filled={on} />
                      {it.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
            <div className="mx-3 my-1 border-t border-line" />
            {/* Rows, not a footer of small print: everything in this sheet is the same size under the finger. */}
            <div className="flex min-h-[56px] items-center justify-between rounded-2xl px-3">
              <span className="text-[16px] font-medium">{lang === "fr" ? "Langue" : "Language"}</span>
              <LangSwitch lang={lang} />
            </div>
            <Link href="/regles" onClick={() => setMenu(false)} className="tap-row flex h-[56px] items-center gap-4 rounded-2xl px-3 text-[16px] font-medium active:scale-100">
              {lang === "fr" ? "Règles et confidentialité" : "Rules and privacy"}
            </Link>
            <a href={`mailto:${site.contact}`} className="tap-row flex h-[56px] items-center gap-4 rounded-2xl px-3 text-[16px] font-medium active:scale-100">
              {lang === "fr" ? "Nous contacter" : "Contact us"}
            </a>
            <div className="mx-3 my-1 border-t border-line" />
            <SignOutRow lang={lang} label={t.logout} />
        </div>
      </Sheet>
    </>
  );
}


/**
 * The glass capsule of the phone tab bar. A lens sits under the current tab and slides to the one
 * you tap at once, before the next screen has even arrived. Put a finger on the bar and drag: the
 * lens lifts and follows it, the phone ticks as it crosses each tab, and letting go opens the tab
 * under it (Apple's iOS 26/27 tab bar). The lens is moved straight on the DOM during a drag, so a
 * drag costs no React render per frame.
 */
function TabTrack({ list, pathname }: { list: Item[]; pathname: string }) {
  const router = useRouter();
  const track = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLSpanElement>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [moving, setMoving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x0: number; left: number; w: number; on: boolean; at: number; moved: boolean } | null>(null);
  const swallowClick = useRef(false);

  const current = list.findIndex((it) => active(pathname, it));
  const shown = pending ?? current;
  // The screen has caught up with the tap: forget the tap.
  useEffect(() => setPending(null), [pathname]);

  const prev = useRef(shown);
  useEffect(() => {
    if (prev.current === shown) return;
    prev.current = shown;
    setMoving(true);
    const id = window.setTimeout(() => setMoving(false), 470);
    return () => window.clearTimeout(id);
  }, [shown]);

  function go(i: number) {
    const it = list[i];
    if (!it) return;
    if (pathname === it.href) {
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    rememberScroll(pathname);
    setPending(i);
    router.replace(it.href, { scroll: false });
  }

  function place(clientX: number) {
    const d = drag.current;
    const el = lens.current;
    if (!d || !el) return;
    const max = d.w * (list.length - 1);
    const x = Math.min(Math.max(clientX - d.left - d.w / 2, 0), max);
    el.style.transform = `translate3d(${x}px,0,0)`;
    const at = Math.round(x / d.w);
    if (at !== d.at) {
      d.at = at;
      haptic("selection");
    }
  }

  return (
    <div
      ref={track}
      className="tabbar-track glass glass-float relative flex min-w-0 flex-1 items-stretch rounded-full p-1"
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        const r = track.current!.getBoundingClientRect();
        drag.current = { id: e.pointerId, x0: e.clientX, left: r.left + 4, w: (r.width - 8) / list.length, on: false, at: shown, moved: false };
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        if (!d.on) {
          if (Math.abs(e.clientX - d.x0) < 8) return;
          d.on = true;
          d.moved = true;
          try { track.current?.setPointerCapture(e.pointerId); } catch {}
          setDragging(true);
        }
        place(e.clientX);
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        drag.current = null;
        if (!d || !d.on) return;
        swallowClick.current = true;
        window.setTimeout(() => (swallowClick.current = false), 50);
        setDragging(false);
        if (lens.current) lens.current.style.transform = "";
        haptic("light");
        go(d.at);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDragging(false);
        if (lens.current) lens.current.style.transform = "";
      }}
      onClickCapture={(e) => {
        if (swallowClick.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <span
        ref={lens}
        aria-hidden="true"
        className={`tab-lens ${moving && !dragging ? "is-moving" : ""} ${dragging ? "is-dragging" : ""}`}
        style={{ width: `calc((100% - 8px) / ${list.length})`, opacity: shown < 0 && !dragging ? 0 : 1, ["--i" as string]: Math.max(shown, 0) } as React.CSSProperties}
      >
        <span />
      </span>
      {list.map((it, i) => {
        const Icon = I[it.icon];
        const on = i === shown;
        return (
          <Link key={it.href} href={it.href} replace scroll={false} prefetch={warm(it.href) || undefined} aria-label={it.label} aria-current={active(pathname, it) ? "page" : undefined} draggable={false} onClick={(e) => {
            haptic("selection");
            // Like X and Facebook: tapping the tab you are on brings you back to the top.
            if (pathname === it.href) {
              e.preventDefault();
              window.scrollTo({ top: 0, behavior: "smooth" });
              return;
            }
            rememberScroll(pathname);
            setPending(i);
          }} className={`relative z-[1] flex flex-1 flex-col items-center justify-center transition-colors duration-200 ${on ? "text-green-deep" : "text-ink/75"}`}>
            <span className="relative flex h-10 w-12 items-center justify-center">
              <Icon className="h-[26px] w-[26px]" filled={on} />
              <Badge n={it.badge} small />
            </span>
          </Link>
        );
      })}
    </div>
  );
}

/** Signing out is not something to do by mistake, so the app asks first, in its own sheet. */
function SignOutRow({ lang, label }: { lang: Lang; label: string }) {
  const ask = useConfirm();
  const form = useRef<HTMLFormElement>(null);
  return (
    <form ref={form} action={signOut} data-signout>
      <button
        type="button"
        onClick={async () => {
          haptic("medium");
          const ok = await ask({
            title: lang === "fr" ? "Se déconnecter ?" : "Sign out?",
            body: lang === "fr" ? "Vous devrez entrer un nouveau code pour revenir." : "You will need a new code to come back.",
            confirm: label,
            cancel: lang === "fr" ? "Annuler" : "Cancel",
            danger: true,
          });
          if (ok) form.current?.requestSubmit();
        }}
        className="tap-row flex h-[56px] w-full items-center gap-4 rounded-2xl px-3 text-left text-[16px] font-semibold text-[#E5484D] active:scale-100"
      >
        <I.logout className="h-6 w-6" />
        {label}
      </button>
    </form>
  );
}

export function ComposeFab({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const t = dict(lang);
  useDialog(open, () => setOpen(false));
  // A post page has its own reply box at the bottom; the button would cover it and invite a new post instead of a reply.
  if (pathname.startsWith("/p/") || pathname.startsWith("/messages/") || pathname.startsWith("/parametres") || pathname.startsWith("/controle") || pathname.startsWith("/admin")) return null;
  return (
    <>
      <button
        type="button"
        aria-label={t.nav.post}
        onClick={() => setOpen(true)}
        className="fab-glass glass-float tap hide-with-keyboard fixed right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full text-white active:scale-90 sm:hidden"
        style={{ bottom: "calc(var(--tabbar-bottom) + var(--tabbar-h) + 14px)" }}
      >
        <I.plus className="h-7 w-7" />
      </button>
      {open && (
        <div role="dialog" aria-modal="true" aria-label={t.nav.post} className="kb-fit sheet-rise fixed inset-0 z-[70] flex flex-col overflow-hidden bg-card sm:hidden">
          {/* Cancel on the left, Publier on the right, as in X: with the keyboard up, the button to
              post must never be the thing hidden behind it. */}
          <div className="flex h-[54px] flex-none items-center justify-between px-2" style={{ marginTop: "env(safe-area-inset-top)" }}>
            <button type="button" onClick={() => { haptic("light"); setOpen(false); }} className="tap rounded-full px-3 py-2 text-[16px] font-medium text-ink hover:bg-paper active:bg-line/60">{t.common.cancel}</button>
            <div data-composer-actions />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
            <Composer lang={lang} autoFocus actionsSlot="[data-composer-actions]" onPosted={(id) => { setOpen(false); router.push(`/p/${id}`); }} />
          </div>
        </div>
      )}
    </>
  );
}
