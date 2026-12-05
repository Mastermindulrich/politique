# Third-party notices

POLITIQUE uses or adapts open-source work from the projects below. Their licences allow use in
this app; this file keeps the notices they ask for. No logo, name or visual identity of these
projects is used in POLITIQUE.

| Project | What POLITIQUE takes from it | Licence |
|---|---|---|
| [X For You algorithm](https://github.com/xai-org/x-algorithm), X Corp. / xAI | The ranking rules of "Pour vous" (action weights, author diversity, new-author boost, seen-post and muted-word filters) and the idea of the "Sous le capot" page, re-written in SQL in `supabase/migrations/0020_feed_controls.sql` | Apache-2.0 |
| [twitter-text](https://github.com/twitter/twitter-text), Twitter, Inc. | Finding links, #hashtags and @mentions in posts (`lib/text-entities.ts`) | Apache-2.0 |

Apache License 2.0: https://www.apache.org/licenses/LICENSE-2.0. Copyright notices: "Copyright
X Corp." and "Copyright 2011 Twitter, Inc." as stated in each project's repository. Changes made
here: the X ranking is a new, much smaller implementation of the published rules, not a copy of
its code.
