import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { INDEXNOW_KEY, indexNowBody } from "../lib/indexnow.ts";

test("the key file is served from public/ with the key as its only content", () => {
  assert.match(INDEXNOW_KEY, /^[a-f0-9]{32}$/);
  assert.equal(readFileSync(new URL(`../public/${INDEXNOW_KEY}.txt`, import.meta.url), "utf8"), INDEXNOW_KEY);
});

test("only URLs on our own host are sent, once each", () => {
  const b = indexNowBody("https://www.politique-ci.com", [
    "https://www.politique-ci.com/",
    "https://www.politique-ci.com/elus",
    "https://www.politique-ci.com/elus",
    "https://example.com/x",
    "not a url",
  ]);
  assert.equal(b.host, "www.politique-ci.com");
  assert.equal(b.keyLocation, `https://www.politique-ci.com/${INDEXNOW_KEY}.txt`);
  assert.deepEqual(b.urlList, ["https://www.politique-ci.com/", "https://www.politique-ci.com/elus"]);
});
