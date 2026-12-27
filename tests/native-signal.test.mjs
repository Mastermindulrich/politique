import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
const sig = read("mobile/android/app/src/main/java/com/politiqueci/app/RealtimeSignal.java");

// Same rule as supabase-js (lib/call-session.ts "join:timeout"): a join that gets no answer starts over.
test("Android call signalling gives up on an unanswered join after 10 s and reconnects", () => {
  assert.match(sig, /JOIN_TIMEOUT_MS = 10_000/);
  assert.match(sig, /postDelayed\(joinTimeout, JOIN_TIMEOUT_MS\)/);
  // the timeout only acts while the join is still unanswered, and ends in the normal backoff
  assert.match(sig, /if \(closed \|\| joined \|\| socket == null\) return;\s*state\("join-timeout"\);\s*dropped\(\);/);
  // a drop or a close never leaves a timeout or a second reconnect behind
  const dropped = sig.slice(sig.indexOf("private void dropped()"));
  assert.match(dropped, /removeCallbacks\(joinTimeout\)/);
  assert.match(dropped, /removeCallbacks\(reconnect\)/);
  assert.match(dropped, /postDelayed\(reconnect, delay\)/);
  const close = sig.slice(sig.indexOf("void close()"), sig.indexOf("void send("));
  for (const r of ["beat", "joinTimeout", "reconnect"]) assert.match(close, new RegExp(`removeCallbacks\\(${r}\\)`), r);
  assert.match(close, /unregisterNetworkCallback\(networkWatch\)/);
});

test("Android call signalling moves to the new network at once (Wi-Fi <-> mobile data)", () => {
  assert.match(sig, /registerDefaultNetworkCallback\(cb\)/);
  const changed = sig.slice(sig.indexOf("private void networkChanged("), sig.indexOf("void connect()"));
  // the first answer is the starting network: no reconnect for it, unless a retry is waiting for one
  assert.match(changed, /boolean waiting = socket == null;\s*if \(before == null \? !waiting : before\.equals\(n\)\) return;/);
  // a real switch: old socket cancelled (ignored from then on), backoff reset, connect now
  assert.match(changed, /socket = null;\s*if \(ws != null\) ws\.cancel\(\);/);
  assert.match(changed, /retries = 0;/);
  assert.match(changed, /connect\(\);/);
  // the engine turns it on for every call, with the permission the app already holds
  assert.match(read("mobile/android/app/src/main/java/com/politiqueci/app/NativeCallEngine.java"), /signal\.watchNetwork\(ctx\);\s*signal\.connect\(\);/);
  assert.match(read("mobile/android/app/src/main/AndroidManifest.xml"), /android\.permission\.ACCESS_NETWORK_STATE/);
});

test("iPhone call signalling: join timeout, unanswered heartbeat, new network and one reconnect at a time", () => {
  const s = read("mobile/ios/App/App/RealtimeSignal.swift");
  assert.match(s, /joinTimeout: TimeInterval = 10/);
  assert.match(s, /!self\.closed, !self\.joined else \{ return \}\s*self\.onState\?\("join-timeout"\)\s*self\.dropped\(\)/);
  // a heartbeat still unanswered when the next is due means a dead socket
  assert.match(s, /if pendingBeat != nil \{\s*onState\?\("heartbeat-timeout"\)\s*dropped\(\)/);
  assert.match(s, /frameEvent == "phx_reply", let beat = pendingBeat, \(m\["ref"\] as\? String\) == beat \{\s*pendingBeat = nil/);
  // the first answer is the starting network; a later one replaces the socket at once
  assert.match(s, /guard let was = before, was != now else \{ return \}\s*retries = 0\s*dropped\(at: 0\)/);
  const stop = s.slice(s.indexOf("private func stopTimers()"), s.indexOf("private func watchNetwork()"));
  for (const t of ["heartbeat", "joinTimer", "reconnectTimer"]) assert.match(stop, new RegExp(`${t}\\?\\.invalidate\\(\\)`), t);
  const close = s.slice(s.indexOf("func close()"), s.indexOf("func close()") + 300);
  assert.match(close, /stopTimers\(\)\s*monitor\?\.cancel\(\)/);
});
