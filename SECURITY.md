# Security

POLITIQUE holds people's political conversations and the place where they vote. This page says
how that is protected and how to report a problem.

## Reporting a vulnerability

Write to **support@politique-ci.com** (also in [`/.well-known/security.txt`](public/.well-known/security.txt)).
Say what you found and how to reproduce it. Please do not open a public issue for a security
problem, and do not test against other people's accounts or data. Every report is handled as a
priority.

## How the site is protected

- **In transit.** HTTPS everywhere (TLS 1.2 or 1.3), HSTS for two years. The iPhone app only makes
  encrypted connections (App Transport Security, no exceptions).
- **At rest.** The database and the files are encrypted on disk with AES-256 by the hosts
  (Supabase, Vercel; both audited under SOC 2 Type II).
- **Backups.** A nightly copy, encrypted with [age](https://age-encryption.org) before it leaves
  the database (`.github/workflows/backup.yml`, `docs/BACKUP.md`). The private key is not in this
  repository.
- **No passwords.** Sign-in is a one-time code, or Google or Apple.
- **Access control in the database.** Every table has row level security; what a member may
  write is limited column by column; private data (voting place, messages, votes, documents) is
  only reachable by its owner or through functions that return thresholded totals. The checks
  run as real database roles in `tests/schema.test.mjs`, `tests/security.test.mjs` and
  `tests/security-hardening.test.mjs`.
- **Messages and calls.** A conversation is readable by its members only; its files sit in a
  private bucket behind short-lived signed links. Calls are WebRTC (DTLS-SRTP) between the
  participants' devices through a relay that only carries encrypted packets; nothing is recorded.
- **Photos and links.** Location and device metadata are removed from photos before upload.
  A photo shown to members is only ever a file of our own storage, enforced by the database
  (`is_site_media`), so nobody can make members' phones fetch a file elsewhere. Link cards are
  fetched by the server behind a guard against private addresses (`lib/link-preview.ts`).
- **Abuse.** Per-member limits in the database on posts, messages, follows, likes and reports
  (`trg_rate_limit`); per-network and per-address limits on asking for and typing sign-in codes
  and on the endpoints open to visitors (`lib/rate-limit.ts`, counters stored as keyed one-way
  hashes, never an IP address).
- **Browser.** A Content Security Policy on every answer (scripts only from this site, connections
  only to this site and its own back end, no framing, no form posted elsewhere), plus
  `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy` (`next.config.js`).
- **Secrets.** None in this repository. Server keys live in the host's encrypted environment;
  the keys that can be in a browser (the Supabase publishable key, the PostHog key, the Firebase
  client file) are public by design and give no access beyond what row level security allows.

## Checks

```
node tests/schema.test.mjs
node tests/security.test.mjs
node tests/security-hardening.test.mjs
node --experimental-strip-types tests/security-helpers.test.mts
```
