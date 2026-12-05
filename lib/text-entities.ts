import twitter from "twitter-text";
import type { TextEntity } from "@/lib/types";

/**
 * Finds links, #hashtags and @mentions with twitter-text, X's own open-source parser
 * (github.com/twitter/twitter-text, Apache-2.0). It handles accents, emoji, punctuation and bare
 * domains ("gouv.ci") the way X does. It runs on the server only, so phones never download it:
 * the ranges travel with each post and <PostText> just draws them.
 *
 * twitter-text counts in UTF-16 code units, like JavaScript strings, so the ranges index
 * straight into the post text.
 */
export function entitiesOf(text: string): TextEntity[] {
  if (!text) return [];
  try {
    return twitter
      .extractEntitiesWithIndices(text)
      .flatMap((e): TextEntity[] => {
        const [start, end] = e.indices;
        if ("url" in e) return [{ kind: "url", start, end, value: e.url }];
        if ("hashtag" in e) return [{ kind: "hashtag", start, end, value: e.hashtag }];
        if ("screenName" in e && !("listSlug" in e && e.listSlug)) {
          // POLITIQUE handles are 3 to 20 letters, digits or underscores.
          return /^[a-z0-9_]{3,20}$/i.test(e.screenName) ? [{ kind: "mention", start, end, value: e.screenName }] : [];
        }
        return [];
      });
  } catch {
    return [];
  }
}
