// A conversation stays quick to type in, whatever its length (2026-12-27): every key drew the 100
// messages again and built hundreds of date formatters. And the lists that are the same for every
// visitor are asked once a minute, not once per page.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { dateText } from "../lib/dates.ts";
import { formatDate, timeAgo } from "../lib/i18n.ts";

const read = (f: string) => readFileSync(f, "utf8");

test("dateText writes what toLocaleString wrote", () => {
  const at = "2026-12-27T21:05:00Z";
  const shapes: Intl.DateTimeFormatOptions[] = [
    { day: "numeric", month: "long", timeZone: "UTC" },
    { hour: "2-digit", minute: "2-digit", timeZone: "UTC" },
    { hour: "2-digit", minute: "2-digit", timeZone: "America/Toronto" },
    { dateStyle: "long", timeStyle: "short", timeZone: "UTC" },
    { day: "numeric", month: "short", year: undefined, timeZone: "UTC" },
  ];
  for (const o of shapes) for (const [lang, locale] of [["fr", "fr-FR"], ["en", "en-GB"]] as const) {
    assert.equal(dateText(at, lang, o), new Date(at).toLocaleString(locale, o), JSON.stringify(o));
    assert.equal(dateText(at, lang, o), new Date(at).toLocaleString(locale, o), "kept formatter");
  }
  assert.equal(dateText("not a date", "fr", shapes[0]), "Invalid Date");
  assert.match(formatDate("2026-12-01T12:00:00Z", "fr"), /^1er décembre 2026$/);
  assert.equal(timeAgo("2026-12-10T12:00:00Z", "en", Date.parse(at)), "10 Dec");
});

test("typing does not draw the messages again", () => {
  const chat = read("app/(app)/messages/[id]/chat.tsx");
  assert.match(chat, /const MessageList = memo\(/);
  assert.doesNotMatch(chat, /toLocale(Date|Time)?String\(/);
  const use = chat.slice(chat.indexOf("<MessageList\n"));
  const props = use.slice(0, use.indexOf("/>"));
  // A function or object written in place is new each time, and would undo the memory.
  assert.doesNotMatch(props, /=>|\{\{|\{\[/);
  for (const kept of ["byId = useMemo(", "handles = useMemo(", "tickOf = useCallback(", "onMediaLoaded = useCallback(", "retryUnsent = useCallback(", "forgetUnsent = useCallback("]) assert.ok(chat.includes(`const ${kept}`), kept);
});

test("visitors share one list of suggestions, members keep their own", () => {
  const shell = read("app/components/shell/shell.tsx");
  assert.match(shell, /if \(!viewer\) return visitorSuggestions\(\);/);
  const lists = read("lib/data/shared-lists.ts");
  assert.doesNotMatch(lists, /createClient\(|getViewer|cookies/);
  assert.equal(lists.match(/if \(error\) throw/g)?.length, 2);
});
