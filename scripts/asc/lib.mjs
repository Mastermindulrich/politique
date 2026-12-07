// Small App Store Connect API client used by scripts/asc/run.mjs (run from .github/workflows/app-store.yml).
import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";

const { KEY_PATH, KEY_ID, ISSUER_ID } = process.env;
let cached = { token: "", exp: 0 };

function jwt() {
  const now = Math.floor(Date.now() / 1000);
  if (cached.token && cached.exp - now > 60) return cached.token;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = b64({ alg: "ES256", kid: KEY_ID, typ: "JWT" });
  const body = b64({ iss: ISSUER_ID, iat: now, exp: now + 1100, aud: "appstoreconnect-v1" });
  const sig = createSign("SHA256").update(`${head}.${body}`).sign({ key: readFileSync(KEY_PATH), dsaEncoding: "ieee-p1363" }).toString("base64url");
  cached = { token: `${head}.${body}.${sig}`, exp: now + 1100 };
  return cached.token;
}

export async function api(path, { method = "GET", body, ok = [200, 201, 204] } = {}) {
  const url = path.startsWith("http") ? path : `https://api.appstoreconnect.apple.com${path}`;
  const r = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${jwt()}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = { raw: text.slice(0, 500) }; }
  if (!ok.includes(r.status)) {
    const err = new Error(`${method} ${path} -> ${r.status}: ${JSON.stringify(json?.errors ?? json).slice(0, 2000)}`);
    err.status = r.status; err.json = json;
    throw err;
  }
  return json;
}

export async function all(path) {
  let out = []; let next = path;
  while (next) {
    const j = await api(next);
    out = out.concat(j.data ?? []);
    next = j.links?.next ?? null;
  }
  return out;
}

export function log(title, obj) {
  console.log(`\n=== ${title}`);
  console.log(typeof obj === "string" ? obj : JSON.stringify(obj, null, 1));
}
