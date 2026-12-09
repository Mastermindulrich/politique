import { NextResponse } from "next/server";
import { fingerprints } from "@/lib/assetlinks";

export const dynamic = "force-dynamic";

/**
 * Android App Links: the file that lets a politique-ci.com link tapped in WhatsApp, Gmail or Chrome
 * open the Android app straight away, the counterpart of public/.well-known/apple-app-site-association.
 *
 * Android only trusts an app signed with a certificate named here. Their fingerprints (SHA-256) are
 * public and come from the host's environment, so a new key needs no code change:
 *   ANDROID_CERT_SHA256   one or more fingerprints, separated by commas: Google Play's app signing
 *                         key (Play Console > Test and release > App integrity) and, for builds
 *                         installed outside Play, the upload key (printed by the Android CI job).
 * Until it is set the list is empty: links then open in the browser, as they do without the app.
 */
const PACKAGE = "com.politiqueci.app";

export function GET() {
  const prints = fingerprints(process.env.ANDROID_CERT_SHA256);
  const body = prints.length
    ? [{ relation: ["delegate_permission/common.handle_all_urls"], target: { namespace: "android_app", package_name: PACKAGE, sha256_cert_fingerprints: prints } }]
    : [];
  return NextResponse.json(body, { headers: { "Cache-Control": "public, max-age=600, s-maxage=600" } });
}
