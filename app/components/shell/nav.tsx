"use client";

import Link from "next/link";
import { S } from "@/app/components/ui/icons-social";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { haptic } from "@/lib/haptics";
import { signOutAndLeave } from "@/lib/sign-out";
import { warmRoute, whenAnswered } from "@/lib/nav-settle";
import { Sheet, useConfirm, useScrollLock } from "../ui/sheet";
import { useBack } from "@/lib/back";
import { t as dict } from "@/lib/i18n";
import { site } from "@/lib/content";
import { useUnread } from "@/lib/unread-store";
import { useScrollFade } from "./scroll-fade";
import { watchBarCover } from "@/lib/bar-cover";
import { useNativeTabBar, type NativeCell } from "./native-tab-bar";
import { Composer } from "../composer";
import { LangSwitch } from "../lang-switch";
import { Avatar } from "../ui/avatar";
import { I } from "../ui/icons";
import { AccountsList } from "./accounts";

type Unread = { notifications: number; messages: number };
/**
 * Main tabs whose whole page is fetched ahead of time, so a tap shows it at once instead of
 * waiting on the server (300-700 ms per tap from Canada or Abidjan). A copy that is no longer fresh
 * is refreshed right after it is shown (lib/fresh-screens.ts). Notifications are left out: asking
 * for that page marks them read.
 */
const warm = (href: string) => href === "/accueil" || href === "/messages" || href === "/explorer" || href === "/decouvertes" || href === "/ma-commune" || href === "/elus" || href.startsWith("/u/");

type Item = {
  href: string;
  label: string;
  icon: keyof typeof I;
  badge?: number;
  match?: string[];
  /** Phone bar: a plain dot, for "something new behind this tab" without a count. */
  dot?: boolean;
  /** Phone bar: drawn a little larger than its neighbours. */
  big?: boolean;
  /** Android's bar, which names its tabs: a shorter name for narrow screens. */
  short?: string;
  /** Phone bar: tapped while already open with a search or a filter on, it goes back to its front page. */
  fresh?: boolean;
};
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
/**
 * How far down each of them was when it was last on screen, whatever way it was left (a post opened
 * from the feed, a profile from the search). Back to it returns there. The browser puts the place
 * back by itself too, but at a moment of its own choosing, before or after the page is drawn: the
 * first way back after opening the app landed at the top of the feed (2026-12-26).
 */
const lastPlace = new Map<string, number>();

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
    { href: "/direct", label: lang === "fr" ? "En direct" : "Live", icon: "video" },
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

