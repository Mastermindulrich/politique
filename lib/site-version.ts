// An open tab (or the app coming back from the background) can be running the code of an older
// deploy. Its server actions then no longer exist on the server ("Failed to find Server Action")
// and its screens can mismatch the new ones. Vercel Hobby has no skew protection, so the page
// checks by itself: when the phone comes back after a while, it asks /api/version which build
// the server runs. If it changed, the next tap on a link loads that page whole (fresh code),
// instead of a client-side change of screen. Nothing reloads under the member's fingers, and
// typed text is kept by the drafts (lib/use-draft-saver.ts flushes on pagehide).

/** The build this page's code came from (next.config.js env). Empty on a local build. */
export const PAGE_BUILD: string = process.env.NEXT_PUBLIC_BUILD_ID ?? "";

/** Away at least this long before asking again (most resumes are quick app switches). */
export const AWAY_MS = 5 * 60_000;
/** While the page stays open on screen, ask at most this often. */
export const EVERY_MS = 30 * 60_000;

/** True only when both builds are known and differ: unknown never forces a full load. */
export function isNewer(page: string, server: unknown): boolean {
  return typeof server === "string" && server.length > 0 && page.length > 0 && server !== page;
}

/** Whether to ask the server now, from how long the page was away and when it last asked. */
export function shouldAsk(awayMs: number, sinceAskMs: number): boolean {
  return awayMs >= AWAY_MS || sinceAskMs >= EVERY_MS;
}

/**
 * Whether a click on this link should load the page whole: same site, a real page (not an API,
 * a file or a hash on the same page), opened here, and no modifier key.
 */
export function wantsFullLoad(
  href: string,
  here: string,
  opts: { target?: string | null; download?: boolean; modifier?: boolean } = {},
): boolean {
  if (opts.modifier || opts.download || (opts.target && opts.target !== "_self")) return false;
  let to: URL, from: URL;
  try {
    from = new URL(here);
    to = new URL(href, from);
  } catch {
    return false;
  }
  if (to.origin !== from.origin) return false;
  if (/^\/(api|_next)\//.test(to.pathname) || /\.[a-z0-9]{2,5}$/i.test(to.pathname)) return false;
  if (to.pathname === from.pathname && to.search === from.search && to.hash) return false;
  return true;
}

/**
 * Whether a back/forward step moved to another page. Sheets, menus and Settings screens add
 * history steps of their own (same path and query, maybe a #hash): those must not reload.
 */
export function pageChanged(before: string, after: string): boolean {
  const key = (u: string) => {
    try {
      const x = new URL(u);
      return x.pathname + x.search;
    } catch {
      return u;
    }
  };
  return key(before) !== key(after);
}

let stale = false;

/** The site was updated since this page loaded: from now on, links load pages whole. */
export function markStale(): void {
  if (stale || typeof document === "undefined") return;
  stale = true;
  document.addEventListener(
    "click",
    (e) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a) return;
      const ok = wantsFullLoad(a.href, location.href, {
        target: a.getAttribute("target"),
        download: a.hasAttribute("download"),
        modifier: e.metaKey || e.ctrlKey || e.shiftKey || e.altKey,
      });
      if (!ok) return;
      e.preventDefault();
      e.stopPropagation();
      location.assign(a.href);
    },
    true,
  );
  // Back and forward between pages of the old code would ask the new server for them too. Only a
  // step to another page reloads; closing a sheet (history.back() of its own step) does not.
  let at = location.href;
  for (const name of ["pushState", "replaceState"] as const) {
    const original = history[name].bind(history);
    history[name] = (...args: Parameters<History["pushState"]>) => {
      original(...args);
      at = location.href;
    };
  }
  window.addEventListener("popstate", () => {
    const before = at;
    at = location.href;
    if (pageChanged(before, at)) location.reload();
  });
}

export function isStale(): boolean {
  return stale;
}
