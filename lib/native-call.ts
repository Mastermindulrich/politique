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
export async function initNativeCalls(on: { answer: (callId: string) => void; end: (callId: string) => void }) {
  const p = (await plugin())?.p;
  if (!p) return () => {};
  const handles: Promise<Handle>[] = [
    p.addListener("voipToken", (d) => d.token && void saveVoip(d.token)),
    p.addListener("callAnswered", (d) => d.call_id && on.answer(d.call_id)),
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

/** The page ended the call: close the CallKit call too. */
export function endNativeCall(callId: string) {
  void plugin().then((b) => b?.p.endCall({ callId }).catch(() => {}));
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
