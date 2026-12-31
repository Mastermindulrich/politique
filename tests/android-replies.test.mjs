// Replies typed in an Android notification survive a weak network, and what the health check of
// 2026-12-25 repaired around them. Run: node --test tests/android-replies.test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
const java = (n) => read(`mobile/android/app/src/main/java/com/politiqueci/app/${n}.java`);
const queue = java("ReplyQueue");

test("a reply is written down, encrypted, before the first try", () => {
  const add = queue.slice(queue.indexOf("static boolean add("), queue.indexOf("private static List<Reply> waiting"));
  assert.match(add, /Shared\.seal\([^)]*\)\)?\)\.commit\(\)/);
  assert.ok(add.indexOf(".commit()") < add.indexOf("schedule(ctx)"));
  const receiver = java("NotifyActionReceiver");
  assert.match(receiver, /if \(ReplyQueue\.add\(ctx, conversation, tag, text\)\) ReplyQueue\.flush\(ctx\);/);
  assert.doesNotMatch(receiver, /\/api\/app\/reply"/);
});

test("the notification's button is let go before Android's ten seconds", () => {
  assert.match(java("NotifyActionReceiver"), /postDelayed\(letGo, 9000\)/);
});

test("the job waits for a network, backs off, and is declared", () => {
  assert.match(queue, /setRequiredNetworkType\(JobInfo\.NETWORK_TYPE_ANY\)/);
  assert.match(queue, /setBackoffCriteria\(30_000, JobInfo\.BACKOFF_POLICY_EXPONENTIAL\)/);
  assert.match(queue, /jobFinished\(params, !done\)/);
  assert.match(
    read("mobile/android/app/src/main/AndroidManifest.xml"),
    /android:name="\.ReplyQueue" android:exported="false" android:permission="android\.permission\.BIND_JOB_SERVICE"/,
  );
  // No other job of the app has its number: Android would replace one with the other.
  const id = queue.match(/int JOB = (\d+)/)[1];
  assert.ok(!java("WidgetJob").includes(id));
});

test("a waiting reply belongs to the account that typed it, and goes with the sign-out", () => {
  assert.match(queue, /if \(!r\.account\.equals\(ReplyRules\.account\(Shared\.token\(ctx\)\)\)\)/);
  const shell = java("PolitiqueShellPlugin");
  assert.match(shell, /Notifier\.clearAll\(ctx\);\s*ReplyQueue\.clear\(ctx\);/);
  assert.match(shell, /ReplyQueue\.resume\(ctx\);/);
  assert.match(java("Notifier"), /ReplyQueue\.resume\(ctx\);/);
});

test("the same key travels at every try, and the site keeps one message", () => {
  assert.match(queue, /\\"key\\":\\"" \+ r\.key/);
  const reply = read("app/api/app/reply/route.ts");
  assert.match(reply, /mine && error\?\.code === TAKEN\) return NextResponse\.json\(\{ ok: true, id: mine/);
  const share = java("ShareActivity");
  assert.match(share, /private final String sendKey = UUID\.randomUUID\(\)\.toString\(\);/);
  assert.match(share, /s\.key = sendKey;/);
  assert.match(java("ShareQueue"), /field\(out, boundary, "key", s\.key\)/);
  assert.match(read("app/api/app/send/route.ts"), /messageIdFor\(uid, cid, form\.get\("key"\)\)/);
});

test("waiting and refused replies are said in both languages", () => {
  for (const dir of ["values", "values-en"]) {
    const xml = read(`mobile/android/app/src/main/res/${dir}/strings.xml`);
    for (const k of ["reply_waiting", "reply_failed"]) assert.match(xml, new RegExp(`name="${k}">[^<]+<`));
  }
});

test("a conversation's bubble leaves the app's call and its prepared files alone", () => {
  const rtc = java("PolitiqueRTCPlugin");
  assert.match(rtc, /public void load\(\) \{\s*if \(inBubble\(\)\) return;/);
  assert.match(rtc, /if \(engine\.events == callEvents\) engine\.events = null;/);
  assert.match(java("PolitiqueMediaPlugin"), /if \(emptied\) return;\s*emptied = true;/);
});

test("a photo that could not be written whole leaves nothing in the gallery", () => {
  assert.match(java("PolitiqueMediaPlugin"), /if \(!written && item != null\) \{\s*try \{\s*getContext\(\)\.getContentResolver\(\)\.delete\(item, null, null\)/);
});

test("the tab bar leaves while a conversation loads, and back returns to the same place", () => {
  assert.match(read("app/(app)/messages/[id]/loading.tsx"), /data-covers-bar/);
  const nav = read("app/components/shell/nav.tsx");
  assert.match(nav, /tab \|\| \(back \? \(lastPlace\.get\(pathname\) \?\? 0\) : 0\)/);
});
