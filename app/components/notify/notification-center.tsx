"use client";

import { refreshQuietly } from "@/lib/fresh-screens";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { messagePreview } from "@/lib/dm-media";
import { describe, hrefFor, type Lang, type NotifType } from "@/lib/notify";
import { loadDetails } from "@/lib/notify-detail";
import { isSeen, POST_NEWS, postsOnScreen } from "@/lib/seen";
import { type ForegroundPush, clearDelivered, clearReadDelivered, initNative, isNativeApp, setNativeBadge } from "@/lib/native";
import { forgetDevice, registerWorker, syncPush } from "@/lib/push-client";
import { browserClient } from "@/lib/supabase/lazy";
import { onSignedOut, realtimeAuthReady } from "@/lib/supabase/realtime-auth";
import { unreadStore, useUnread } from "@/lib/unread-store";
import { Avatar } from "../ui/avatar";
import { I } from "../ui/icons";
import { PushPrompt } from "./push-prompt";

type Row = { id: string; user_id: string; actor_id: string | null; type: NotifType; post_id: string | null; ref_id: string | null };
type Toast = { id: string; title: string; body: string; href: string; avatar: string | null; name: string; type: NotifType };

const TOAST_MS = 6000;
/** How long something stays in front of the member before it counts as seen. */
const SEEN_MS = 1000;

/**
 * Messages have reached this phone or browser: the senders' second tick (migration 0026). Once
 * when the app or site opens or comes back, and for each message that arrives live. The database
 * only writes where something new arrived, so calling it often costs nothing.
 */
let lastDelivered = 0;
function delivered(conversationId?: string | null) {
  if (!conversationId) {
    if (Date.now() - lastDelivered < 15_000) return;
    lastDelivered = Date.now();
  }
  void browserClient()
    .then(async (supabase) => {
      // After a session ends in an open tab the call would go out as a visitor and be refused.
      if (!(await supabase.auth.getSession()).data.session) return;
      await supabase.rpc("mark_delivered", conversationId ? { cid: conversationId } : {});
    })
    .catch(() => {});
}
const MAX_TOASTS = 3;

// ---------------------------------------------------------------------------
// Sound: a short two-note chime made with Web Audio (no file to download).
// Browsers only allow sound after the person has touched the page once.
// ---------------------------------------------------------------------------
let audio: AudioContext | null = null;
function unlockAudio() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    audio ??= new Ctx();
    if (audio.state === "suspended") void audio.resume();
  } catch {}
}
export function chime(kind: "message" | "other") {
  if (!audio || audio.state !== "running") return;
  const now = audio.currentTime;
  const notes = kind === "message" ? [880, 1318.5] : [1046.5];
  notes.forEach((f, i) => {
    const o = audio!.createOscillator();
    const g = audio!.createGain();
    o.type = "sine";
    o.frequency.value = f;
    const t = now + i * 0.11;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.18, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.32);
    o.connect(g).connect(audio!.destination);
    o.start(t);
    o.stop(t + 0.35);
  });
}

/**
 * Everything that makes the site feel alive when something happens to you:
 * live unread badges, a banner with a sound for each new notification or message,
 * the count in the tab title and on the installed app's icon, and the push
 * subscription kept in step with the signed-in account.
 */
