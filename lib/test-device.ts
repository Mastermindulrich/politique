/**
 * Phones that are not phones: the Android emulator the CI smoke test boots (mobile.yml,
 * android-emulator) and the ones developers run. Their web view names the emulator's model in its
 * user agent ("sdk_gphone64_x86_64", "Android SDK built for x86", "generic_x86"...). They still get
 * every answer; they are only left out of the owner's count of installs (app_installs), which
 * otherwise grew by one "Android build" each time CI ran.
 */
const EMULATOR = /\b(sdk_gphone[\w-]*|sdk_gphone|Android SDK built for [\w-]+|generic_x86(?:_64)?|google_sdk|Emulator|gphone64_[\w-]+)\b/i;

export const isTestDevice = (userAgent: string | null | undefined) => Boolean(userAgent && EMULATOR.test(userAgent));
