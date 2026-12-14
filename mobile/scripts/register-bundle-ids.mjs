// Makes sure the App Store Connect identifiers of the app's extensions exist (widgets, share sheet,
// notification service, App Clip), so the export step can sign them. Run by .github/workflows/mobile.yml
// with the same API key as the upload. Idempotent: existing identifiers are left as they are.
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const { KEY_PATH, KEY_ID, ISSUER_ID } = process.env;
const IDS = [
  ["com.politiqueci.app.NotificationService", "POLITIQUE Notification Service"],
  ["com.politiqueci.app.Widgets", "POLITIQUE Widgets"],
  ["com.politiqueci.app.Share", "POLITIQUE Share"],
  ["com.politiqueci.app.Clip", "POLITIQUE App Clip"],
];

function jwt() {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "ES256", kid: KEY_ID, typ: "JWT" });
  const body = b64({ iss: ISSUER_ID, iat: now, exp: now + 600, aud: "appstoreconnect-v1" });
  const sig = createSign("SHA256").update(`${head}.${body}`).sign({ key: readFileSync(KEY_PATH), dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${head}.${body}.${sig}`;
}

const token = jwt();
async function api(path, init = {}) {
  const r = await fetch(`https://api.appstoreconnect.apple.com${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers || {}) } });
  const text = await r.text();
  return { status: r.status, json: text ? JSON.parse(text) : null };
}

for (const [identifier, name] of IDS) {
  const found = await api(`/v1/bundleIds?filter[identifier]=${encodeURIComponent(identifier)}&limit=5`);
  if (found.status !== 200) throw new Error(`bundleIds lookup failed (${found.status}): ${JSON.stringify(found.json)}`);
  if ((found.json?.data ?? []).some((d) => d.attributes?.identifier === identifier)) {
    console.log(`exists ${identifier}`);
    continue;
  }
  const made = await api("/v1/bundleIds", { method: "POST", body: JSON.stringify({ data: { type: "bundleIds", attributes: { identifier, name, platform: "IOS" } } }) });
  if (made.status !== 201) throw new Error(`could not register ${identifier} (${made.status}): ${JSON.stringify(made.json)}`);
  console.log(`registered ${identifier}`);
}
