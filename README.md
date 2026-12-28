# POLITIQUE

The political social network for Côte d'Ivoire: citizens and the people who represent them on the same public square. This repo holds the public landing page and the web app.

Built with Next.js 15 (App Router), React 19, Tailwind and Supabase (Postgres, Auth, Realtime, Storage), the same stack as [prototypex.org](https://prototypex.org). French first, English second.

## What is in the app

Social core: posts (500 characters, up to 4 images or videos, polls, quotes, replies, hashtags, mentions), likes, reposts, bookmarks, follows, blocks, mutes, a "Pour vous" feed and a following feed, search, trends, profiles, notifications in real time and direct messages.

Built for Ivorian politics:

- **Voting place at sign-up.** Every account registers the region, department and commune where the person votes. It is private (see below) and links the account to its mayor, MP, senators and regional council.
- **Mes élus.** The officials whose mandate covers where you vote, their open questions and upcoming office hours.
- **Interpellations.** Public questions to an official. Citizens back them, the official answers publicly, and the page keeps the answer rate. The official sees what share of the backers are their own constituents, rounded and only above 20 backers.
- **Promesses.** A promise tracker per official, with a source for every promise and every status change.
- **Permanences numériques.** Scheduled live question sessions held by an official.
- **Baromètre.** One national question a month, with results per commune of vote once 50 people there have voted.
- **Boîte à idées.** Proposals per commune that neighbours back and the town hall can mark as studied, adopted or declined.
- **Découvertes.** A showcase page for each of the 199 communes (sights, culture, flavours, festivals, products, free-licence photos with their credits, sources). The mayor or a moderator adds the town hall's own welcome word, next event and website.
- **Badges and labels.** Green for elected officials, grey for institutions, orange for media, granted after a document check. Moderators and verified media can attach context or fact-check labels to a post.
- **Directs.** Any member can go live from the phone or the computer, invite up to three people on screen, and read the comments running under the picture. Followers are notified, and lives show in the Live tab, Pour vous, Explorer, search and on profiles (see "Lives" below).
- **Low-data mode, WhatsApp sharing, light and dark themes.**

## Privacy of the voting place

The voting place lives in `private_profiles`, a table whose only row level security policies are "the owner reads and writes their own row". Nothing else reads it directly. Features that need it go through `security definer` functions that return aggregates behind thresholds (`my_officials`, `official_constituents_count`, `interpellation_constituent_share`, `barometer_results`). Moderators and officials cannot read it. `tests/schema.test.mjs` checks this as real database roles.

## Run locally

```bash
npm install
cp .env.example .env.local   # fill in the Supabase values to use the app
npm run dev                   # http://localhost:3000
```

Checks: `npm run lint`, `npm run type-check`, `npm run build`, `node tests/schema.test.mjs` (applies the schema to an in-process Postgres and runs smoke and access checks), `node tests/security.test.mjs` (every migration, then members trying what they must not: other people's profiles, office accounts, commune pages, conversations, counters). `node tests/security-hardening.test.mjs` does the same for the December 2026 hardening (who blocked whom, view counts, blocked conversations, photo and link addresses, rate-limit counters, function privileges), and `node --experimental-strip-types tests/security-helpers.test.mts` checks the redirect, media-address and website guards. How the site is protected and how to report a problem: `SECURITY.md`.

To try the site without a Supabase project, `node scripts/dev-backend.mjs` starts a small stand-in on port 54321: the real migrations in an in-process Postgres, with demo accounts (`aya@demo.ci`, `awa@demo.ci`, `yao@demo.ci`, any 6-digit code). Point `.env.local` at it (`NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=dev-anon`, `SUPABASE_SERVICE_ROLE_KEY=dev-service`) and run `npm run dev`. It has no realtime and cannot fetch outside pages. `node --experimental-strip-types tests/link-preview.test.mts` checks the link card reader. `node scripts/nav-speed.cjs` (and `OS=ios`) taps through the main screens of the built site as on an ordinary phone far from the servers, and fails when one opens slower than its limit.

Without Supabase variables the landing page, rules and privacy pages work and the app pages show a "not connected" notice.

## Connect a Supabase project

1. Create a project (Paris, `eu-west-3`, is the closest region to Abidjan).
2. In the SQL editor, run the files in `supabase/migrations` in order, then `supabase/seed/ci_geo.sql`. Everything goes into a `politique` schema (storage buckets `politique-media` and `politique-documents`), so the project can be shared with another app.
   Then Settings → API → Exposed schemas: add `politique`.
   Sharing a project means sharing its auth users and email templates. Nothing is attached to `auth.users`: people become members through `politique.join_politique()`, which the app calls after sign-in, and deleting a POLITIQUE account removes only the POLITIQUE data. To move out later: `pg_dump --schema=politique`, restore into the new project, and copy the members' auth users.
3. Authentication → Emails: in the "Magic Link" and "Confirm signup" templates, show the code with `{{ .Token }}`. The app asks people to type that code. Links in the email also work and land on `/auth/confirm`.
4. Authentication → URL configuration: set the site URL and add `<site>/auth/confirm` to the redirect URLs. Set up custom SMTP (for example Resend) before opening sign-ups: the built-in sender is limited to a few emails an hour.
5. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY` in the host's environment.
6. Name the owner once in the SQL editor, before that person signs up:
   `insert into politique.owner_claims (email) values ('owner@example.com');`
   Whoever joins with that e-mail becomes the owner. The owner cannot be demoted, suspended or removed from the app.
7. As owner, open `/controle` (the control center): site-wide switches (sign-ups, posting, messages, each civic tool, uploads, maintenance mode), the announcement banner, members with their roles, badges, suspensions and removal, and the log of every such action. The switches are enforced by row level security, not only hidden in the interface. Admins see the control center but only the owner changes settings and roles.
8. Open `/admin` to add officials to the directory, review badge requests and reports, and publish the monthly barometer.

## Notifications

- **In the app:** new notifications and messages arrive live over Supabase Realtime: a banner at the top of the screen, a short sound, unread badges in the menus, the count in the tab title and on the installed app's icon.
- **On phones and computers (Web Push):** `public/sw.js` is the service worker. Members turn push on from a prompt or from Settings → Notifications (with a test button). iPhones only allow it once POLITIQUE is added to the Home Screen (iOS 16.4+); the prompt explains how.
- **Preferences:** per category, "in the app" and "push", plus sound, message previews and quiet hours (`notification_prefs`). Every notification passes one database filter that applies them, together with blocks and mutes.
- **Delivery:** after notifications are inserted, the database posts their ids (pg_net) to `/api/push/dispatch`, which sends the pushes with `web-push` and drops dead subscriptions.

Setup: environment variables `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `PUSH_DISPATCH_SECRET` (generate keys with `npx web-push generate-vapid-keys`). In Supabase: enable the `pg_net` extension, run `supabase/migrations/0004_notifications.sql`, then store two Vault secrets:
`select vault.create_secret('https://<site>/api/push/dispatch', 'politique_push_url');`
`select vault.create_secret('<same value as PUSH_DISPATCH_SECRET>', 'politique_push_secret');`

## Lives

A live is a normal post with a room attached (`posts.live_id`), so feeds, search, profiles, moderation and deletion already know it. Picture and sound go through Cloudflare Realtime (an SFU): the streamer's browser publishes the camera in three qualities, each viewer pulls the one that fits, and nothing is recorded.

- **Who is on screen:** the streamer plus up to three guests (`LIVE_MAX_GUESTS`). A viewer asks, the streamer accepts, the guest's camera joins; either side can end it.
- **The room:** comments, reactions and the viewer count travel over Supabase Realtime. Everything that matters (comments, who is on screen, the end) is written by the server and signed, and each browser checks the signature, so nobody can speak for somebody else. If the channel is down the room falls back to asking the server every 8 seconds.
- **Counts and limits:** viewers are counted by the server from a heartbeat every 30 seconds; the streamer's phone says "still here" every 15 seconds, and each guest's too. A live ends by itself after 60 seconds without news from the streamer, or after 4 hours; a guest leaves the screen after 45 seconds without news. 20 lives a day per member at most. `live_usage` keeps an estimate of the data sent; `/controle` shows it against the monthly cap (`live_limits`: 900 GB and 1080p by default), lists the lives on air and can stop one. When the cap is reached, lives on air drop to the lighter quality and new ones wait for the next month. The `lives` switch turns the feature off.
- **Staying on air:** "no answer" from the server is never read as "ended". A streamer whose app crashed or reloaded is offered to continue the same live on the go-live screen; carrying it on from another phone stops the first one. Pages opened before a site update keep working (fixed route `/api/live`). Camera or microphone lost (phone call, other app) are reopened by themselves.
- **Notifications:** followers get "X est en direct" (category "Directs" in Settings → Notifications), at most one per streamer every 30 minutes.

Setup: in the Cloudflare dashboard create a Realtime SFU app, then set `CLOUDFLARE_REALTIME_APP_ID` and `CLOUDFLARE_REALTIME_APP_TOKEN` (server only) on the host. Run `supabase/migrations/0028_lives.sql` first: the Live entry points appear as soon as the two keys are set. Cost: Cloudflare gives 1,000 GB a month free, shared with the call relay, then bills $0.05 per GB; one viewer watching one hour in 1080p is about 1.3 GB.

Code: `lib/live.ts` (Cloudflare calls, signing), `lib/live-server.ts` (what phones may ask, reached through `app/api/live` and `lib/live-api.ts`, not server actions: a live must survive a site update), `lib/live-client.ts` (camera, receiving, reconnecting), `app/components/live`, `app/(app)/direct`. `node tests/lives.test.mjs` checks the migration as real database roles (notifications, private columns, viewer counting, the cap).

## Where things are

- `app/page.tsx`, `app/en`, `lib/content.ts`: landing page and its copy. The feed mock-up on the hero uses made-up names and numbers.
- `app/(app)`: the signed-in app (feed, post, profile, explore, messages, Mes élus, directory, interpellations, barometer, idea box, settings, admin).
- `app/(auth)`, `app/bienvenue`, `app/auth/confirm`: log-in, sign-up with the voting-place step, and email links.
- `app/(legal)`: community rules and privacy policy. Have a lawyer review both before launch.
- `lib/actions.ts`, `lib/auth-actions.ts`, `lib/feed-actions.ts`: server actions. Buttons and forms call them through `useSafeTransition` (`lib/safe-transition.ts`): a lost connection or a site update shows a red strip and keeps what was typed, instead of the error screen; pass an undo for a change shown in advance. Server calls to the database have time limits (`timedFetch` in `lib/supabase/server.ts`), and readers raise database errors instead of returning "nothing", so the page shows "Réessayer" rather than an empty feed or a 404. `lib/data`: read queries. `lib/i18n.ts`: interface copy in French and English.
- `lib/ci-geo.ts`: regions, departments and communes. After editing it, run `node scripts/gen-geo-sql.mjs` to regenerate the seed.
- `supabase/migrations/0001_schema.sql`: tables, triggers, functions, row level security, storage buckets. `0002`: rate limit for login e-mails. `0003`: owner role, site settings, control center functions. `0007`: editing a post for one hour (with public history), pinning, link cards (written by the server only), group conversations, per-person frequency limits and the moderators' word filter.
- `data/communes`, `scripts/communes`, `lib/communes.ts`, `app/(app)/decouvertes`: Découvertes. The workflow `communes-sources.yml` fetches the public sources into `data/communes/sources`; the editorial text lives in `data/communes/editorial/*.json`; `npm run communes -- --strict` merges both into `data/communes/showcase.json`. `0011` adds the town hall's own corner (`commune_showcases`).
- `app/(app)/controle`, `lib/owner-actions.ts`, `lib/settings.ts`: the owner's control center.

## Hosting

Deployed on Vercel (team PROTOTYPE, project `politique`) at **https://www.politique-ci.com**.

- `www.politique-ci.com` is the main domain; `politique-ci.com` redirects to it (308).
- The old address `politique.prototypex.org` stays on the project and redirects to `www.politique-ci.com` with the path kept, so old links and shared posts keep working.
- `SITE_URL` on Vercel must match the main domain (canonical links, sitemap, share images). Leave `NEXT_PUBLIC_BASE_PATH` empty.
- Login e-mails go out from `AUTH_EMAIL_FROM` (default `POLITIQUE <connexion@politique-ci.com>`). `politique-ci.com` is verified in Resend.
