# Third-party notices

POLITIQUE uses or adapts open-source work from the projects below. Their licences allow use in
this app; this file keeps the notices they ask for. No logo, name or visual identity of these
projects is used in POLITIQUE.

| Project | What POLITIQUE takes from it | Licence |
|---|---|---|
| [X For You algorithm](https://github.com/xai-org/x-algorithm), X Corp. / xAI | The ranking rules of "Pour vous" (action weights, author diversity, new-author boost, seen-post and muted-word filters) and the idea of the "Sous le capot" page, re-written in SQL in `supabase/migrations/0020_feed_controls.sql` | Apache-2.0 |
| [Community Notes](https://github.com/twitter/communitynotes), X Corp. | The Notes de contexte model: matrix factorization with the same regularization and thresholds to show a note only when raters who usually disagree find it helpful, re-written in TypeScript in `lib/notes-scorer.ts` (no code copied) | Apache-2.0 |
| [twitter-text](https://github.com/twitter/twitter-text), Twitter, Inc. | Finding links, #hashtags and @mentions in posts (`lib/text-entities.ts`) | Apache-2.0 |
| [Bluesky social-app](https://github.com/bluesky-social/social-app), Bluesky Social PBC | The ideas of thread gates ("Qui peut répondre"), hidden replies and starter packs ("Listes à suivre"), re-written in `supabase/migrations/0022_conversation_controls.sql`; no code copied | MIT |
| [Ozone](https://github.com/bluesky-social/ozone), Bluesky Social PBC | The ideas of its moderation queue: reports grouped by subject, priority order, "take it" so two moderators do not act at once, account history beside each case (`app/(app)/admin/report-queue.tsx`); no code copied | MIT |
| [ThumbHash](https://github.com/evanw/thumbhash), Evan Wallace | Blurred photo previews while photos load (`lib/thumbhash.ts`, npm package `thumbhash`) | MIT |
| [Cropper.js](https://github.com/fengyuanchen/cropperjs), Chen Fengyuan | Cropping and zooming a profile photo or banner before it is uploaded (`app/components/ui/image-cropper.tsx`, npm package `cropperjs`) | MIT |
| [vConsole](https://github.com/Tencent/vConsole), Tencent | The owner-only diagnostic console on a phone (`app/components/shell/debug-console.tsx`, npm package `vconsole`); never loaded for other members | MIT |
| [web-vitals](https://github.com/GoogleChrome/web-vitals), Google LLC | Measuring how fast pages feel on members' phones, shown in the control centre's "Vitesse" tab (`app/components/shell/web-vitals.tsx`, npm package `web-vitals`) | Apache-2.0 |
| [AutoStarter](https://github.com/judemanutd/AutoStarter), Jude Fernandes (MIT) | The names of phone makers' "auto-start" screens the Android app opens from Settings > Notifications (`mobile/android/.../Makers.java`); the list is retyped, no code is copied. Tecno, Infinix and itel come from its issue tracker and dontkillmyapp.com. |
| [material-components-android](https://github.com/material-components/material-components-android), Google LLC (Apache-2.0) | The measurements of Android's navigation bar, action button and bottom sheet (Material 3 Expressive) that `app/globals.css` follows under `html.android`; drawn in CSS, no code is copied. |
| [VasSonic](https://github.com/Tencent/VasSonic), Tencent (BSD-3-Clause) | The idea of fetching the page while the web view is still starting (`mobile/android/.../Start.java`); done with AndroidX WebKit's own prefetch, none of VasSonic's code is used. |
| [capacitor-skills](https://github.com/Cap-go/capacitor-skills), Capgo (MIT) and [Android skills](https://github.com/android/skills), Google LLC (Apache-2.0) | Four checklists for Claude, copied unmodified into `.claude/skills/` with their licences; not part of the website or the apps. |
| [Simple Icons](https://github.com/simple-icons/simple-icons) | The Facebook, Instagram and TikTok marks beside the links to POLITIQUE's own accounts (`app/components/social-links.tsx`); the marks belong to their owners | CC0-1.0 |
| App Store and Google Play badges, Apple Inc. and Google LLC | The official "Download on the App Store" and "Get it on Google Play" artwork, unchanged, linking to POLITIQUE's own pages in the stores (`public/get-app/`) | Trademarks of their owners, used under their badge guidelines |

MIT licence: Copyright (c) 2023 Evan Wallace; Copyright 2015-present Chen Fengyuan; Copyright (C) THL A29 Limited, a Tencent company; Copyright 2023–2026 Bluesky Social PBC. Permission is
hereby granted, free of charge, to any person obtaining a copy of this software and associated
documentation files, to deal in the Software without restriction, subject to including this
notice; the software is provided "as is", without warranty of any kind.

Apache License 2.0: https://www.apache.org/licenses/LICENSE-2.0. Copyright notices: "Copyright
X Corp." and "Copyright 2011 Twitter, Inc." and "Copyright Google LLC" as stated in each project's repository. Changes made
here: the X ranking is a new, much smaller implementation of the published rules, not a copy of
its code.
