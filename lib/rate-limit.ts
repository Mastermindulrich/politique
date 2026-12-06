import { createHmac } from "node:crypto";
import { headers } from "next/headers";
import { networkOf } from "@/lib/network-of";
import { createServiceClient } from "@/lib/supabase/server";

/**
 * The server's own rate limits: how many times one visitor (by network address), one member or
 * one e-mail address may use an endpoint in a window of time. The database already limits what a
 * member writes (posts, messages, follows: trg_rate_limit); this covers what runs before anyone
 * is signed in (asking for a code, typing a code) and the endpoints the server answers itself.
 *
 * The count lives in the database (rate_hit, migration 0027), shared by every server instance.
 * What is counted is stored as a keyed one-way hash: no IP address or e-mail address is kept.
 * If the counter cannot be reached, the request goes through: the limiter never locks people out
 * on its own.
 */

const secret = () => process.env.RATE_LIMIT_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || "";

/**
 * The address the request came from, as Vercel's edge saw it. Vercel overwrites these headers
 * itself, so a visitor cannot choose their value. Empty outside Vercel (local runs).
 */
export async function clientNetwork(req?: { headers: Headers }): Promise<string> {
  const h = req?.headers ?? (await headers());
  const ip = (h.get("x-real-ip") || h.get("x-forwarded-for")?.split(",")[0] || "").trim();
  return ip ? networkOf(ip) : "";
}

export type Limit = [scope: string, subject: string | null | undefined, max: number, windowSeconds: number];

async function hit([scope, subject, max, windowSeconds]: Limit): Promise<boolean> {
  const key = secret();
  if (!subject || !key) return true;
  const svc = createServiceClient();
  if (!svc) return true;
  try {
    const digest = createHmac("sha256", key).update(`${scope}|${subject}`).digest("hex").slice(0, 40);
    const { data, error } = await svc.rpc("rate_hit", { p_key: `${scope}:${windowSeconds}:${digest}`, p_max: max, p_window_s: windowSeconds });
    return error ? true : data !== false;
  } catch {
    return true;
  }
}

/** True when every limit still has room. Each one is counted, refused or not. */
export async function withinLimits(...limits: Limit[]): Promise<boolean> {
  return (await Promise.all(limits.map(hit))).every(Boolean);
}