function Badge({ n, small = false, dot = false }: { n?: number; small?: boolean; dot?: boolean }) {
  if (dot && !n) return <span className="pop absolute -right-0.5 -top-0.5 h-[9px] w-[9px] rounded-full bg-orange ring-2 ring-bg" />;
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
  // Android's back gesture closes the composer or the menu first (lib/back.ts), like a sheet:
  // without it, back sent the app to the background, or changed the screen behind the composer.
  useBack(open, () => {
    close();
    return true;
  });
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
      <nav aria-label={lang === "fr" ? "Navigation principale" : "Main navigation"} className="flex flex-col gap-0.5">
        {items(lang, handle, unread, isModerator, signedIn, isStaff).map((it) => {
          const Icon = I[it.icon];
          const on = active(pathname, it);
          return (
            <Link key={it.href + it.label} data-tour={`nav${it.href.startsWith("/u/") ? "/profil" : it.href}`} href={it.href} prefetch={warm(it.href) || undefined} aria-current={on ? "page" : undefined} className={`tap flex h-12 items-center gap-4 rounded-full px-3 text-[18px] press ${on ? "glass font-bold" : "font-medium"}`}>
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
        <button type="button" data-tour="compose" onClick={() => setOpen(true)} className="btn-primary mt-3 h-12 w-12 !px-0 xl:w-full xl:!px-6" aria-label={t.nav.post}>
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
            <Composer lang={lang} autoFocus onLeave={() => setOpen(false)} onPosted={(id) => { setOpen(false); router.push(`/p/${id}`); }} />
          </div>
        </div>
      )}
    </>
  );
}

type MobileProps = {
  lang: Lang;
  /** The person behind the screen, and the office they work for (null: their own account). */
  self?: { id: string; handle: string; display_name: string; avatar_url: string | null } | null;
  current?: string | null;
  handle: string | null;
  name?: string | null;
  avatar?: string | null;
  unread: Promise<Unread> | null;
  signedIn: boolean;
  isModerator?: boolean;
  isStaff?: boolean;
};

export function MobileNav({ lang, handle, name, avatar, unread: initial, signedIn, isModerator = false, isStaff = false, self = null, current = null }: MobileProps) {
  const pathname = usePathname();
  const unread = useLiveUnread(initial, signedIn);
  const [menu, setMenu] = useState(false);
  const t = dict(lang).nav;
  useDialog(menu, () => setMenu(false));
  // Any navigation closes the menu.
  useEffect(() => setMenu(false), [pathname]);

  // Coming back to a tab puts you where you had got to, as in X or Instagram, instead of at the
  // top of a page that has to load its list again.
  const cameBack = useRef(false);
  const shownPath = useRef(pathname);
  shownPath.current = pathname;
  useEffect(() => {
    // A sheet closing is a step back in the history as well, but on the same screen.
    const onPop = () => {
      cameBack.current = window.location.pathname !== shownPath.current;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    const back = cameBack.current;
    cameBack.current = false;
    if (!TAB_ROOTS.has(pathname)) return;
    // Always place the page, even at zero: the links do not scroll by themselves any more, so a
    // tab opened for the first time would otherwise keep the previous screen's offset.
    const tab = takeScroll(pathname);
    const y = tab || (back ? (lastPlace.get(pathname) ?? 0) : 0);
    const frame = requestAnimationFrame(() => {
      window.scrollTo(0, y);
      window.addEventListener("scroll", note, { passive: true });
    });
    // The address changes before the next screen is drawn and scrolled: what comes then is not ours.
    function note() {
      if (window.location.pathname === pathname) lastPlace.set(pathname, window.scrollY);
    }
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", note);
    };
  }, [pathname]);

  const list: Item[] = signedIn
    ? [
        // Four tabs and the menu, with Ma commune in the middle and a little larger: it is what this
        // app has that no other does. Notifications are in the menu: their count sits on the
        // picture that opens it.
        { href: "/accueil", label: t.home, icon: "home", match: ["/accueil"] },
        { href: "/explorer", label: t.explore, icon: "search", match: ["/explorer", "/t/"], fresh: true },
        { href: "/ma-commune", label: lang === "fr" ? "Ma commune" : "My commune", icon: "landmark", match: ["/ma-commune", "/mes-elus", "/elus", "/interpellations", "/barometre", "/idees"], big: true, short: "Commune" },
        { href: "/messages", label: t.messages, icon: "mail", badge: unread.messages },
      ]
    : [
        { href: "/explorer", label: t.explore, icon: "search", fresh: true },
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
        { href: "/direct", label: lang === "fr" ? "En direct" : "Live", icon: "video" },
        { href: "/demarches", label: lang === "fr" ? "Démarches" : "Procedures", icon: "clipboard" },
        { href: "/bibliotheque", label: lang === "fr" ? "Bibliothèque" : "Library", icon: "book" },
        { href: "/notifications", label: t.notifications, icon: "bell", badge: unread.notifications },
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
      <nav aria-label="Navigation" className={`tabbar hide-with-keyboard fixed inset-x-0 z-40 sm:hidden ${signedIn ? "px-5" : "px-3"}`}>
        <div className="mx-auto max-w-[460px]">
          <TabTrack
            list={list}
            pathname={pathname}
            extra={
              signedIn
                ? {
                    label: unread.notifications ? `${t.more}, ${unread.notifications} ${t.notifications.toLowerCase()}` : t.more,
                    short: t.more,
                    on: menuOn,
                    open: menu,
                    pick: () => setMenu(true),
                    avatar,
                    badge: pathname !== "/notifications" ? unread.notifications : 0,
                    node: (
                      <span className="relative">
                        <Avatar src={avatar} name={name || handle || "?"} size={30} className={menuOn ? "ring-2 ring-green ring-offset-2 ring-offset-transparent" : "ring-1 ring-black/5"} />
                        {pathname !== "/notifications" && <Badge n={unread.notifications} small />}
                      </span>
                    ),
                  }
                : undefined
            }
          />
        </div>
      </nav>

      <Sheet open={menu} onClose={() => setMenu(false)} label={t.more} className="px-2">
        <div>
            <Link href={`/u/${handle}`} data-tour={`menu/u/${handle}`} onClick={() => setMenu(false)} className="tap-row flex items-center gap-3 rounded-2xl px-3 py-3 active:scale-100">
              <Avatar src={avatar} name={name || handle || "?"} size={48} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[17px] font-bold">{name}</span>
                <span className="block truncate text-[14px] text-muted">@{handle}</span>
              </span>
            </Link>
            {/* Office accounts this member works for (asked when the menu opens). */}
            {menu && self && <AccountsList lang={lang} current={current} self={self} onPicked={() => setMenu(false)} />}
            <div className="mx-3 my-1 border-t border-line" />
            <ul>
              {/* The profile already heads the sheet; every other entry is listed (Découvertes first). */}
              {more.filter((it) => it.href !== `/u/${handle}`).map((it) => {
                const Icon = I[it.icon];
                const on = active(pathname, it);
                return (
                  <li key={it.href}>
                    <Link href={it.href} data-tour={`menu${it.href}`} onClick={() => setMenu(false)} aria-current={on ? "page" : undefined} className={`tap-row flex h-[56px] items-center gap-4 rounded-2xl px-3 text-[16px] active:scale-100 ${on ? "font-bold" : "font-medium"}`}>
                      <Icon className="h-6 w-6" filled={on} />
                      <span className="min-w-0 flex-1 truncate">{it.label}</span>
                      {Boolean(it.badge) && <span className="flex h-[22px] min-w-[22px] flex-none items-center justify-center rounded-full bg-orange px-1.5 text-[12px] font-bold text-white">{it.badge! > 99 ? "99+" : it.badge}</span>}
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


/** The last cell of the phone bar when signed in: the reader's picture, which opens the menu. */
type Extra = { label: string; short: string; on: boolean; open: boolean; pick: () => void; node: React.ReactNode; avatar?: string | null; badge?: number };

// SF Symbols for the iPhone app's native glass bar (native-tab-bar.ts).
const SYMBOL: Partial<Record<string, string>> = { home: "house", search: "magnifyingglass", landmark: "building.columns", mail: "envelope", bell: "bell" };
const count = (n?: number) => (n ? (n > 99 ? "99+" : String(n)) : "");

/**
 * The glass capsule of the phone tab bar. A lens sits under the current tab and slides to the one
 * you tap at once, before the next screen has even arrived. Put a finger on the bar and drag: the
 * lens lifts and follows it, the phone ticks as it crosses each tab, and letting go opens the tab
 * under it (Apple's iOS 26/27 tab bar). The lens is moved straight on the DOM during a drag, so a
 * drag costs no React render per frame.
 *
 * The menu is the last cell of the same capsule, as the profile picture is in Instagram or
 * Facebook: the lens rests on it while a page from the menu is open, and a drag can end on it.
 */
function TabTrack({ list, pathname, extra }: { list: Item[]; pathname: string; extra?: Extra }) {
  const router = useRouter();
  const track = useRef<HTMLDivElement>(null);
  const lens = useRef<HTMLSpanElement>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [moving, setMoving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const drag = useRef<{ id: number; x0: number; left: number; w: number; on: boolean; at: number; moved: boolean } | null>(null);
  const swallowClick = useRef(false);
  const cells = list.length + (extra ? 1 : 0);
  // Reading down a page, the bar fades away where it floats and comes back on the way up.
  useScrollFade(track, pathname);
  // One rule for when the bar is on screen at all (lib/bar-cover.ts): keeps html.bar-covered current.
  useEffect(() => {
    const stop = watchBarCover(() => {});
    return stop;
  }, []);

  const tab = list.findIndex((it) => active(pathname, it));
  const current = tab >= 0 ? tab : extra?.on ? list.length : -1;
  const shown = pending ?? current;
  // The screen has caught up with the tap: forget the tap.
  useEffect(() => setPending(null), [pathname]);

  // In the iPhone app on iOS 26+, Apple's own glass draws this bar; this one stays as its guide.
  const cellsFor: NativeCell[] = [
    ...list.map((it, i) => ({ symbol: SYMBOL[it.icon] ?? "circle", on: i === shown, big: it.big, badge: count(it.badge) || (it.dot ? "•" : ""), label: it.label })),
    ...(extra
      ? [{ symbol: "avatar", on: extra.on, badge: count(extra.badge), avatar: extra.avatar ? new URL(extra.avatar, typeof location === "undefined" ? "https://www.politique-ci.com" : location.href).href : "", label: extra.label }]
      : []),
  ];
  useNativeTabBar(track, cellsFor, (i) => {
    haptic("selection");
    go(i);
  }, Boolean(extra));

  const prev = useRef(shown);
  useEffect(() => {
    if (prev.current === shown) return;
    prev.current = shown;
    setMoving(true);
    const id = window.setTimeout(() => setMoving(false), 470);
    return () => window.clearTimeout(id);
  }, [shown]);

  /**
   * The tab you are on, tapped again: back to the top, like X and Facebook. With a search or a
   * city open on it, back to its front page instead, which used to have no way back at all.
   */
  function again(it: Item) {
    if (it.fresh && window.location.search) {
      const href = it.href;
      // The page in place is kept while its front page loads: see lib/nav-settle.ts.
      warmRoute(router, href);
      const stop = whenAnswered(href, () => {
        if (window.location.pathname !== href || !window.location.search) return;
        warmRoute(router, href);
        router.replace(href, { scroll: false });
      });
      window.setTimeout(stop, 7000);
      router.replace(href, { scroll: false });
      window.scrollTo(0, 0);
      return;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function go(i: number) {
    if (extra && i === list.length) return extra.pick();
    const it = list[i];
    if (!it) return;
    if (pathname === it.href) return again(it);
    rememberScroll(pathname);
    setPending(i);
    router.replace(it.href, { scroll: false });
  }

  function place(clientX: number) {
    const d = drag.current;
    const el = lens.current;
    if (!d || !el) return;
    const max = d.w * (cells - 1);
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
      className="tabbar-track tabbar-glass glass-float relative flex items-stretch rounded-full p-[5px]"
      data-cells={cells}
      onPointerDown={(e) => {
        if (e.pointerType === "mouse" && e.button !== 0) return;
        // Android's bar has no lens to carry along it: a tab is tapped (globals.css, "Android").
        if (document.documentElement.classList.contains("android")) return;
        const r = track.current!.getBoundingClientRect();
        drag.current = { id: e.pointerId, x0: e.clientX, left: r.left + 5, w: (r.width - 10) / cells, on: false, at: shown, moved: false };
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
          // The lens does not jump to the finger: it glides over to it, then stays under it.
          const el = lens.current;
          if (el) {
            el.style.transition = "transform .14s cubic-bezier(.2,.8,.2,1), opacity .2s ease";
            window.setTimeout(() => {
              if (drag.current === d) el.style.transition = "";
            }, 150);
          }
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
        if (lens.current) {
          lens.current.style.transition = "";
          lens.current.style.transform = "";
        }
        haptic("light");
        go(d.at);
      }}
      onPointerCancel={() => {
        drag.current = null;
        setDragging(false);
        if (lens.current) {
          lens.current.style.transition = "";
          lens.current.style.transform = "";
        }
      }}
      onClickCapture={(e) => {
        if (swallowClick.current) {
          e.preventDefault();
          e.stopPropagation();
        }
      }}
    >
      <span aria-hidden="true" className="lens-body" />
      <span aria-hidden="true" className="lens-rim" />
      <span
        ref={lens}
        aria-hidden="true"
        className={`tab-lens ${moving && !dragging ? "is-moving" : ""} ${dragging ? "is-dragging" : ""}`}
        style={{ width: `calc((100% - 10px) / ${cells})`, opacity: shown < 0 && !dragging ? 0 : 1, ["--i" as string]: Math.max(shown, 0) } as React.CSSProperties}
      >
        <span />
      </span>
      {list.map((it, i) => {
        const Icon = I[it.icon];
        const on = i === shown;
        return (
          <Link key={it.href} data-tour={`tab${it.href}`} href={it.href} replace scroll={false} prefetch={warm(it.href) || undefined} aria-label={it.label} aria-current={active(pathname, it) ? "page" : undefined} draggable={false} onClick={(e) => {
            haptic("selection");
            if (pathname === it.href) {
              e.preventDefault();
              again(it);
              return;
            }
            rememberScroll(pathname);
            setPending(i);
          }} data-on={on ? "" : undefined} className={`tab-cell relative z-[1] flex min-w-0 flex-1 flex-col items-center justify-center transition-colors duration-200 ${on ? "text-green-deep" : "text-ink/80"}`}>
            <span className="tab-icon relative flex h-10 w-12 items-center justify-center">
              <Icon className={it.big ? "h-[32px] w-[32px]" : "h-[25px] w-[25px]"} filled={on} />
              <Badge n={it.badge} dot={it.dot} small />
            </span>
            {/* Android's bar names each tab under its icon; the iPhone's glass capsule does not. */}
            <span aria-hidden="true" className="tab-label">
              {it.short ? (
                <>
                  <span className="tab-label-full">{it.label}</span>
                  <span className="tab-label-short">{it.short}</span>
                </>
              ) : (
                it.label
              )}
            </span>
          </Link>
        );
      })}
      {extra && (
        <button
          type="button"
          data-tour="tab-menu"
          aria-label={extra.label}
          aria-haspopup="dialog"
          aria-expanded={extra.open}
          onClick={() => {
            haptic("selection");
            extra.pick();
          }}
          data-on={extra.on ? "" : undefined}
          className="tab-cell tab-cell-menu relative z-[1] flex min-w-0 flex-1 flex-col items-center justify-center active:scale-[0.92]"
        >
          <span className="tab-icon flex items-center justify-center">{extra.node}</span>
          <span aria-hidden="true" className="tab-label">{extra.short}</span>
        </button>
      )}
    </div>
  );
}

/** Signing out is not something to do by mistake, so the app asks first, in its own sheet. */
function SignOutRow({ lang, label }: { lang: Lang; label: string }) {
  const ask = useConfirm();
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      ref={form}
      data-signout
      onSubmit={(e) => {
        e.preventDefault();
        setBusy(true);
        void signOutAndLeave();
      }}
    >
      <button
        type="button"
        disabled={busy}
        aria-busy={busy}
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
        {busy ? (lang === "fr" ? "Déconnexion…" : "Logging out…") : label}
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
  // "Publier" from the app icon's quick actions (long press on the icon, mobile/ios SceneDelegate)
  // arrives as ?publier=1: open the composer and take the flag off the address.
  useEffect(() => {
    const take = () => {
      const q = new URLSearchParams(location.search);
      if (!q.has("publier")) return;
      q.delete("publier");
      const rest = q.toString();
      window.history.replaceState(window.history.state, "", `${location.pathname}${rest ? `?${rest}` : ""}${location.hash}`);
      setOpen(true);
    };
    take();
    const ask = () => setOpen(true);
    window.addEventListener("politique:compose", ask);
    return () => window.removeEventListener("politique:compose", ask);
  }, [pathname]);
  // A post page has its own reply box at the bottom; the button would cover it and invite a new post instead of a reply.
  if (pathname.startsWith("/p/") || pathname.startsWith("/messages/") || pathname.startsWith("/parametres") || pathname.startsWith("/controle") || pathname.startsWith("/admin")) return null;
  const messages = pathname === "/messages";
  return (
    <>
      {/* In the message list the round button starts a conversation, as every Android messenger does;
          the iPhone has that button at the top, so the list stays clear there (globals.css). */}
      {messages && (
        <Link
          href="/messages/nouveau"
          aria-label={t.messages.newMessage}
          className="fab-glass fab-android glass-float tap hide-with-keyboard fixed right-4 z-40 h-14 w-14 items-center justify-center rounded-full text-white active:scale-90 sm:hidden"
          style={{ bottom: "calc(var(--tabbar-bottom) + var(--tabbar-h) + 14px)" }}
        >
          <S.compose className="h-6 w-6" />
        </Link>
      )}
      {!messages && <button
        type="button"
        aria-label={t.nav.post}
        data-tour="compose"
        onClick={() => setOpen(true)}
        className="fab-glass glass-float tap hide-with-keyboard fixed right-4 z-40 flex h-14 w-14 items-center justify-center rounded-full text-white active:scale-90 sm:hidden"
        style={{ bottom: "calc(var(--tabbar-bottom) + var(--tabbar-h) + 14px)" }}
      >
        <I.plus className="h-7 w-7" />
      </button>}
      {open && (
        <div role="dialog" aria-modal="true" aria-label={t.nav.post} className="kb-fit sheet-rise fixed inset-0 z-[70] flex flex-col overflow-hidden bg-card sm:hidden">
          {/* Cancel on the left, Publier on the right, as in X: with the keyboard up, the button to
              post must never be the thing hidden behind it. */}
          <div className="flex h-[54px] flex-none items-center justify-between px-2" style={{ marginTop: "env(safe-area-inset-top)" }}>
            <button type="button" onClick={() => { haptic("light"); setOpen(false); }} className="tap rounded-full px-3 py-2 text-[16px] font-medium press text-ink">{t.common.cancel}</button>
            <div data-composer-actions />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4">
            <Composer lang={lang} autoFocus actionsSlot="[data-composer-actions]" onLeave={() => setOpen(false)} onPosted={(id) => { setOpen(false); router.push(`/p/${id}`); }} />
          </div>
        </div>
      )}
    </>
  );
}
