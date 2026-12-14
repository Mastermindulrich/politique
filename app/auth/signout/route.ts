import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { createOwnClient, supabaseConfigured } from "@/lib/supabase/server";
import { ACT_COOKIE } from "@/lib/office-acting";

/**
 * Sign-out, asked for by the page with fetch (lib/sign-out.ts), which then loads the next screen
 * itself. The session cookies are cleared in this answer.
 *
 * It used to be a server action that redirected inside the page. On the iPhone, the "Se
 * déconnecter ?" sheet closing took its own step out of the history a moment later, and that back
 * step made the page's router drop the action's answer and redraw the screen with the session it
 * still had: the member stayed on the same screen, already signed out, until they tried again.
 */
export async function POST() {
  // Signing out also ends any work for an office account on this device.
  (await cookies()).delete(ACT_COOKIE);
  if (supabaseConfigured) {
    const supabase = await createOwnClient();
    // When the auth server cannot be reached, the cookie still goes: signed out on this device.
    const { error } = await supabase.auth.signOut().catch((e: Error) => ({ error: e }));
    if (error) await supabase.auth.signOut({ scope: "local" }).catch(() => undefined);
  }
  return new NextResponse(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}
