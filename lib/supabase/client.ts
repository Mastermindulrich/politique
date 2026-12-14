"use client";

import { createBrowserClient } from "@supabase/ssr";
import { DB_SCHEMA } from "./schema";
import { ACT_HEADER, actingCookie } from "../office-acting";

let client: ReturnType<typeof createBrowserClient> | null = null;

export function supabaseBrowser() {
  if (!client) {
    client = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || "",
      process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "",
      // Working for an office account: every request says so, and the database checks it (0034).
      { db: { schema: DB_SCHEMA }, ...actingHeaders() },
    );
  }
  return client;
}

function actingHeaders() {
  if (typeof document === "undefined") return {};
  const office = actingCookie(document.cookie);
  return office ? { global: { headers: { [ACT_HEADER]: office } } } : {};
}
