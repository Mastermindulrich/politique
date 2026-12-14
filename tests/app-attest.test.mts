// App Attest checks (lib/app-attest.ts) on an attestation made here exactly as Apple makes one,
// with a test root instead of Apple's (openssl builds the three certificates).
// Run: node --experimental-strip-types tests/app-attest.test.mts
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { verifyAttestation, decodeCbor, APP_ID } = await import("../lib/app-attest.ts");

let passed = 0;
const ok = (c: unknown, m: string) => { if (!c) throw new Error("ASSERT " + m); passed++; };
const sha = (...b: Buffer[]) => { const h = createHash("sha256"); b.forEach((x) => h.update(x)); return h.digest(); };

// A tiny CBOR writer for the test object.
const head = (major: number, n: number) => n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
const enc = (v: unknown): Buffer => {
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (Array.isArray(v)) return Buffer.concat([head(4, v.length), ...v.map(enc)]);
  const e = Object.entries(v as Record<string, unknown>);
  return Buffer.concat([head(5, e.length), ...e.flatMap(([k, x]) => [enc(k), enc(x)])]);
};

const dir = mkdtempSync(join(tmpdir(), "attest-"));
const sh = (...a: string[]) => execFileSync("openssl", a, { cwd: dir, stdio: "pipe" });
try {
  sh("ecparam", "-name", "secp384r1", "-genkey", "-noout", "-out", "root.key");
  sh("req", "-x509", "-new", "-key", "root.key", "-subj", "/CN=Test Root", "-days", "3650", "-out", "root.crt", "-addext", "basicConstraints=critical,CA:TRUE", "-addext", "keyUsage=critical,keyCertSign");
  sh("ecparam", "-name", "secp384r1", "-genkey", "-noout", "-out", "int.key");
  sh("req", "-new", "-key", "int.key", "-subj", "/CN=Test Int", "-out", "int.csr");
  writeFileSync(join(dir, "int.ext"), "basicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n");
  sh("x509", "-req", "-in", "int.csr", "-CA", "root.crt", "-CAkey", "root.key", "-CAcreateserial", "-days", "3650", "-out", "int.crt", "-extfile", "int.ext");
  sh("ecparam", "-name", "prime256v1", "-genkey", "-noout", "-out", "leaf.key");
  const spki = createPublicKey(readFileSync(join(dir, "leaf.key"))).export({ format: "der", type: "spki" }) as Buffer;
  const keyId = sha(spki.subarray(spki.length - 65));
  const authData = (aaguid: Buffer, counter = 0, appId = APP_ID) => {
    const c = Buffer.alloc(4); c.writeUInt32BE(counter);
    const l = Buffer.alloc(2); l.writeUInt16BE(32);
    return Buffer.concat([sha(Buffer.from(appId)), Buffer.from([0x40]), c, aaguid, l, keyId, Buffer.from([0xa0])]);
  };
  const prod = Buffer.concat([Buffer.from("appattest"), Buffer.alloc(7)]);
  const challenge = "abc.1799999999.sig";
  const make = (ad: Buffer, ch = challenge) => {
    const nonce = sha(ad, sha(Buffer.from(ch)));
    writeFileSync(join(dir, "leaf.ext"), `1.2.840.113635.100.8.2=DER:3024a1220420${nonce.toString("hex")}\n`);
    sh("req", "-new", "-key", "leaf.key", "-subj", "/CN=leaf", "-out", "leaf.csr");
    sh("x509", "-req", "-in", "leaf.csr", "-CA", "int.crt", "-CAkey", "int.key", "-CAcreateserial", "-days", "30", "-out", "leaf.crt", "-extfile", "leaf.ext");
    const der = (f: string) => sh("x509", "-in", f, "-outform", "DER");
    return enc({ fmt: "apple-appattest", attStmt: { x5c: [der("leaf.crt"), der("int.crt")], receipt: Buffer.from("r") }, authData: ad }).toString("base64");
  };
  const root = readFileSync(join(dir, "root.crt"), "utf8");
  const kid = keyId.toString("base64");

  const good = make(authData(prod));
  const r = verifyAttestation(good, challenge, kid, { root });
  ok(r.ok && r.env === "production" && r.keyId === kid && /BEGIN PUBLIC KEY/.test(r.publicKey), `a genuine attestation passes (${JSON.stringify(r).slice(0, 80)})`);
  ok(decodeCbor(Buffer.from(good, "base64")) instanceof Map, "CBOR map");
  ok(!verifyAttestation(good, "other.1799999999.sig", kid, { root }).ok, "another challenge fails");
  ok(verifyAttestation(good, challenge, kid).ok === false, "a chain not from Apple's root fails");
  ok(!verifyAttestation(good, challenge, Buffer.alloc(32, 1).toString("base64"), { root }).ok, "another key id fails");
  ok(!verifyAttestation(make(authData(prod, 0, "8MAGM65JVY.com.other.app")), challenge, kid, { root }).ok, "another app fails");
  ok(!verifyAttestation(make(authData(prod, 3)), challenge, kid, { root }).ok, "a used key (counter > 0) fails");
  const devAtt = make(authData(Buffer.from("appattestdevelop")));
  ok(!verifyAttestation(devAtt, challenge, kid, { root }).ok, "a development key fails by default");
  ok(verifyAttestation(devAtt, challenge, kid, { root, allowDevelopment: true }).ok, "a development key passes when allowed");
  ok(!verifyAttestation("bm90IGNib3I=", challenge, kid, { root }).ok, "garbage fails without throwing");
  console.log(`app-attest: ${passed} checks passed`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
