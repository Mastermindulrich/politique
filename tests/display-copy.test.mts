// Pure checks: light display copies of photos. Run: node --experimental-strip-types tests/display-copy.test.mts
process.env.NEXT_PUBLIC_SUPABASE_URL = "https://abc.supabase.co";
const { copyPath, displayUrl, hasCopy, COPY_SUFFIX } = await import("../lib/display-copy.ts");

let passed = 0;
const eq = (a: unknown, b: unknown, m: string) => { if (a !== b) throw new Error(`ASSERT ${m}: ${String(a)} !== ${String(b)}`); passed++; };
const media = "https://abc.supabase.co/storage/v1/object/public/politique-media/u1/";

eq(COPY_SUFFIX, ".d.webp", "suffix");
eq(copyPath("c/u/1-a.jpg"), "c/u/1-a.jpg.d.webp", "copy path");
eq(displayUrl(media + "1-a.jpg"), media + "1-a.jpg.d.webp", "post photo");
eq(displayUrl(media + "avatar-1.PNG"), media + "avatar-1.PNG.d.webp", "avatar, upper-case extension");
eq(displayUrl(media + "1-a.webp"), media + "1-a.webp.d.webp", "webp original");
eq(displayUrl(media + "1-a.gif"), media + "1-a.gif", "GIF keeps its animation");
eq(displayUrl(media + "1-a.mp4"), media + "1-a.mp4", "video untouched");
eq(displayUrl(media + "1-a.jpg.d.webp"), media + "1-a.jpg.d.webp", "a copy is not copied again");
eq(displayUrl(media + "1-a.jpg?x=1"), media + "1-a.jpg?x=1", "query string: left alone");
eq(displayUrl("https://other.site/photo.jpg"), "https://other.site/photo.jpg", "other sites untouched");
eq(displayUrl("https://abc.supabase.co/storage/v1/object/public/other-bucket/x.jpg"), "https://abc.supabase.co/storage/v1/object/public/other-bucket/x.jpg", "other buckets untouched");
eq(displayUrl("blob:https://x/123"), "blob:https://x/123", "local preview untouched");
eq(displayUrl(null), null, "no photo");
eq(hasCopy("c/u/voice.m4a"), false, "voice notes have no copy");
eq(hasCopy("c/u/1.jpeg"), true, "jpeg");
console.log(`display-copy OK: ${passed} checks passed`);
