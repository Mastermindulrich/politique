import type { FeedPost } from "./types";

/**
 * A feed on screen, caught up with the first page the server has just sent, without moving
 * anything under the reader's eyes: posts already there keep their place and take their new
 * content; posts published since the newest one there come on top when `top` is true.
 */
export function mergeFeed(shown: FeedPost[], sent: FeedPost[], top: boolean): FeedPost[] {
  if (!shown.length) return sent;
  const now = new Map(sent.map((p) => [p.id, p]));
  const known = new Set(shown.map((p) => p.id));
  const newest = shown.reduce((m, p) => (p.created_at > m ? p.created_at : m), "");
  const added = top ? sent.filter((p) => !known.has(p.id) && p.created_at > newest) : [];
  return [...added, ...shown.map((p) => now.get(p.id) ?? p)];
}
