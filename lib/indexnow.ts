// IndexNow: tells Bing (and Yandex, Seznam, Naver, which share the protocol) which pages
// exist or changed, so they index the site without a Bing Webmaster account.
// The key is public by design: Bing checks it is served at /<key>.txt on our own host.
export const INDEXNOW_KEY = "d98e769c48be86eb1781853a89742a42";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

/** The JSON body IndexNow expects: every URL must be on `origin`'s host. At most 10,000 per call. */
export function indexNowBody(origin: string, urls: string[]) {
  const host = new URL(origin).host;
  const urlList = [...new Set(urls)].filter((u) => {
    try {
      return new URL(u).host === host;
    } catch {
      return false;
    }
  });
  return { host, key: INDEXNOW_KEY, keyLocation: `${origin}/${INDEXNOW_KEY}.txt`, urlList: urlList.slice(0, 10_000) };
}
