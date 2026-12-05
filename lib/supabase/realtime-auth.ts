"use client";
// The browser client reads the member's session from its cookie a moment after it is created,
// and only then hands the token to the live (Realtime) connection. A channel that joins in
// that moment joins as a visitor: the server checks postgres_changes filters with the visitor's
// rights, refuses them ("invalid column for filter user_id") and nothing arrives live.
// Await this before subscribe() on any channel that listens to table changes.
import type { supabaseBrowser } from "./client";

type Client = ReturnType<typeof supabaseBrowser>;
const ready = new WeakMap<Client, Promise<void>>();

export function realtimeAuthReady(client: Client): Promise<void> {
  const known = ready.get(client);
  if (known) return known;
  const p: Promise<void> = client.auth
    .getSession()
    .then(async ({ data }: { data: { session: { access_token?: string } | null } }) => {
      const token = data.session?.access_token;
      if (token) await client.realtime.setAuth(token);
    })
    .catch(() => {});
  ready.set(client, p);
  return p;
}
