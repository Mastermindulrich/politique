import { X509Certificate, createHash } from "node:crypto";

/**
 * Apple App Attest: proof that a request comes from the genuine POLITIQUE app, unmodified, on a
 * real iPhone (not a script, an emulator or a re-signed copy). The app makes a key in the phone's
 * Secure Enclave and Apple certifies it (mobile/ios/App/App/PolitiqueApplePlugin.swift); this file
 * checks Apple's certificate the way Apple describes it:
 * https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server
 *
 * Pure (no database): app/api/app/attest/route.ts stores the result on the member's account.
 */

// https://www.apple.com/certificateauthority/Apple_App_Attestation_Root_CA.pem
// SHA-256 fingerprint 1C:B9:82:3B:A2:8B:A6:AD:2D:33:A0:06:94:1D:E2:AE:4F:51:3E:F1:D4:E8:31:B9:F7:E0:FA:7B:62:42:C9:32
export const APPLE_APP_ATTEST_ROOT = `-----BEGIN CERTIFICATE-----
MIICITCCAaegAwIBAgIQC/O+DvHN0uD7jG5yH2IXmDAKBggqhkjOPQQDAzBSMSYw
JAYDVQQDDB1BcHBsZSBBcHAgQXR0ZXN0YXRpb24gUm9vdCBDQTETMBEGA1UECgwK
QXBwbGUgSW5jLjETMBEGA1UECAwKQ2FsaWZvcm5pYTAeFw0yMDAzMTgxODMyNTNa
Fw00NTAzMTUwMDAwMDBaMFIxJjAkBgNVBAMMHUFwcGxlIEFwcCBBdHRlc3RhdGlv
biBSb290IENBMRMwEQYDVQQKDApBcHBsZSBJbmMuMRMwEQYDVQQIDApDYWxpZm9y
bmlhMHYwEAYHKoZIzj0CAQYFK4EEACIDYgAERTHhmLW07ATaFQIEVwTtT4dyctdh
NbJhFs/Ii2FdCgAHGbpphY3+d8qjuDngIN3WVhQUBHAoMeQ/cLiP1sOUtgjqK9au
Yen1mMEvRq9Sk3Jm5X8U62H+xTD3FE9TgS41o0IwQDAPBgNVHRMBAf8EBTADAQH/
MB0GA1UdDgQWBBSskRBTM72+aEH/pwyp5frq5eWKoTAOBgNVHQ8BAf8EBAMCAQYw
CgYIKoZIzj0EAwMDaAAwZQIwQgFGnByvsiVbpTKwSga0kP0e8EeDS4+sQmTvb7vn
53O5+FRXgeLhpJ06ysC5PrOyAjEAp5U4xDgEgllF7En3VcE3iexZZtKeYnpqtijV
oyFraWVIyd/dganmrduC1bmTBGwD
-----END CERTIFICATE-----`;

export const APP_ID = "8MAGM65JVY.com.politiqueci.app";

// ---------------------------------------------------------------------------
// A small CBOR reader: enough for an attestation object (maps, arrays, text, bytes, integers).
// ---------------------------------------------------------------------------

type Cbor = number | string | Buffer | Cbor[] | Map<Cbor, Cbor> | boolean | null;

export function decodeCbor(buf: Buffer): Cbor {
  let i = 0;
  const need = (n: number) => {
    if (i + n > buf.length) throw new Error("cbor: truncated");
  };
  const length = (info: number): number => {
    if (info < 24) return info;
    const size = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : info === 27 ? 8 : 0;
    if (!size) throw new Error("cbor: indefinite length");
    need(size);
    let n = 0;
    for (let k = 0; k < size; k++) n = n * 256 + buf[i + k];
    i += size;
    return n;
  };
  const item = (depth: number): Cbor => {
    if (depth > 16) throw new Error("cbor: too deep");
    need(1);
    const b = buf[i++];
    const major = b >> 5;
    const info = b & 31;
    if (major === 7) {
      if (info === 20) return false;
      if (info === 21) return true;
      if (info === 22 || info === 23) return null;
      throw new Error("cbor: float or simple value");
    }
    const n = length(info);
    switch (major) {
      case 0:
        return n;
      case 1:
        return -1 - n;
      case 2: {
        need(n);
        const out = Buffer.from(buf.subarray(i, i + n));
        i += n;
        return out;
      }
      case 3: {
        need(n);
        const out = buf.subarray(i, i + n).toString("utf8");
        i += n;
        return out;
      }
      case 4:
        if (n > 64) throw new Error("cbor: long array");
        return Array.from({ length: n }, () => item(depth + 1));
      case 5: {
        if (n > 64) throw new Error("cbor: big map");
        const m = new Map<Cbor, Cbor>();
        for (let k = 0; k < n; k++) m.set(item(depth + 1), item(depth + 1));
        return m;
      }
      case 6:
        return item(depth + 1); // a tag: keep the value
      default:
        throw new Error("cbor: unknown type");
    }
  };
  return item(0);
}

