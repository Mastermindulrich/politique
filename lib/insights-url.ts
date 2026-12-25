// What Vercel Web Analytics and Speed Insights may learn about a page: its path, nothing more.
// The part after "?" or "#" can hold a sign-in code or a search, and the path of a conversation or
// a list holds its id. The privacy page promises none of that leaves the phone.
const PRIVATE_IDS = /^\/(messages|listes)\/(?!nouveau(?:\/|$)|nouvelle(?:\/|$))[^/]+/;

export function insightsUrl(url: string): string | null {
  try {
    const u = new URL(url);
    return u.origin + u.pathname.replace(PRIVATE_IDS, "/$1/[id]");
  } catch {
    return null; // Unreadable address: send nothing rather than something unchecked.
  }
}
