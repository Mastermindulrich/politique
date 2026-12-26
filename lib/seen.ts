import type { NotifType } from "@/lib/notify";

/**
 * When a notification counts as seen: as soon as the member has in front of them what it is about,
 * however they got there (a tap on the notification, the feed, a link, the search), like in
 * WhatsApp or X. Used by the NotificationCenter, which then marks the row read, lowers the badges
 * and takes the notification out of the phone's notification list.
 */

/** These announce a post: seeing the post is seeing the news. A like on your own post is not. */
export const POST_NEWS: NotifType[] = ["reply", "quote", "mention", "following_post", "official_post"];

/** The live's room and the post that announced it are one and the same. */
const same = (path: string) => path.replace(/^\/direct\/(?=[0-9a-f-]{36}$)/, "/p/").replace(/(.)\/$/, "$1");

/** `where` and `href` are addresses on the site; `href` is what the notification opens (hrefFor). */
export function isSeen(n: { type: NotifType; post_id: string | null }, href: string, where: string, shown: ReadonlySet<string> = new Set()) {
  if (n.post_id && shown.has(n.post_id) && POST_NEWS.includes(n.type)) return true;
  const here = new URL(where, "https://x"), to = new URL(href, "https://x");
  if (n.post_id && same(here.pathname) === `/p/${n.post_id}`) return true;
  if (same(here.pathname) !== same(to.pathname)) return false;
  // One long page with several subjects: only the part that is open.
  if (to.hash && to.hash !== here.hash) return false;
  const kind = to.searchParams.get("type");
  return !kind || kind === here.searchParams.get("type");
}

/** The posts at least half visible, or filling half of the screen, right now. */
export function postsOnScreen(): Set<string> {
  const out = new Set<string>();
  const h = window.innerHeight;
  for (const el of document.querySelectorAll<HTMLElement>("article[data-post-id]")) {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const part = Math.min(r.bottom, h) - Math.max(r.top, 0);
    if (part >= Math.min(r.height, h) / 2) out.add(el.dataset.postId!);
  }
  return out;
}
