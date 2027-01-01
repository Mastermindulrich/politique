// The Android app's side of the site: the App Links file, and that the page and the native code
// still agree on the names they exchange. Run: node --experimental-strip-types --test tests/android-app.test.mts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fingerprints } from "../lib/assetlinks.ts";

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const A = "14:6D:E9:83:C5:73:06:50:D8:EE:B9:95:2F:34:FC:64:16:A0:83:42:E6:1D:BE:A8:8A:04:96:B2:3F:CF:44:E5";

test("assetlinks fingerprints: any hand-typed form, nothing else", () => {
  assert.deepEqual(fingerprints(A), [A]);
  assert.deepEqual(fingerprints(A.replace(/:/g, "").toLowerCase()), [A]);
  assert.deepEqual(fingerprints(` ${A},\n${A.replace("14", "15")} ; ${A}`), [A, A.replace("14", "15")]);
  assert.deepEqual(fingerprints(undefined), []);
  assert.deepEqual(fingerprints("not-a-print, 12:34"), []);
});

test("the app and the site use the same package and shell version", () => {
  const config = read("mobile/capacitor.config.ts");
  assert.match(config, /appId: "com\.politiqueci\.app"/);
  assert.match(config, /PolitiqueApp\/1\.0 PolitiqueAndroid\/2/);
  assert.match(read("app/.well-known/assetlinks.json/route.ts"), /com\.politiqueci\.app/);
  assert.match(read("lib/native.ts"), /PolitiqueAndroid\\\/\(\\d\+\)/);
});

test("every notification key the server sends as data is one the app reads", () => {
  const notifier = read("mobile/android/app/src/main/java/com/politiqueci/app/Notifier.java");
  const sender = read("lib/native-push.ts");
  const block = sender.slice(sender.indexOf("export function fcmDataMessage"), sender.indexOf("// iPhone: APNs"));
  const keys = new Set([...block.matchAll(/data\.(\w+) =/g)].map((m) => m[1]).concat(["type", "url", "tag", "title", "body"]));
  assert.ok(keys.size >= 10);
  for (const k of keys) assert.ok(notifier.includes(`d.get("${k}")`), `Notifier.java reads "${k}"`);
});

