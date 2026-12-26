import { NextResponse, type NextRequest } from "next/server";
import { APP_STORE_URL, PLAY_STORE_URL, onGooglePlay, phoneOs } from "@/lib/app-stores";

export const dynamic = "force-dynamic";

/** One link for every phone: iPhone to the App Store, Android to Google Play, a computer to the card with the QR code. */
export async function GET(req: NextRequest) {
  const ua = req.headers.get("user-agent") ?? "";
  // Phones that have the app open this link inside it.
  if (ua.includes("PolitiqueApp")) return go(new URL("/accueil", req.url));
  const os = phoneOs(ua);
  if (os === "ios") return go(APP_STORE_URL);
  if (os === "android" && (await onGooglePlay())) return go(PLAY_STORE_URL);
  return go(new URL(req.cookies.get("lang")?.value === "en" ? "/en#application" : "/#application", req.url));
}

function go(to: string | URL) {
  // The answer depends on the phone: never kept by a cache.
  return NextResponse.redirect(to, { status: 307, headers: { "Cache-Control": "no-store" } });
}
