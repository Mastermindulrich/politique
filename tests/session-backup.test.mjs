import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");

test("the apps keep the sign-in in the Keychain / Keystore and restore it once per launch", () => {
  const s = read("lib/session-backup.ts");
  assert.match(s, /refreshSession\(\{ refresh_token: saved \}\)/);
  assert.match(s, /sessionStorage\.setItem\(TRIED, "1"\)/); // never loops
  assert.match(s, /event === "SIGNED_OUT"\) void v\.clear/);
  // a next= that leaves the site is never followed
  assert.match(s, /next\.startsWith\("\/"\) && !next\.startsWith\("\/\/"\)/);
});

test("signing out erases the saved sign-in before the session ends", () => {
  assert.match(read("lib/sign-out.ts"), /forgetSavedSession\(\);\n\s+try \{/);
  assert.match(read("app/components/shell/in-app.tsx"), /forgetSavedSession\(\)/);
});

test("the native vaults are device-only and accept one key", () => {
  const ios = read("mobile/ios/App/App/PolitiqueVaultPlugin.swift");
  assert.match(ios, /kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly/);
  assert.match(ios, /allowed: Set<String> = \["session"\]/);
  assert.match(read("mobile/ios/App/App.xcodeproj/project.pbxproj"), /PolitiqueVaultPlugin\.swift in Sources/);
  const android = read("mobile/android/app/src/main/java/com/politiqueci/app/PolitiqueVaultPlugin.java");
  assert.match(android, /AndroidKeyStore/);
  assert.match(android, /AES\/GCM\/NoPadding/);
  assert.match(read("mobile/android/app/src/main/java/com/politiqueci/app/MainActivity.java"), /registerPlugin\(PolitiqueVaultPlugin\.class\)/);
});
