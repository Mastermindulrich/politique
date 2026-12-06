// Which "Continue with ..." buttons the server offers. Each turns on with its env switch once the
// provider is set up in Supabase (Authentication > Providers): OAUTH_GOOGLE=on, OAUTH_APPLE=on.
// Off (the default), the sign-in screens look exactly as before.
import type { Provider } from "./oauth";

export function enabledProviders(): Provider[] {
  const on = (k: string) => process.env[k]?.trim().toLowerCase() === "on";
  return [...(on("OAUTH_GOOGLE") ? (["google"] as const) : []), ...(on("OAUTH_APPLE") ? (["apple"] as const) : [])];
}