test("the page answers the names the Android app calls", () => {
  const main = read("mobile/android/app/src/main/java/com/politiqueci/app/MainActivity.java");
  const back = read("app/components/shell/edge-back.tsx");
  assert.ok(main.includes("window.PolitiqueBack"));
  for (const fn of ["start", "progress", "cancel", "commit"]) assert.match(back, new RegExp(`\\b${fn}\\(`), `PolitiqueBack.${fn}`);
  assert.ok(main.includes("politique:pip") && read("app/components/call/call-screen.tsx").includes("politique:pip"));
  assert.ok(main.includes("politique:hangup") && read("app/components/call/call-provider.tsx").includes("politique:hangup"));
  const plugin = read("mobile/android/app/src/main/java/com/politiqueci/app/PolitiqueShellPlugin.java");
  const shell = read("lib/android-shell.ts");
  for (const [, name] of shell.matchAll(/^  (\w+)\(o?/gm)) assert.match(plugin, new RegExp(`public void ${name}\\(PluginCall`), `PolitiqueShellPlugin.${name}`);
});

// ---- Sharing straight into a conversation, and bubbles ----

const ME = "11111111-1111-4111-8111-111111111111";
const AWA = "22222222-2222-4222-8222-222222222222";
const KOFFI = "33333333-3333-4333-8333-333333333333";
const GONE = "44444444-4444-4444-8444-444444444444";
const conv = (n: number) => `${String(n).repeat(8)}-0000-4000-8000-000000000000`;

/** A service-role client that answers each table from a function and records the filters it was given. */
function fakeDb(tables: Record<string, (filters: unknown[][]) => unknown>) {
  const log: { table: string; filters: unknown[][] }[] = [];
  const from = (table: string) => {
    const q = { table, filters: [] as unknown[][] };
    const b: Record<string, unknown> = {};
    for (const op of ["eq", "neq", "is", "in", "not", "or"]) b[op] = (...a: unknown[]) => (q.filters.push([op, ...a]), b);
    for (const op of ["select", "limit", "order", "range"]) b[op] = () => b;
    b.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => {
      log.push(q);
      return Promise.resolve({ data: tables[table]?.(q.filters) ?? [], error: null }).then(ok, ko);
    };
    return b;
  };
  return { log, from };
}

test("share sheet people: latest first, only where the member may write", async () => {
  const { recentConversations } = await import("../lib/app-messages.ts");
  const c = (n: number, at: string, over: Record<string, unknown> = {}) => ({ id: conv(n), is_group: false, title: null, last_message_at: at, send_admins_only: false, ...over });
  const mineRows = [1, 2, 3, 4, 5].map((n) => ({ conversation_id: conv(n), role: "member" }));
  const db = fakeDb({
    conversation_members: (f) =>
      f.some((x) => x[0] === "neq") ? [{ conversation_id: conv(1), user_id: AWA }, { conversation_id: conv(2), user_id: KOFFI }, { conversation_id: conv(5), user_id: GONE }] : mineRows,
    conversations: () => [
      c(1, "2026-12-09T10:00:00Z"),
      c(2, "2026-12-09T12:00:00Z"),
      c(3, "2026-12-09T11:00:00Z", { is_group: true, title: " Quartier Riviera " }),
      c(4, "2026-12-09T13:00:00Z", { is_group: true, title: "Annonces", send_admins_only: true }),
      c(5, "2026-12-09T14:00:00Z"),
    ],
    profiles: () => [{ id: AWA, display_name: "Awa", avatar_url: "https://x.example/a.jpg" }, { id: KOFFI, display_name: "Koffi", avatar_url: "javascript:alert(1)" }],
    blocks: () => [],
  });
  const list = await recentConversations(db as never, ME);
  // The admins-only group and the conversation whose other member is gone are left out.
  assert.deepEqual(list, [
    { id: conv(2), name: "Koffi", avatar: null, group: false },
    { id: conv(3), name: "Quartier Riviera", avatar: null, group: true },
    { id: conv(1), name: "Awa", avatar: "https://x.example/a.jpg", group: false },
  ]);
  const mine = db.log.find((q) => q.table === "conversation_members")!;
  assert.ok(mine.filters.some((f) => f[0] === "eq" && f[1] === "user_id" && f[2] === ME), "only the member's own conversations");
  assert.ok(mine.filters.some((f) => f[0] === "is" && f[1] === "left_at") && mine.filters.some((f) => f[0] === "is" && f[1] === "archived_at"), "not left, not archived");

  const blocked = fakeDb({
    conversation_members: (f) => (f.some((x) => x[0] === "neq") ? [{ conversation_id: conv(1), user_id: AWA }] : [mineRows[0]]),
    conversations: () => [c(1, "2026-12-09T10:00:00Z")],
    profiles: () => [{ id: AWA, display_name: "Awa", avatar_url: null }],
    blocks: () => [{ blocker_id: AWA, blocked_id: ME }],
  });
  assert.deepEqual(await recentConversations(blocked as never, ME), []);
});

test("send to a chat: search by name or @handle, accents ignored, archived only when searching", async () => {
  const { shareTargets, fold } = await import("../lib/app-messages.ts");
  assert.equal(fold("  Évelyne KOUASSI "), "evelyne kouassi");
  const c = (n: number, at: string | null, over: Record<string, unknown> = {}) => ({ id: conv(n), is_group: false, title: null, last_message_at: at, send_admins_only: false, ...over });
  const db = fakeDb({
    conversation_members: (f) =>
      f.some((x) => x[0] === "neq")
        ? [{ conversation_id: conv(1), user_id: AWA }, { conversation_id: conv(2), user_id: KOFFI }, { conversation_id: conv(3), user_id: AWA }, { conversation_id: conv(3), user_id: KOFFI }]
        : [{ conversation_id: conv(1), role: "member", archived_at: null }, { conversation_id: conv(2), role: "member", archived_at: "2026-12-01T00:00:00Z" }, { conversation_id: conv(3), role: "member", archived_at: null }],
    conversations: () => [c(1, "2026-12-09T10:00:00Z"), c(2, "2026-12-09T12:00:00Z"), c(3, null, { is_group: true })],
    profiles: () => [{ id: AWA, display_name: "Awa Évelyne", avatar_url: null, handle: "awa" }, { id: KOFFI, display_name: "Koffi", avatar_url: null, handle: "kof_ci" }],
    blocks: () => [],
  });
  // A group without a name is named after its members; a new group shows before its first message.
  const named = await shareTargets(db as never, ME, { max: 50, archived: true });
  assert.deepEqual(named.map((t) => [t.name, Boolean(t.archived)]), [["Koffi", true], ["Awa Évelyne", false], ["Awa, Koffi", false]]);
  assert.equal(named.find((t) => t.group)!.members, 3);
  assert.deepEqual((await shareTargets(db as never, ME, { max: 50, q: "evelyne" })).map((t) => t.name), ["Awa Évelyne"]);
  assert.deepEqual((await shareTargets(db as never, ME, { max: 50, q: "@kof" })).map((t) => t.name), ["Koffi"]);
  // Without a search, the query itself leaves archived conversations out.
  db.log.length = 0;
  await shareTargets(db as never, ME, { max: 6 });
  assert.ok(db.log.find((q) => q.table === "conversation_members")!.filters.some((f) => f[0] === "is" && f[1] === "archived_at"));
});

test("the share target, the bubble and the site agree on their names", () => {
  const java = (f: string) => read(`mobile/android/app/src/main/java/com/politiqueci/app/${f}.java`);
  const manifest = read("mobile/android/app/src/main/AndroidManifest.xml");
  const shortcuts = read("mobile/android/app/src/main/res/xml/shortcuts.xml");
  const category = /CATEGORY = "([^"]+)"/.exec(java("Conversations"))![1];
  assert.equal([...shortcuts.matchAll(/<category android:name="([^"]+)"/g)].every((m) => m[1] === category), true);
  assert.match(shortcuts, /targetClass="com\.politiqueci\.app\.ShareActivity"/);
  assert.match(manifest, /android\.app\.shortcuts" android:resource="@xml\/shortcuts"/);
  // What the phone calls on the site exists there.
  assert.ok(java("Conversations").includes('"/api/app/conversations"') && read("app/api/app/conversations/route.ts").includes("recentConversations"));
  assert.ok(java("ShareQueue").includes('"/api/app/send"') && read("app/api/app/send/route.ts").includes('form.getAll("conversation")'));
  // Sent to some of the picked chats only: the site lists the others under "failed", and the sheet names them.
  assert.match(read("app/api/app/send/route.ts"), /failed\.push\(\{ conversation: cid/);
  assert.match(java("ShareQueue"), /optJSONArray\("failed"\)[\s\S]*optString\("conversation"/);
  assert.match(java("ShareQueue"), /R\.string\.share_sent_partial/);
  // A bubble: declared the way Android requires, and recognised by the site.
  const bubble = /<activity\s+android:name="\.BubbleActivity"[^>]*>/.exec(manifest)![0];
  for (const need of ['allowEmbedded="true"', 'resizeableActivity="true"', 'documentLaunchMode="always"', 'exported="false"']) assert.ok(bubble.includes(need), need);
  const agent = /USER_AGENT = "([^"]+)"/.exec(java("BubbleActivity"))![1];
  assert.match(agent, /^PolitiqueBubble\/\d+$/);
  assert.ok(read("lib/native.ts").includes("PolitiqueBubble\\/") && read("app/(app)/layout.tsx").includes("PolitiqueBubble\\/"));
  // A bubble lives as long as its notification: the page must not remove it from inside the bubble.
  assert.match(read("lib/native.ts"), /clearDelivered[^{]*\{\s*if \(!nativePlatform\(\) \|\| inBubble\(\)\) return;/);
});

test("the reply typed on a notification reaches the app on every Android version", () => {
  // The intent that carries typed text back must be mutable; marking it immutable on Android 11
  // and earlier delivers an empty reply.
  const notifier = read("mobile/android/app/src/main/java/com/politiqueci/app/Notifier.java");
  const flags = notifier.slice(notifier.indexOf("private static int flags(boolean mutable)"), notifier.indexOf("private static NotificationCompat.Builder base"));
  assert.match(flags, /if \(mutable\) return PendingIntent\.FLAG_UPDATE_CURRENT \| \(Build\.VERSION\.SDK_INT >= 31 \? PendingIntent\.FLAG_MUTABLE : 0\);/);
  assert.match(notifier, /PendingIntent\.getBroadcast\(ctx, tag\.hashCode\(\), reply, flags\(true\)\)/);
});

test("cold start: the engine only starts for a screen, everything ahead can be turned off from the site", () => {
  const java = (f: string) => read(`mobile/android/app/src/main/java/com/politiqueci/app/${f}.java`);
  const manifest = read("mobile/android/app/src/main/AndroidManifest.xml");
  const start = java("Start");
  // The application class exists and is the one Android runs first.
  assert.match(manifest, /<application\s+android:name="\.PolitiqueApp"/);
  assert.match(java("PolitiqueApp"), /Start\.early\(this\)/);
  // A notification, a widget refresh or a job create the process too: no engine for them.
  const early = start.slice(start.indexOf("static void early"), start.indexOf("private static boolean launching"));
  assert.match(early, /"off"\.equals\(mode\(app\)\) \|\| !launching\(\)\) return;/);
  assert.match(start, /importance == ActivityManager\.RunningAppProcessInfo\.IMPORTANCE_FOREGROUND/);
  // Every call into the web view is behind its own feature check, and inside a try.
  for (const feature of ["MULTI_PROFILE", "ADD_QUIC_HINTS_V1", "PRECONNECT", "WARM_UP_RENDERER_PROCESS", "PROFILE_URL_PREFETCH", "DOWNLOAD_FAVICONS_ENABLED", "HTTP_CACHE_MANAGER"]) {
    assert.ok(start.includes(`WebViewFeature.isFeatureSupported(WebViewFeature.${feature})`), feature);
  }
  assert.equal((start.match(/catch \(Throwable t\)/g) ?? []).length >= 3, true);
  // The page is only fetched ahead for a signed-in member, in full mode, and never against Data Saver.
  assert.match(start, /url == null \|\| !"full"\.equals\(mode\) \|\| !Shared\.signedIn\(ctx\) \|\| savingData\(ctx\)\) return;/);
  // The bridge is built after the fetch has begun, and a bubble does none of it.
  const main = java("MainActivity");
  assert.ok(main.indexOf("Start.ahead(this") > 0 && main.indexOf("Start.ahead(this") < main.indexOf("super.onCreate(savedInstanceState);"));
  assert.match(main, /if \(!bubble\(\)\) Start\.ahead\(/);
  // The switch: the server names the mode, the page hands it to the app, the app keeps it.
  assert.match(read("app/api/app/open/route.ts"), /process\.env\.ANDROID_START === "off" \? "off" : process\.env\.ANDROID_START === "lite" \? "lite" : "full"/);
  assert.match(read("app/components/shell/app-update.tsx"), /p\.shell\.tune\?\.\(\{ start: a\.start, warm: db, quic: db \}\)/);
  assert.match(java("PolitiqueShellPlugin"), /public void tune\(PluginCall call\)/);
  // The versions Capacitor and the app compile against are one and the same.
  assert.match(read("mobile/android/variables.gradle"), /androidxWebkitVersion = '1\.18\.\d+'/);
  assert.match(read("mobile/android/app/build.gradle"), /androidx\.webkit:webkit:\$androidxWebkitVersion/);
});

test("auto-start: every maker's screen the app may open is declared, and the page offers it", () => {
  const makers = read("mobile/android/app/src/main/java/com/politiqueci/app/Makers.java");
  const manifest = read("mobile/android/app/src/main/AndroidManifest.xml");
  const declared = new Set([...manifest.matchAll(/<package android:name="([^"]+)" \/>/g)].map((m) => m[1]));
  const used = new Set([...makers.matchAll(/\{ "([a-z.]+)", "[A-Za-z.]+" \}/g)].map((m) => m[1]));
  assert.ok(used.size >= 6);
  // Android 11+ hides other apps: one that is not declared would never be found.
  for (const pkg of used) assert.ok(declared.has(pkg), pkg);
  assert.ok(used.has("com.transsion.phonemaster"), "Tecno, Infinix and itel");
  const plugin = read("mobile/android/app/src/main/java/com/politiqueci/app/PolitiqueShellPlugin.java");
  assert.match(plugin, /"autostart"\.equals\(page\) && Makers\.autoStart\(ctx\) != null/);
  assert.match(plugin, /out\.put\("autostart", Makers\.autoStart\(ctx\) != null\)/);
  const settings = read("app/(app)/parametres/notification-settings.tsx");
  assert.match(settings, /info\.autostart && !autostartDone/);
  assert.match(settings, /page: "autostart"/);
});

test("photos are picked with Android's photo picker, other files with the usual chooser", async () => {
  const chrome = read("mobile/android/app/src/main/java/com/politiqueci/app/MediaChrome.java");
  // The camera, a document, an old phone, a second request while one is open: Capacitor's chooser.
  assert.match(chrome, /type == null \|\| waiting != null \|\| !PickVisualMedia\.isPhotoPickerAvailable\(bridge\.getContext\(\)\)\) \{\s*return super\.onShowFileChooser/);
  assert.match(chrome, /params\.isCaptureEnabled\(\) \? null : media\(/);
  // The web view is always answered, also when nothing was picked.
  assert.match(chrome, /if \(callback != null\) callback\.onReceiveValue\(picked\);/);
  assert.match(read("mobile/android/app/src/main/java/com/politiqueci/app/MainActivity.java"), /web\.setWebChromeClient\(new MediaChrome\(bridge\)\)/);
});

test("Android's look: no glass, and each piece keeps the hook its Material style hangs on", () => {
  const css = read("app/globals.css");
  // Set before first paint, so an Android phone never shows the iPhone's glass first.
  assert.match(read("lib/boot-prefs.ts"), /\/Android\/\.test\(n\.userAgent\)\)d\.classList\.add\('android'\)/);
  // Every glass surface loses its blur and its rim of light on Android.
  const tokens = css.match(/html\.android \{\s*--glass: var\(--m3-surface-container-high\);[^}]*\}/)?.[0] ?? "";
  for (const t of ["--glass-filter: none", "--glass-thick-filter: none", "--clear-filter: none", "--glass-hi-a: 0", "--bar-a: 1"]) assert.ok(tokens.includes(t), t);
  // Each colour role exists in the light theme, the dark theme and "follow the phone".
  for (const role of ["--m3-surface-container-high", "--m3-outline", "--m3-inverse-surface", "--m3-inverse-primary", "--m3-error"]) {
    assert.equal(css.split(`${role}:`).length - 1, 3, role);
  }
  // A class the stylesheet styles for Android must still be on the component it is for.
  const hooks: [string, string, string][] = [
    ["app/components/ui/toast.tsx", "toast-strip", "html.android .toast-strip {"],
    ["app/components/ui/toast.tsx", "toast-wrap", "html.android .toast-wrap {"],
    ["app/components/ui/sheet.tsx", "sheet-dialog", "html.android .sheet-glass.sheet-dialog {"],
    ["app/components/ui/sheet.tsx", "sheet-cancel", "html.android .sheet-glass .sheet-cancel {"],
    ["app/components/ui/sheet.tsx", "sheet-grip-row", "html.android .sheet-dialog > .sheet-grip-row {"],
    ["app/components/ui/sheet.tsx", "confirm-actions", "html.android .confirm-actions {"],
    ["app/(app)/parametres/ui.tsx", "switch-thumb", "html.android .switch .switch-thumb {"],
    ["app/components/shell/app-setup.tsx", "switch-thumb", "html.android .switch {"],
    ["app/(app)/controle/controls.tsx", "switch-thumb", 'html.android button.switch[aria-checked="true"] .switch-thumb {'],
    ["app/components/shell/offline-strip.tsx", "offline-strip", "html.android .offline-strip {"],
    ["app/(app)/messages/[id]/chat.tsx", "chat-field", "html.android .chat-field {"],
  ];
  for (const [file, cls, rule] of hooks) {
    assert.match(read(file), new RegExp(`className=[^>]*\\b${cls}\\b`), `${file}: ${cls}`);
    assert.ok(css.includes(rule), rule);
  }
  // The confirmation closes as a dialog (fade), not as a sheet sliding off the bottom.
  assert.match(read("app/components/ui/sheet.tsx"), /classList\.contains\("sheet-dialog"\) && document\.documentElement\.classList\.contains\("android"\)/);
});

test("the settings screen does not read the app flag while it is first drawn", () => {
  const settings = read("app/(app)/parametres/notification-settings.tsx");
  // isNativeApp() is false on the server and true in the apps: in the markup it made React draw
  // the whole screen twice. It may only be called from handlers, effects and useInApp().
  const inMarkup = settings.split("\n").filter((l) => /\{isNativeApp\(\) &&/.test(l));
  assert.deepEqual(inMarkup, []);
  assert.match(settings, /useSyncExternalStore\(noStore, isNativeApp, \(\) => false\)/);
});

test("mark as read on a notification is never lost, and never covers a message not seen", () => {
  const dir = "mobile/android/app/src/main/java/com/politiqueci/app";
  const receiver = read(`${dir}/NotifyActionReceiver.java`);
  // Written down like a reply, never one try and gone; one way to let the button go in time.
  assert.doesNotMatch(receiver, /postJson/);
  assert.match(receiver, /ReplyQueue\.addRead\(ctx, conversation, tag, seen\)/);
  assert.ok(receiver.indexOf("Notifier.newest(ctx, tag)") < receiver.indexOf(".cancel(tag, 0)"), "asked before the notification goes");
  assert.equal(receiver.match(/goAsync\(\)/g)?.length, 1);
  // The phone says how long ago, the site reads it.
  assert.match(read(`${dir}/ReplyRules.java`), /\\"ago\\":/);
  assert.match(read("app/api/app/read/route.ts"), /markReadFor\(db, uid, body\.cid, seen\.ago\)/);
  // The emulator presses the real button with the network cut.
  assert.match(read("mobile/android/smoke/emulator-smoke.sh"), /\$PKG\.QueueTest/);
});

test("every address the native code calls is a route of the site, with the method it uses", () => {
  const dir = "mobile/android/app/src/main/java/com/politiqueci/app";
  const java = ["CallActionReceiver", "Conversations", "Notifier", "NotifyActionReceiver", "ReplyQueue", "ShareActivity", "ShareQueue", "WidgetData"].map((f) => read(`${dir}/${f}.java`)).join("\n");
  const calls = [...java.matchAll(/Shared\.(get|postJson)\([^"]*"(\/api\/app\/[a-z-]+)"/g)].map(([, how, path]) => [path, how === "get" ? "GET" : "POST"]);
  // The share sheet sends with its own request (multipart), to one of two addresses.
  calls.push(["/api/app/send", "POST"], ["/api/app/share", "POST"]);
  assert.ok(calls.length >= 7, "the calls were found");
  for (const [path, method] of calls) {
    const route = read(`app${path}/route.ts`);
    assert.match(route, new RegExp(`export (async )?function ${method}\\b`), `${method} ${path}`);
    // Each one checks the device token the app sends.
    assert.match(route, /appTokenUser\(/, `${path} reads the device token`);
  }
});

test("Android's back gesture closes what covers the screen before it leaves the screen", () => {
  // The phone's composer and the menus of the side bar: a back layer (lib/back.ts) while open.
  const nav = read("app/components/shell/nav.tsx");
  const dialog = nav.slice(nav.indexOf("function useDialog"), nav.indexOf("export function NavLinks"));
  assert.match(dialog, /useBack\(open, \(\) => \{\s*close\(\);\s*return true;\s*\}\)/);
  assert.match(nav.slice(nav.indexOf("export function ComposeFab")), /useDialog\(open, \(\) => setOpen\(false\)\)/);
  // The photo cropper (profile photo, group photo) cancels instead of leaving the screen under it.
  assert.match(read("app/components/ui/image-cropper.tsx"), /useBack\(true, \(\) => \{\s*onCancel\(\);\s*return true;\s*\}\)/);
});

test("the emulator smoke test runs the test app the android job builds", () => {
  const wf = read(".github/workflows/mobile.yml");
  const job = wf.slice(wf.indexOf("  android-emulator:"), wf.indexOf("\n  ios:"));
  // It waits for the android job (and, since the build-only-what-changed rule, for the "changes" job).
  assert.match(job, /needs: (android|\[changes, android\])\n/);
  // It can always be run without the Mac: by hand with "android_only", or with the "android-check" label.
  assert.match(wf, /android_only:\n\s+description:[^\n]*\n\s+type: boolean/);
  const pick = wf.slice(wf.indexOf("      - id: pick"), wf.indexOf("\n  android:"));
  assert.match(pick, /\$ANDROID_ONLY" = "true" \] && \[ "\$UPLOAD" != "true" \]; then\n\s+echo "android=true"[^\n]*"ios=false"[^\n]*"emulators=true"/);
  assert.match(pick, /\*,android-check,\*\) android=true; emulators=true;;/);
  assert.match(job, /name: politique-android-test-apk/);
  assert.match(job, /bash mobile\/android\/smoke\/emulator-smoke\.sh \$\{\{ matrix\.apk == 'r8' && '[^']+' \|\| 'apk\/debug\/app-debug\.apk' \}\} smoke \$\{\{ matrix\.apk == 'r8' && '[^']+' \|\| 'apk\/androidTest\/debug\/app-debug-androidTest\.apk' \}\}/);
  const script = read("mobile/android/smoke/emulator-smoke.sh");
  // It never signs in, sends, posts or uploads: it only opens and looks.
  assert.doesNotMatch(script, /--es android\.intent\.extra\.TEXT[^\n]*\n[^\n]*input tap|curl -s[^\n]*-X POST|play\.google|upload/i);
});

test("the no-connection page comes back by itself, even when the phone believes it is online", () => {
  const page = read("mobile/www/offline.html");
  // Tapped, or the phone says it is online again...
  assert.match(page, /addEventListener\("online", retry\)/);
  // ...or the site answers a quiet probe, asked sooner at first then at most every 30 s.
  assert.match(page, /fetch\("https:\/\/www\.politique-ci\.com\/icons\/icon-192\.png\?probe=/);
  assert.match(page, /mode: "no-cors", cache: "no-store"/);
  assert.match(page, /wait = Math\.min\(wait \* 2, 30000\)/);
  assert.ok(read("public/icons/icon-192.png").length > 0);
});

test("a connection coming back brings the site back from the no-connection screen", () => {
  const manifest = read("mobile/android/app/src/main/AndroidManifest.xml");
  // Granted at install: the web view follows network changes, and the app hears the connection return.
  assert.match(manifest, /android\.permission\.ACCESS_NETWORK_STATE/);
  const reconnect = read("mobile/android/app/src/main/java/com/politiqueci/app/Reconnect.java");
  assert.match(reconnect, /registerDefaultNetworkCallback\(this\)/);
  assert.match(reconnect, /NET_CAPABILITY_VALIDATED/);
  // Only a change ("did not work, works now"), so a site that is down never reloads in a loop.
  assert.match(reconnect, /if \(now && !before\)/);
  const main = read("mobile/android/app/src/main/java/com/politiqueci/app/MainActivity.java");
  // Listening only while on screen, and only the offline page is replaced, at most every 5 s.
  assert.match(main, /onStart\(\) \{[^}]*reconnect\.start\(\)/);
  assert.match(main, /onStop\(\) \{[^}]*reconnect\.stop\(\)/);
  assert.match(main, /!url\.startsWith\(offline\)\) return;/);
  assert.match(main, /now - lastNetworkBack < 5000/);
  // The page it goes back to follows offline.html's rule: a path on the site, never another host.
  assert.match(main, /to\.charAt\(0\) != '\/'/);
  const page = read("mobile/www/offline.html");
  // After a few failed quiet probes the page itself is tried, at most every 30 s.
  assert.match(page, /failed >= 3 && navigator\.onLine !== false && tryPage\(\)/);
  assert.match(page, /Date\.now\(\) - last < 30000/);
  // The emulator test cuts the connection and expects the site back by itself.
  assert.match(read("mobile/android/smoke/emulator-smoke.sh"), /== Connection lost, then back/);
});

test("the share sheet only takes photos the sharing app hands over, never one of this app's own files", () => {
  const share = read("mobile/android/app/src/main/java/com/politiqueci/app/ShareActivity.java");
  // Every shared address goes through the check before it is opened.
  assert.match(share, /!"content"\.equals\(u\.getScheme\(\)\) \|\| ours\(u\)\) continue;/);
  assert.match(share, /resolveContentProvider\(authority, 0\)/);
  assert.match(share, /getPackageName\(\)\.equals\(p\.packageName\)/);
  // The app does serve its own files to others (camera photos, the web view's cache): the reason the check exists.
  assert.match(read("mobile/android/app/src/main/AndroidManifest.xml"), /androidx\.core\.content\.FileProvider/);
});

test("the CI emulator is not counted as an Android install, real phones are", async () => {
  const { isTestDevice } = await import("../lib/test-device.ts");
  const wv = (model: string) => `Mozilla/5.0 (Linux; Android 15; ${model} Build/AE3A.240806.043; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 PolitiqueApp/1.0 PolitiqueAndroid/2`;
  for (const m of ["sdk_gphone64_x86_64", "Android SDK built for x86", "sdk_gphone_x86_64", "generic_x86_64"]) assert.ok(isTestDevice(wv(m)), m);
  for (const m of ["TECNO KI5q", "Infinix X6525", "itel A665L", "SM-A155F", "Pixel 7", "Redmi Note 13"]) assert.ok(!isTestDevice(wv(m)), m);
  assert.ok(!isTestDevice(null));
  assert.match(read("app/api/app/open/route.ts"), /install && !isTestDevice\(req\.headers\.get\("user-agent"\)\)/);
});

test("the row under a post keeps Share on screen on 360 px phones and with bigger text", () => {
  const card = read("app/components/post/post-card.tsx");
  const css = read("app/globals.css");
  // The row measures itself, and the passive view count gives way first.
  assert.match(card, /className=\{`post-actions /);
  assert.match(card, /className="post-views pointer-events-none/);
  assert.match(css, /\.post-actions \{ container-type: inline-size; \}/);
  const narrow = css.slice(css.indexOf("@container (max-width: calc(200px + 9em))"));
  assert.ok(narrow.length > 0 && /^[^@]*\.post-actions > \.post-views \{ display: none; \}/.test(narrow.slice(1)));
  // The round icons do not grow with the text (px, not rem).
  const row = card.slice(card.indexOf("Each control is 44 px tall"), card.indexOf("{replying && viewerId"));
  assert.ok(!/h-8 w-8/.test(row));
  assert.equal(row.split("h-[32px] w-[32px] flex-none").length - 1, 6);
});

test("the shell runs a Capacitor whose file route cannot hand the page the phone's files", () => {
  // Capacitor 8.6.3 (2026-11-25) confines /_capacitor_file_ to the app's own origin and to shared
  // storage; before it, a script on the page could read the app's private data, its device token included.
  // 8.7.1 (2026-12-11): camera and microphone only for the app's own origins (a third-party iframe is
  // denied), plugin calls from the main frame only on the iPhone, the cookie bridge silent when off.
  const pkg = JSON.parse(read("mobile/package.json")) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
  const lock = JSON.parse(read("mobile/package-lock.json")) as { packages: Record<string, { version: string }> };
  const atLeast = (v: string, min: number[]) => {
    const n = v.replace(/^[^\d]*/, "").split(".").map(Number);
    for (let i = 0; i < min.length; i++) if (n[i] !== min[i]) return n[i] > min[i];
    return true;
  };
  for (const name of ["@capacitor/android", "@capacitor/ios", "@capacitor/core", "@capacitor/cli"]) {
    const wanted = pkg.dependencies[name] ?? pkg.devDependencies[name];
    assert.ok(wanted && atLeast(wanted, [8, 7, 1]), `${name} ${wanted} in mobile/package.json`);
    assert.ok(atLeast(lock.packages[`node_modules/${name}`].version, [8, 7, 1]), `${name} in mobile/package-lock.json`);
  }
  const spm = read("mobile/ios/App/CapApp-SPM/Package.swift").match(/capacitor-swift-pm\.git", exact: "([\d.]+)"/);
  assert.ok(spm && atLeast(spm[1], [8, 7, 1]), "capacitor-swift-pm in Package.swift");
  // The emulator smoke test tries the route from inside the running page.
  assert.match(read("mobile/android/smoke/page-checks.mjs"), /_capacitor_file_\/data\/data\/com\.politiqueci\.app\/shared_prefs/);
  assert.match(read("mobile/android/smoke/emulator-smoke.sh"), /page-checks\.mjs/);
});

test("a share from another app with odd extras cannot close the app", () => {
  // Any app can start the share sheet and put anything under EXTRA_STREAM (text instead of photo
  // addresses); casting that to Uri closed POLITIQUE on the spot. Only Uris are kept, reading is guarded.
  const share = read("mobile/android/app/src/main/java/com/politiqueci/app/ShareActivity.java");
  const streams = share.slice(share.indexOf("static List<Uri> streams(Intent intent)"));
  assert.ok(streams.length > 0, "ShareActivity.streams");
  assert.match(streams.slice(0, 900), /instanceof Uri\) out\.add/);
  assert.match(streams.slice(0, 900), /catch \(RuntimeException e\)/);
  assert.equal((share.match(/getParcelable(ArrayList)?Extra\(/g) ?? []).length, 2, "EXTRA_STREAM is read only in streams()");
  assert.ok(!/ArrayList<Uri> many = intent/.test(share));
  // The emulator test sends such a share to a signed-in sheet and fails on a crash.
  assert.match(read("mobile/android/smoke/emulator-smoke.sh"), /--esal android\.intent\.extra\.STREAM/);
});

test("the site calls no Keyboard method that Android's plugin answers with \"not implemented\"", () => {
  // @capacitor/keyboard on Android rejects these with UNIMPLEMENTED: iPhone only, so behind `ios`.
  // Read from the installed plugin when mobile/ has its packages (npm ci in mobile/), else its 8.x list.
  let plugin = "";
  try { plugin = read("mobile/node_modules/@capacitor/keyboard/android/src/main/java/com/capacitorjs/plugins/keyboard/KeyboardPlugin.java"); } catch { plugin = ""; }
  const found = [...plugin.matchAll(/public void (\w+)\(PluginCall call\) \{\s*call\.unimplemented\(\)/g)].map((m) => m[1]);
  const iosOnly = plugin ? found : ["setAccessoryBarVisible", "setStyle", "setResizeMode", "getResizeMode", "setScroll"];
  assert.ok(iosOnly.includes("setAccessoryBarVisible"), `Android Keyboard plugin changed: ${iosOnly.join(", ")}`);
  for (const file of ["app/components/shell/in-app.tsx", "app/components/shell/keyboard-aware.tsx", "app/(app)/messages/[id]/chat-viewport.tsx"]) {
    const src = read(file);
    for (const name of iosOnly) {
      for (const m of src.matchAll(new RegExp(`\\.${name}\\(`, "g"))) {
        const before = src.slice(Math.max(0, m.index - 400), m.index);
        // Only calls on the Keyboard plugin (StatusBar has a setStyle of its own).
        if (!/"Keyboard"\)\s*$/.test(before) && !/\bkeyboard\??\s*$/i.test(before)) continue;
        assert.match(before, /if \(ios\)|platform === "ios"|getPlatform\?\.\(\) === "ios"|isIos|iPhone/, `${file}: ${name}() runs on Android too`);
      }
    }
  }
});

test("the emulator closes a sheet with Android's back and checks the page did not load again", () => {
  const script = read("mobile/android/smoke/emulator-smoke.sh");
  assert.match(script, /sheet-back\.mjs" "\$OUT\/page-sheet\.json" open/);
  assert.match(script, /back from a sheet loaded the whole page again/);
  const probe = read("mobile/android/smoke/sheet-back.mjs");
  assert.match(probe, /performance\.timeOrigin/);
  // The probe opens the sheet the signed-out app really has: the rules on /inscription's 2nd step.
  assert.match(read("app/(auth)/legal-link.tsx"), /html\.in-app_&\]:inline/);
  assert.match(probe, /communaut/);
  // Phones that never update their web view run Chrome 83: no optional chaining in the page's code.
  const inPage = probe.slice(probe.indexOf("const STATE"), probe.indexOf("const out"));
  assert.doesNotMatch(inPage, /\?\./);
});

test("the emulator checks the page follows the phone's dark mode, at launch and with the app open", () => {
  const script = read("mobile/android/smoke/emulator-smoke.sh");
  assert.match(script, /dark-mode\.mjs/);
  assert.match(script, /the page is not dark when the app starts in dark mode/);
  assert.match(script, /the page stayed dark when dark mode was turned off with the app open/);
  assert.match(script, /the page loaded again when dark mode changed/);
  // The "no connection" screen at night (offline.html or the service worker's) must be dark too.
  assert.match(script, /the no connection screen is not dark in dark mode/);
  assert.match(script, /dark-mode\.mjs" "\$OUT\/page-look\.json" 'offline/);
  // The activity handles a dark mode change itself: no restart, so the web view must pass it on.
  assert.match(read("mobile/android/app/src/main/AndroidManifest.xml"), /configChanges="[^"]*uiMode/);
  const probe = read("mobile/android/smoke/dark-mode.mjs");
  assert.match(probe, /prefers-color-scheme: dark/);
  // Chrome 83 web views: no optional chaining in the code sent to the page.
  const inPage = probe.slice(probe.indexOf("const expression"), probe.indexOf("const answer"));
  assert.doesNotMatch(inPage, /\?\./);
});

test("old web views are told the phone's dark mode (they ignore the app theme)", () => {
  const main = read("mobile/android/app/src/main/java/com/politiqueci/app/MainActivity.java");
  // At launch and on every dark mode change (the activity handles uiMode itself).
  assert.equal(main.match(/darkForOldWebView\(/g)?.length, 3);
  // Only where the new model is missing, and only the site's own dark look, never auto-darkening.
  assert.match(main, /isFeatureSupported\(WebViewFeature\.ALGORITHMIC_DARKENING\)\) return;/);
  assert.match(main, /DARK_STRATEGY_WEB_THEME_DARKENING_ONLY/);
  assert.doesNotMatch(main, /USER_AGENT_DARKENING/);
});

test("the emulator names what React redrew on load (old web views hit #418)", () => {
  const s = read("mobile/android/smoke/page-checks.mjs");
  // The watcher goes in before the site's code, so it sees the server's nodes React throws away.
  assert.match(s, /Page\.addScriptToEvaluateOnNewDocument', params: \{ source: HYDRATION_WATCH \}/);
  assert.match(s, /run\(HYDRATION_REPORT\)/);
  // ES5 only: the small emulator runs Chrome 83.
  const watch = s.slice(s.indexOf("const HYDRATION_WATCH"), s.indexOf("if (process.argv[3] === 'reload')"));
  assert.doesNotMatch(watch, /=>|\?\.|\?\?|\blet\b|\bconst\b(?! (HYDRATION|PARSED_DIFF))/);
  // The page as parsing left it (copied at readystatechange "interactive"), compared with the
  // server's HTML fetched again and with the page now.
  assert.match(watch, /document\.readyState !== "interactive"/);
  assert.match(watch, /document\.documentElement\.cloneNode\(true\)/);
  assert.match(s, /run\(PARSED_DIFF\)/);
});

test("the R8 build: release shrunk as on Google Play, tested on the emulator, never inspectable in a store build", () => {
  const gradle = read("mobile/android/app/build.gradle");
  const r8 = gradle.slice(gradle.indexOf("r8check {"), gradle.indexOf("}", gradle.indexOf("r8check {")));
  assert.match(r8, /initWith release/);
  // On in the store release itself (Google Play asks for it from 2027-02-15); r8check inherits it.
  const release = gradle.slice(gradle.indexOf("release {", gradle.indexOf("buildTypes {")), gradle.indexOf("r8check {"));
  assert.match(release, /minifyEnabled true/);
  assert.match(release, /shrinkResources true/);
  assert.doesNotMatch(gradle, /minifyEnabled false/);
  assert.match(r8, /signingConfig signingConfigs\.debug/);
  // The optimizing rules (proguard-android.txt turns optimization off and goes away in AGP 9).
  assert.match(gradle, /getDefaultProguardFile\('proguard-android-optimize\.txt'\), 'proguard-rules\.pro'/);
  assert.doesNotMatch(gradle, /'proguard-android\.txt'/);
  // WebRTC's native code reaches Java by name: the package must survive R8.
  assert.match(read("mobile/android/app/proguard-rules.pro"), /^-keep class org\.webrtc\.\*\* \{ \*; \}$/m);
  // Remote inspection of the page: off in store builds, on in the R8 test build only.
  assert.match(read("mobile/android/app/src/main/res/values/inspect.xml"), /<bool name="web_inspect">false<\/bool>/);
  assert.match(read("mobile/android/app/src/r8check/res/values/inspect.xml"), /<bool name="web_inspect">true<\/bool>/);
  assert.match(read("mobile/android/app/src/main/java/com/politiqueci/app/MainActivity.java"),
    /super\.onCreate\(savedInstanceState\);[\s\S]{0,400}getBoolean\(R\.bool\.web_inspect\)\) WebView\.setWebContentsDebuggingEnabled\(true\)/);
  // CI builds it on every Android change and runs the Pixel smoke test on it.
  const wf = read(".github/workflows/mobile.yml");
  assert.match(wf, /\.\/gradlew :app:assembleR8check/);
  // Each store has its own version line: no Android step may take the iPhone's.
  assert.doesNotMatch(wf, /APP_VERSION_NAME: \$\{\{ env\.APP_VERSION \}\}/);
  assert.match(wf, /ANDROID_APP_VERSION: "\d+\.\d+(\.\d+)?"/);
  assert.match(wf, /missing_rules\.txt/);
  assert.match(wf, /name: politique-android-r8-apk/);
  assert.match(wf, /phone: pixel-r8[\s\S]{0,300}apk: r8/);
  assert.match(wf, /apk-r8\/apk\/r8check\/app-r8check\.apk/);
});

test("every app class an emulator test uses is kept in the R8 test build", () => {
  // Without its line, R8 inlines or drops the method and the test fails there only, 20 minutes later.
  const rules = [...read("mobile/android/app/r8check-rules.pro").matchAll(/^-keep\S* class com\.politiqueci\.app\.([\w*]+) \{ \*; \}/gm)]
    .map((m) => new RegExp(`^${m[1].replace(/\*/g, "\\w*")}$`));
  const src = (kind: string) => new URL(`../mobile/android/app/src/${kind}/java/com/politiqueci/app/`, import.meta.url);
  const ours = readdirSync(src("main")).filter((f) => f.endsWith(".java")).map((f) => f.slice(0, -5));
  assert.ok(rules.length > 5 && ours.length > 20);
  for (const f of readdirSync(src("androidTest"))) {
    const code = readFileSync(new URL(f, src("androidTest")), "utf8").replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    for (const c of ours) if (new RegExp(`\\b${c}\\b`).test(code)) assert.ok(rules.some((r) => r.test(c)), `${f} uses ${c}: add it to r8check-rules.pro`);
  }
});
