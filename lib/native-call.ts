"use client";

/**
 * Native incoming calls in the POLITIQUE apps (folder `mobile/`).
 *
 * Android: the app rings with a full-screen call notification. "Answer" opens the conversation
 * with `?call=<id>&answer=1`, and the page picks the call up by itself.
 *
 * iPhone: a VoIP push wakes the app and CallKit rings like a phone call. The app's own plugin
 * "PolitiqueCall" (mobile/ios/App/App/PolitiqueCallPlugin.swift) gives the page the VoIP token,
 * the call answered on the CallKit screen, and the end of the call. The VoIP token is stored in
 * push_subscriptions as `https://native.invalid/ios-voip/<token>` (lib/native-push.ts sends to it).
 *
 * On the website, every function here does nothing.
 */

import { NATIVE_HOST, nativePlatform, reportNative } from "./native";

type Handle = { remove: () => Promise<void> };
type CallPlugin = {
  getVoipToken: () => Promise<{ token?: string }>;
  consumePendingAnswer: () => Promise<{ call_id?: string }>;
  endCall: (o: { callId: string }) => Promise<void>;
  /** Builds from 1.0.1 on: older ones answer with an error, which is ignored. */
  pageRuns: (o: { callId: string }) => Promise<void>;
  addListener: (event: string, cb: (d: { call_id?: string; token?: string }) => void) => Promise<Handle>;
};

const VOIP_KEY = "native-voip-endpoint";
const VOIP_SYNCED = "voip-synced";

// Boxed: a plugin is a thenable Proxy, and a promise resolved with it never settles (lib/native.ts).
let cached: Promise<{ p: CallPlugin } | null> | null = null;
// Never `return` the plugin itself from an async function either: callers read `.p` from the box.
function plugin(): Promise<{ p: CallPlugin } | null> {
  if (nativePlatform() !== "ios") return Promise.resolve(null);
  cached ??= import("@capacitor/core").then(({ registerPlugin }) => ({ p: registerPlugin<CallPlugin>("PolitiqueCall") })).catch(() => null);
  return cached;
}

function store(k: string, v?: string | null) {
  try {
    if (v === undefined) return localStorage.getItem(k);
    if (v === null) localStorage.removeItem(k);
    else localStorage.setItem(k, v);
  } catch {}
  return null;
}

async function saveVoip(token: string) {
  const endpoint = `${NATIVE_HOST}ios-voip/${token}`;
  // Saved again once per launch, like the alert token: the server drops a token APNs once refused,
  // and a phone that only saved it "when it changed" would then never ring natively again.
  try {
    if (sessionStorage.getItem(VOIP_SYNCED) === endpoint) return;
  } catch {}
  const r = await fetch("/api/push/subscribe", {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint, keys: { p256dh: "ios-voip", auth: "native" } }),
  }).catch(() => null);
  reportNative("voip-save", { saved: Boolean(r?.ok), status: r?.status ?? 0 });
  if (!r?.ok) return;
  store(VOIP_KEY, endpoint);
  try {
    sessionStorage.setItem(VOIP_SYNCED, endpoint);
  } catch {}
}

/** Calls answered before the page was ready: Android's answer link, or the CallKit screen. */
export async function takePendingAnswer(): Promise<string | null> {
  const platform = nativePlatform();
  if (platform === "android") {
    const url = new URL(window.location.href);
    const id = url.searchParams.get("call");
    const answer = url.searchParams.get("answer") === "1";
    if (!id) return null;
    url.searchParams.delete("call");
    url.searchParams.delete("answer");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    return answer ? id : null;
  }
  const p = (await plugin())?.p;
  if (!p) return null;
  try {
    return (await p.consumePendingAnswer()).call_id ?? null;
  } catch {
    return null;
  }
}

/**
 * iPhone: keeps the VoIP token saved for the signed-in member, and hears what happens on the
 * CallKit screen. Returns a cleanup function.
 */
export async function initNativeCalls(on: { answer: (callId: string) => void; end: (callId: string) => void; push?: () => void }) {
  const p = (await plugin())?.p;
  if (!p) return () => {};
  const handles: Promise<Handle>[] = [
    p.addListener("voipToken", (d) => d.token && void saveVoip(d.token)),
    p.addListener("callAnswered", (d) => d.call_id && on.answer(d.call_id)),
    // A call rang while the app is on screen: CallKit leaves it to the page, which must be reachable.
    p.addListener("callPush", () => on.push?.()),
    p.addListener("callEnded", (d) => d.call_id && on.end(d.call_id)),
  ];
  try {
    const { token } = await p.getVoipToken();
    if (token) await saveVoip(token);
    else reportNative("voip-token", { token: false });
  } catch (e) {
    reportNative("voip-token", { token: false, error: String(e).slice(0, 160) });
  }
  return () => handles.forEach((h) => void h.then((x) => x.remove()).catch(() => {}));
}

/**
 * CallKit calls this page answered, kept in localStorage. If the page dies during a call (iOS kills
 * a page that uses too much memory and the app loads it again), the new page knows nothing of the
 * call, but CallKit still shows it: the green camera in the Dynamic Island and the call screen with
 * its timer stayed on for an hour and a half after the call itself was gone (2026-12-17). The new
 * page ends those leftovers as soon as it starts (endStrayNativeCalls).
 */
const OWNED_KEY = "pq-callkit-calls";

function owned(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(OWNED_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(-8) : [];
  } catch {
    return [];
  }
}

function setOwned(ids: string[]) {
  try {
    if (ids.length) localStorage.setItem(OWNED_KEY, JSON.stringify(ids.slice(-8)));
    else localStorage.removeItem(OWNED_KEY);
  } catch {}
}

/** A call answered on the CallKit screen: remembered until the page ends it. */
export function rememberNativeCall(callId: string) {
  if (nativePlatform() !== "ios") return;
  if (!owned().includes(callId)) setOwned([...owned(), callId]);
}

/**
 * The page's own engine took a call answered on the CallKit screen. Without this word the app would
 * close the system call after a while, taking it for one that never started.
 */
export function pageRunsCall(callId: string) {
  void plugin().then((b) => b?.p.pageRuns({ callId }).catch(() => {}));
}

/** The page ended the call: close the CallKit call too. */
export function endNativeCall(callId: string) {
  setOwned(owned().filter((x) => x !== callId));
  void plugin().then((b) => b?.p.endCall({ callId }).catch(() => {}));
}

/** New page: end every CallKit call left by an earlier page, except the ones still going (answered now, or run by the app's own engine). */
export function endStrayNativeCalls(...keep: (string | null)[]) {
  for (const id of owned()) if (!keep.includes(id)) endNativeCall(id);
}

/** Sign-out: this iPhone stops ringing for the member. */
export async function forgetVoip() {
  const endpoint = store(VOIP_KEY);
  store(VOIP_KEY, null);
  if (!endpoint) return;
  await fetch("/api/push/subscribe", {
    method: "DELETE",
    credentials: "include",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint }),
  }).catch(() => {});
}
