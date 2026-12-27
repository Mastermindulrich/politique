/** Tells the server what the reader has just seen, or that they are here, without the router noticing (app/api/seen). */
export function tellSeen(what: { posts: string[] } | { conversation: string } | { here: string }): void {
  void fetch("/api/seen", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(what),
    // Still leaves when the reader is already on the next screen.
    keepalive: true,
  }).catch(() => undefined);
}