export function NotificationCenter({ lang, viewerId, initial }: { lang: Lang; viewerId: string; initial: Promise<{ notifications: number; messages: number }> | null }) {
  const pathname = usePathname();
  const router = useRouter();
  const unread = useUnread();
  const [toasts, setToasts] = useState<Toast[]>([]);
  // The real counts have arrived (before that the store says 0, which must not clear the app icon).
  const [known, setKnown] = useState(false);
  const sound = useRef(true);
  const path = useRef(pathname);
  path.current = pathname;
  // When each page last got a banner, so a push for the same thing does not show a second one.
  const recent = useRef(new Map<string, number>());

  // First counts from the server, then live.
  useEffect(() => {
    let live = true;
    if (initial)
      Promise.resolve(initial).then(
        (u) => {
          if (!live) return;
          unreadStore.set(u);
          setKnown(true);
        },
        () => {},
      );
    return () => {
      live = false;
    };
  }, [initial]);

  const refresh = useCallback(async () => {
    const { data } = await (await browserClient()).rpc("unread_counts");
    const u = (data as { notifications: number; messages: number }[] | null)?.[0];
    if (!u) return;
    unreadStore.set({ notifications: Number(u.notifications), messages: Number(u.messages) });
    setKnown(true);
  }, []);

  // Sound preference, read once and updated live by the settings form.
  useEffect(() => {
    void browserClient()
      .then((supabase) => supabase.from("notification_prefs").select("sound").eq("user_id", viewerId).maybeSingle())
      .then(({ data }: { data: { sound: boolean } | null }) => {
        if (data) sound.current = data.sound;
      });
    const onPrefs = (e: Event) => {
      const d = (e as CustomEvent<{ sound?: boolean }>).detail;
      if (typeof d?.sound === "boolean") sound.current = d.sound;
    };
    window.addEventListener("politique:prefs", onPrefs);
    return () => window.removeEventListener("politique:prefs", onPrefs);
  }, [viewerId]);

  const dismiss = useCallback((id: string) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  const show = useCallback(
    async (row: Row) => {
      const supabase = await browserClient();
      const [actor, post, msg] = await Promise.all([
        row.actor_id ? supabase.from("profiles").select("display_name, handle, avatar_url").eq("id", row.actor_id).maybeSingle() : Promise.resolve({ data: null }),
        row.post_id ? supabase.from("posts").select("text").eq("id", row.post_id).maybeSingle() : Promise.resolve({ data: null }),
        row.type === "message" && row.ref_id
          ? supabase.from("messages").select("text, media").eq("conversation_id", row.ref_id).order("created_at", { ascending: false }).limit(1).maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      const a = actor.data as { display_name: string; handle: string; avatar_url: string | null } | null;
      // Pharmacies, prices, jobs...: say what it is about, as the push and the list do.
      const d = row.ref_id && row.type !== "message" ? (await loadDetails(supabase, [row]).catch(() => null))?.get(row.ref_id) : undefined;
      const { title, body } = describe({
        detail: d?.text(lang) ?? null,
        detailTitle: d?.title?.(lang) ?? null,
        type: row.type,
        actorName: a?.display_name ?? null,
        postText: (post.data as { text: string } | null)?.text ?? null,
        messageText: msg.data ? messagePreview((msg.data as { text: string; media: unknown }).text, (msg.data as { media: unknown }).media, lang) || null : null,
        lang,
      });
      const toast: Toast = { id: row.id, title, body, href: hrefFor({ ...row, actorHandle: a?.handle, refHref: d?.href }), avatar: a?.avatar_url ?? null, name: a?.display_name ?? "POLITIQUE", type: row.type };
      recent.current.set(toast.href, Date.now());
      setToasts((t) => [toast, ...t.filter((x) => x.id !== row.id && !(x.id.startsWith("push:") && x.href === toast.href) && !(row.type === "message" && x.type === "message" && x.href === toast.href))].slice(0, MAX_TOASTS));
      if (sound.current && document.visibilityState === "visible") chime(row.type === "message" ? "message" : "other");
      window.setTimeout(() => dismiss(row.id), TOAST_MS);
    },
    [lang, dismiss],
  );

  // A push that reached the open app (iOS and Android stay silent then). Usually the live connection
  // has already shown it; it matters when that connection is still waking up after the app was in
  // the background, or the page sat behind the in-app browser.
  const showPush = useCallback(
    (p: ForegroundPush) => {
      const href = p.url;
      const seen = recent.current.get(href);
      if (seen && Date.now() - seen < 15000) return;
      if (path.current === href) return;
      if (p.type === "message" && path.current.startsWith("/messages")) return;
      recent.current.set(href, Date.now());
      const id = `push:${href}`;
      const type = (p.type || "mention") as NotifType;
      setToasts((t) => [{ id, title: p.title, body: p.body, href, avatar: null, name: "POLITIQUE", type }, ...t.filter((x) => x.href !== href)].slice(0, MAX_TOASTS));
      if (type === "message") unreadStore.set((u) => ({ ...u, messages: u.messages + 1 }));
      else if (path.current !== "/notifications") unreadStore.set((u) => ({ ...u, notifications: u.notifications + 1 }));
      if (sound.current && document.visibilityState === "visible") chime(type === "message" ? "message" : "other");
      window.setTimeout(() => dismiss(id), TOAST_MS);
    },
    [dismiss],
  );

  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;

  // Live notifications over Supabase Realtime.
  useEffect(() => {
    let gone = false;
    let joinedOnce = false;
    let stop: (() => void) | null = null;
    void browserClient().then(async (supabase) => {
      // Joined before the session reaches the live connection, the server checks the filter
      // as a visitor and refuses it: no live notification until the page is reloaded.
      await realtimeAuthReady(supabase);
      if (gone) return;
      const channel = supabase
        .channel(`notify-${viewerId}`)
        .on("postgres_changes", { event: "INSERT", schema: "politique", table: "notifications", filter: `user_id=eq.${viewerId}` }, (payload: { new: Row }) => {
          const row = payload.new;
          // A reaction to one's message only rings the phone, like other messaging apps.
          if (row.type === "message_reaction") return;
          const openChat = row.type === "message" && path.current === `/messages/${row.ref_id}`;
          if (row.type === "message") {
            delivered(row.ref_id);
            // The conversation on screen is read as it arrives: no badge, no banner.
            if (!openChat && !path.current.startsWith("/messages")) unreadStore.set((u) => ({ ...u, messages: u.messages + 1 }));
            if (openChat) return;
            // The conversation list on screen shows the new message at once.
            if (path.current === "/messages") refreshQuietly(router, "/messages", 0);
          } else if (path.current === "/notifications") {
            // Already looking at the list: it refreshes, no badge.
            refreshQuietly(router, "/notifications", 0);
          } else {
            unreadStore.set((u) => ({ ...u, notifications: u.notifications + 1 }));
          }
          void show(row);
        })
        // The connection drops and joins again by itself (network change, phone asleep): whatever
        // arrived in between was never pushed, so the badges are counted again on each re-join.
        .subscribe((status: string) => {
          if (status !== "SUBSCRIBED") return;
          if (joinedOnce) void refreshRef.current();
          joinedOnce = true;
        });
      const unwatch = onSignedOut(supabase, () => void supabase.removeChannel(channel));
      stop = () => {
        unwatch();
        void supabase.removeChannel(channel);
      };
    });
    return () => {
      gone = true;
      stop?.();
    };
  }, [viewerId, show, router]);

  // What the unread notifications are about, to know when the member has it in front of them
  // (lib/seen.ts). Read again when their number changes: most pages then cost no request at all.
  const waiting = useRef<{ count: number; rows: (Row & { href: string })[] }>({ count: 0, rows: [] });
  const seeing = useRef(false);
  const see = useCallback(async () => {
    const count = unreadStore.get().notifications;
    if (!count) waiting.current = { count: 0, rows: [] };
    // The Notifications page marks everything read itself.
    if (!count || seeing.current || path.current === "/notifications" || document.visibilityState !== "visible") return;
    seeing.current = true;
    try {
      const supabase = await browserClient();
      if (waiting.current.count !== count) {
        const { data, error } = await supabase.from("notifications").select("id, user_id, actor_id, type, post_id, ref_id").eq("user_id", viewerId).is("read_at", null).neq("type", "message").order("created_at", { ascending: false }).limit(200);
        if (error) return;
        const rows = (data ?? []) as Row[];
        const actors = Array.from(new Set(rows.filter((r) => (r.type === "follow" || r.type === "follow_accepted") && r.actor_id).map((r) => r.actor_id as string)));
        const [details, people] = await Promise.all([
          loadDetails(supabase, rows),
          actors.length ? supabase.from("profiles").select("id, handle").in("id", actors) : Promise.resolve({ data: [] }),
        ]);
        const handle = new Map(((people.data ?? []) as { id: string; handle: string }[]).map((p) => [p.id, p.handle]));
        waiting.current = { count, rows: rows.map((r) => ({ ...r, href: hrefFor({ ...r, actorHandle: r.actor_id ? handle.get(r.actor_id) : null, refHref: r.ref_id ? details.get(r.ref_id)?.href : null }) })) };
      }
      const shown = waiting.current.rows.some((r) => POST_NEWS.includes(r.type)) ? postsOnScreen() : undefined;
      const seen = waiting.current.rows.filter((r) => isSeen(r, r.href, location.href, shown));
      if (!seen.length) return;
      const { error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).in("id", seen.map((r) => r.id)).is("read_at", null);
      if (error) return;
      waiting.current = { count: -1, rows: [] };
      await refreshRef.current();
      void clearReadDelivered(supabase);
    } catch {
      /* no network: seen again at the next page */
    } finally {
      seeing.current = false;
    }
  }, [viewerId]);

  useEffect(() => {
    let timer = 0;
    const later = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => void see(), SEEN_MS);
    };
    later();
    // The page under the finger scrolls inside its own box on some screens: listen on the way down.
    document.addEventListener("scroll", later, { capture: true, passive: true });
    document.addEventListener("visibilitychange", later);
    window.addEventListener("hashchange", later);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("scroll", later, { capture: true });
      document.removeEventListener("visibilitychange", later);
      window.removeEventListener("hashchange", later);
    };
  }, [see, pathname, unread.notifications]);

  // In the apps, what was read elsewhere, or is on screen again after the phone was put away, leaves
  // the phone's notification list when the app opens or comes back.
  const tidy = useCallback(() => {
    const here = path.current;
    if (here === "/notifications") void clearDelivered((_, type) => type !== "message");
    else if (here.startsWith("/messages/")) void clearDelivered((url) => url === here || url.startsWith(`${here}?`));
    if (isNativeApp()) void browserClient().then((supabase) => clearReadDelivered(supabase)).catch(() => {});
  }, []);

  // Phones pause the live connection in the background: recount when the page comes back, and
  // whatever arrived meanwhile has now reached this device.
  useEffect(() => {
    delivered();
    // Later than the first paint: the app's own plugins are awake by then.
    const first = window.setTimeout(tidy, 3000);
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void refresh();
      delivered();
      tidy();
      // The list is on screen: it takes in, and marks read, what arrived meanwhile.
      if (path.current === "/notifications") refreshQuietly(router, "/notifications", 0);
    };
    const onOnline = () => void refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      window.clearTimeout(first);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
    };
  }, [refresh, tidy, router]);

  // Opening a page clears its badge locally; the server marks rows read.
  useEffect(() => {
    if (pathname === "/notifications") unreadStore.set((u) => ({ ...u, notifications: 0 }));
    if (pathname.startsWith("/messages")) unreadStore.set((u) => ({ ...u, messages: 0 }));
    setToasts((t) => t.filter((x) => x.href !== pathname));
    // In the apps, the notifications for what is now on screen leave Notification Center too.
    if (pathname === "/notifications") void clearDelivered((_, type) => type !== "message");
    else if (pathname.startsWith("/messages/")) void clearDelivered((url) => url === pathname || url.startsWith(`${pathname}?`));
  }, [pathname]);

  // Count in the tab title and on the installed app's icon.
  const total = unread.notifications + unread.messages;
  useEffect(() => {
    const apply = () => {
      const base = document.title.replace(/^\(\d+\+?\) /, "");
      const want = total ? `(${total > 99 ? "99+" : total}) ${base}` : base;
      if (document.title !== want) document.title = want;
    };
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(document.head, { childList: true, subtree: true, characterData: true });
    const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    // The apps' icon (WKWebView and Android's WebView have no Badging API).
    if (isNativeApp()) {
      if (known) void setNativeBadge(total);
    }
    else if (total && nav.setAppBadge) nav.setAppBadge(total).catch(() => {});
    else if (!total && nav.clearAppBadge) nav.clearAppBadge().catch(() => {});
    return () => mo.disconnect();
  }, [total, known]);

  // Service worker: register, keep the subscription with this account, follow taps on notifications.
  useEffect(() => {
    void registerWorker().then(() => syncPush());
    // Inside the Android/iOS app: notification channels and taps on native notifications.
    let stopNative: (() => void) | undefined;
    let gone = false;
    void initNative((path) => router.push(path), showPush).then((stop) => (gone ? stop() : (stopNative = stop)));
    const onMsg = (e: MessageEvent) => {
      if (e.data?.kind === "navigate" && typeof e.data.url === "string") router.push(new URL(e.data.url).pathname);
    };
    navigator.serviceWorker?.addEventListener("message", onMsg);
    // Signing out unsubscribes this browser, so a shared phone stops receiving the account's notifications.
    const onSubmit = (e: Event) => {
      if ((e.target as HTMLElement | null)?.closest?.("[data-signout]")) {
        try {
          sessionStorage.removeItem("push-synced");
          sessionStorage.removeItem("voip-synced");
        } catch {}
        void forgetDevice();
      }
    };
    document.addEventListener("submit", onSubmit, true);
    const unlock = () => unlockAudio();
    window.addEventListener("pointerdown", unlock, { passive: true });
    window.addEventListener("keydown", unlock);
    return () => {
      gone = true;
      stopNative?.();
      navigator.serviceWorker?.removeEventListener("message", onMsg);
      document.removeEventListener("submit", onSubmit, true);
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, [router, showPush]);

  return (
    <>
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-0 z-[60] flex flex-col items-center gap-2 px-3 sm:inset-x-auto sm:right-4 sm:top-4 sm:items-end sm:px-0"
        style={{ paddingTop: "max(env(safe-area-inset-top), 10px)" }}
      >
        {toasts.map((t) => (
          <div key={t.id} role="status" className="toast-in pointer-events-auto flex w-full max-w-[420px] items-start gap-3 glass-thick rounded-[24px] p-3 sm:w-[380px]">
            <Link href={t.href} onClick={() => dismiss(t.id)} className="flex min-w-0 flex-1 items-start gap-3">
              <span className="relative flex-none">
                <Avatar src={t.avatar} name={t.name} size={40} />
                <span className={`absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full ring-2 ring-card ${t.type === "message" ? "bg-green text-white" : "bg-orange text-white"}`}>
                  {t.type === "message" ? <I.mail className="h-3 w-3" /> : <I.bell className="h-3 w-3" />}
                </span>
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px] font-bold">{t.title}</span>
                {t.body && <span className="line-clamp-2 block text-[14px] leading-snug text-muted">{t.body}</span>}
              </span>
            </Link>
            <button type="button" onClick={() => dismiss(t.id)} aria-label={lang === "fr" ? "Fermer" : "Close"} className="icon-btn -mr-1 -mt-1 flex-none">
              <I.x className="h-4 w-4" />
            </button>
          </div>
        ))}
      </div>
      <PushPrompt lang={lang} />
    </>
  );
}
