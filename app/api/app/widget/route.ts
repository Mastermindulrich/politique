import { NextResponse, type NextRequest } from "next/server";
import { appTokenUser } from "@/lib/app-token";
import { communeLabel } from "@/lib/ci-geo";
import { activeAlerts, currentPrices, pharmaciesNow } from "@/lib/data/everyday";
import { dutyOver, pharmacyName } from "@/lib/everyday";
import { ALERT_LABEL, DOC_LABEL, daysUntil, type DocType } from "@/lib/everyday";
import { createServiceClient } from "@/lib/supabase/server";
import { orNull } from "@/lib/must-read";

export const dynamic = "force-dynamic";

/**
 * What the iPhone widgets show (mobile/ios/App/PolitiqueWidgets): the member's commune today
 * (alerts, on-duty pharmacies, official prices), their next document deadline, unread messages and
 * notifications with who wrote, and the latest post of the commune's officials.
 *
 * Asked by the widget extension with the app's device token (lib/app-token.ts), never by a browser.
 * Kept small: a widget gets a few kilobytes and a few seconds.
 */
export async function GET(req: NextRequest) {
  const uid = appTokenUser(req);
  if (!uid) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const db = createServiceClient();
  if (!db) return NextResponse.json({ error: "unavailable" }, { status: 503 });

  const [{ data: me, error }, { data: priv, error: privError }] = await Promise.all([
    db.from("profiles").select("id, lang").eq("id", uid).maybeSingle(),
    db.from("private_profiles").select("vote_commune_id").eq("user_id", uid).maybeSingle(),
  ]);
  // A widget that is told "signed out" erases itself, and one told "no pharmacy" shows none. With
  // 503 it keeps what it showed last (WidgetData.swift, WidgetData.java).
  if (error || privError) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  if (!me) return NextResponse.json({ error: "signed_out" }, { status: 401 });
  const lang: "fr" | "en" = (me as { lang?: string }).lang === "en" ? "en" : "fr";
  const cid = (priv as { vote_commune_id: number | null } | null)?.vote_commune_id ?? null;
  const place = communeLabel(cid);

  const read = await orNull(Promise.all([
    activeAlerts(db, cid, 3),
    cid ? pharmaciesNow(db, cid) : Promise.resolve([]),
    currentPrices(db),
    db.from("document_reminders").select("doc_type, label, expires_on").eq("user_id", uid).gte("expires_on", new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10)).order("expires_on").limit(1),
    db.from("conversation_members").select("conversation_id, last_read_at, conversations!inner(last_message_at)").eq("user_id", uid).is("archived_at", null).not("conversations.last_message_at", "is", null).limit(400),
    db.from("notifications").select("id", { count: "exact", head: true }).eq("user_id", uid).is("read_at", null).neq("type", "message"),
    cid ? db.from("officials").select("profile_id, personal_profile_id, mandate").eq("commune_id", cid).eq("vacant", false).limit(10) : Promise.resolve({ data: [] }),
  ]));
  if (!read) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  const [alerts, pharmacies, prices, remindRes, convRes, notifRes, officialsRes] = read;

  // Unread conversations, counted like unread_counts(), and who wrote last in them.
  type Conv = { conversation_id: string; last_read_at: string | null; conversations: { last_message_at: string } | { last_message_at: string }[] };
  const unreadConvs = ((convRes.data ?? []) as Conv[])
    .map((r) => ({ id: r.conversation_id, read: r.last_read_at, at: (Array.isArray(r.conversations) ? r.conversations[0] : r.conversations)?.last_message_at }))
    .filter((r) => r.at && (!r.read || Date.parse(r.read) < Date.parse(r.at)))
    .sort((a, b) => Date.parse(b.at!) - Date.parse(a.at!));
  let senders: { name: string; avatar: string | null; at: string }[] = [];
  if (unreadConvs.length) {
    const { data: msgs } = await db.from("messages").select("conversation_id, sender_id, created_at").in("conversation_id", unreadConvs.slice(0, 8).map((c) => c.id)).neq("sender_id", uid).is("deleted_at", null).order("created_at", { ascending: false }).limit(40);
    const order: { sender: string; at: string }[] = [];
    for (const m of (msgs ?? []) as { sender_id: string; created_at: string }[]) if (!order.some((o) => o.sender === m.sender_id)) order.push({ sender: m.sender_id, at: m.created_at });
    if (order.length) {
      const { data: people } = await db.from("profiles").select("id, display_name, avatar_url").in("id", order.slice(0, 3).map((o) => o.sender));
      const byId = new Map(((people ?? []) as { id: string; display_name: string; avatar_url: string | null }[]).map((p) => [p.id, p]));
      senders = order.slice(0, 3).flatMap((o) => {
        const p = byId.get(o.sender);
        return p ? [{ name: p.display_name, avatar: p.avatar_url, at: o.at }] : [];
      });
    }
  }

  // The latest post of the commune's officials (their office account or their own).
  let elus: { name: string; avatar: string | null; text: string; at: string; url: string } | null = null;
  const authors = ((officialsRes.data ?? []) as { profile_id: string | null; personal_profile_id: string | null }[]).flatMap((o) => [o.profile_id, o.personal_profile_id]).filter((x): x is string => Boolean(x));
  if (authors.length) {
    const { data: post } = await db.from("posts").select("id, text, created_at, author:profiles!posts_author_id_fkey(display_name, avatar_url)").in("author_id", authors).eq("kind", "post").eq("visibility", "public").is("deleted_at", null).order("created_at", { ascending: false }).limit(1).maybeSingle();
    const p = post as { id: string; text: string; created_at: string; author: { display_name: string; avatar_url: string | null } | { display_name: string; avatar_url: string | null }[] | null } | null;
    const a = p ? (Array.isArray(p.author) ? p.author[0] : p.author) : null;
    if (p && a) elus = { name: a.display_name, avatar: a.avatar_url, text: p.text.slice(0, 220), at: p.created_at, url: `/p/${p.id}` };
  }

  const r = (remindRes.data ?? [])[0] as { doc_type: DocType; label: string | null; expires_on: string } | undefined;
  const reminder = r ? { label: (DOC_LABEL[r.doc_type] ?? DOC_LABEL.autre)[lang] + (r.label ? ` (${r.label})` : ""), days: daysUntil(r.expires_on), url: "/ma-commune#rappels" } : null;

  return NextResponse.json(
    {
      lang,
      commune: place && cid ? { id: cid, name: place.commune } : null,
      alerts: alerts.map((a) => ({ title: a.title, level: a.level, kind: a.kind, emoji: ALERT_LABEL[a.kind]?.emoji ?? "ℹ️", url: "/ma-commune/alertes", ends: a.ends_at })),
      pharmacies: pharmacies.filter((p) => !dutyOver(p.ends_on)).slice(0, 6).map((p) => ({ name: pharmacyName(p.name), phone: p.phone, zone: p.zone, place: p.place, until: p.ends_on })),
      prices: prices.slice(0, 5).map((p) => ({ product: p.product, label: p.label, price: p.price_fcfa, unit: p.unit })),
      reminder,
      unread: { messages: unreadConvs.length, notifications: notifRes.count ?? 0, senders },
      elus,
      updatedAt: new Date().toISOString(),
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
