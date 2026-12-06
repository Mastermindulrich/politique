import { cookies, headers } from "next/headers";
import { getViewer } from "@/lib/supabase/server";

/**
 * Interface language: the signed-in profile's choice, else the visitor's own choice (the
 * `lang` cookie the language switch writes), else the default.
 */
export async function getLang(): Promise<"fr" | "en"> {
  const viewer = await getViewer();
  if (viewer) return viewer.lang;
  return visitorLang();
}

/**
 * The language for someone who is not signed in. The site is French until the visitor says
 * otherwise. The app follows the phone on its first launch, like every other app on it:
 * English when English is the phone's first language, French for everything else.
 */
export async function visitorLang(): Promise<"fr" | "en"> {
  const chosen = (await cookies()).get("lang")?.value;
  if (chosen === "en" || chosen === "fr") return chosen;
  const h = await headers();
  if ((h.get("user-agent") ?? "").includes("PolitiqueApp")) {
    const first = (h.get("accept-language") ?? "").split(",")[0].trim().toLowerCase();
    if (first.startsWith("en")) return "en";
  }
  return "fr";
}