const sha256 = (...parts: Buffer[]) => {
  const h = createHash("sha256");
  for (const p of parts) h.update(p);
  return h.digest();
};

// OID 1.2.840.113635.100.8.2, the extension where Apple puts the nonce.
const NONCE_OID = Buffer.from([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x63, 0x64, 0x08, 0x02]);

export type AttestResult = { ok: true; keyId: string; publicKey: string; env: "production" | "development"; receipt: string } | { ok: false; why: string };

/**
 * Checks an attestation object (base64) made for `challenge` (the exact string the server gave)
 * and the key `keyId` (base64, as the app received it from Apple). `allowDevelopment` accepts
 * keys from Xcode builds (never in production: only TestFlight and App Store builds count).
 */
export function verifyAttestation(attestationB64: string, challenge: string, keyIdB64: string, opts: { allowDevelopment?: boolean; now?: Date; root?: string } = {}): AttestResult {
  try {
    const obj = decodeCbor(Buffer.from(attestationB64, "base64"));
    if (!(obj instanceof Map)) return { ok: false, why: "format" };
    if (obj.get("fmt") !== "apple-appattest") return { ok: false, why: "fmt" };
    const stmt = obj.get("attStmt");
    const authData = obj.get("authData");
    if (!(stmt instanceof Map) || !Buffer.isBuffer(authData)) return { ok: false, why: "format" };
    const x5c = stmt.get("x5c");
    const receipt = stmt.get("receipt");
    if (!Array.isArray(x5c) || x5c.length < 2 || !x5c.every(Buffer.isBuffer)) return { ok: false, why: "x5c" };

    // 1. The certificate chain ends at Apple's App Attestation root.
    const cred = new X509Certificate(x5c[0] as Buffer);
    const inter = new X509Certificate(x5c[1] as Buffer);
    const root = new X509Certificate(opts.root ?? APPLE_APP_ATTEST_ROOT);
    const at = (opts.now ?? new Date()).getTime();
    for (const c of [cred, inter]) {
      if (Date.parse(c.validFrom) > at || Date.parse(c.validTo) < at) return { ok: false, why: "expired" };
    }
    if (!cred.verify(inter.publicKey) || !inter.verify(root.publicKey) || !cred.checkIssued(inter) || !inter.checkIssued(root)) return { ok: false, why: "chain" };

    // 2-4. The nonce Apple certified is SHA-256(authData || SHA-256(challenge)).
    const nonce = sha256(authData, sha256(Buffer.from(challenge, "utf8")));
    const raw = cred.raw;
    const o = raw.indexOf(NONCE_OID);
    if (o < 0) return { ok: false, why: "nonce_ext" };
    const near = raw.subarray(o, o + NONCE_OID.length + 24 + 32);
    if (near.indexOf(nonce) < 0) return { ok: false, why: "nonce" };

    // 5. The key id is the SHA-256 of the certified public key (uncompressed P-256 point).
    const spki = cred.publicKey.export({ format: "der", type: "spki" }) as Buffer;
    const point = spki.subarray(spki.length - 65);
    if (point[0] !== 0x04) return { ok: false, why: "key" };
    const keyId = Buffer.from(keyIdB64, "base64");
    if (keyId.length !== 32 || !sha256(point).equals(keyId)) return { ok: false, why: "key_id" };

    // 6-9. authData: our app, a fresh key (counter 0), Apple's App Attest AAGUID, the same key id.
    if (authData.length < 55) return { ok: false, why: "auth_data" };
    if (!authData.subarray(0, 32).equals(sha256(Buffer.from(APP_ID)))) return { ok: false, why: "app_id" };
    if (authData.readUInt32BE(33) !== 0) return { ok: false, why: "counter" };
    const aaguid = authData.subarray(37, 53);
    const prod = Buffer.concat([Buffer.from("appattest"), Buffer.alloc(7)]);
    const dev = Buffer.from("appattestdevelop");
    const env = aaguid.equals(prod) ? "production" : aaguid.equals(dev) ? "development" : null;
    if (!env || (env === "development" && !opts.allowDevelopment)) return { ok: false, why: "environment" };
    const idLen = authData.readUInt16BE(53);
    if (!authData.subarray(55, 55 + idLen).equals(keyId)) return { ok: false, why: "credential_id" };

    return {
      ok: true,
      keyId: keyIdB64,
      publicKey: cred.publicKey.export({ format: "pem", type: "spki" }).toString(),
      env,
      receipt: Buffer.isBuffer(receipt) ? receipt.toString("base64") : "",
    };
  } catch (e) {
    return { ok: false, why: `error:${(e as Error).message.slice(0, 40)}` };
  }
}
