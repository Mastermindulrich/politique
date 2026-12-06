# Backups

The Supabase free plan keeps **no backups**. `.github/workflows/backup.yml` makes one every night
(02:23 UTC) and keeps each for 14 days as a GitHub Actions artifact named
`politique-backup-YYYY-MM-DD`.

What is inside (one encrypted `.tar.gz.age` file):

| File | What | When |
|---|---|---|
| `sites.dump` | POLITIQUE (`politique` schema) and Prototype X (`public` schema): tables, data, functions, policies | every night |
| `auth.dump` | accounts (`auth.users`) and their sign-in methods (`auth.identities`), data only | every night |
| `storage-meta.dump` | buckets and which file belongs where (`storage.buckets`, `storage.objects`), data only | every night |
| `files/<bucket>/…` | every stored file: photos, voice notes, documents | Sundays, or on demand |

## Encryption

The repository is public, so artifacts can be downloaded by any GitHub user. They are encrypted
with [age](https://age-encryption.org) to the public key written in the workflow
(`AGE_RECIPIENT`). Only the matching **private key** opens them. It is **not** in GitHub: the
owner keeps it (password manager). Losing it means the backups cannot be opened; a new key pair
is made with `age-keygen -o key.txt`, and its public key replaces `AGE_RECIPIENT`.

## Setup (once)

Repository secrets (GitHub > Settings > Secrets and variables > Actions > New repository secret):

- `SUPABASE_DB_URL`: Supabase > the project > **Connect** > **Session pooler** connection string
  (port 5432, IPv4; the "Direct connection" is IPv6-only and GitHub runners cannot reach it),
  with the database password in place of `[YOUR-PASSWORD]`.
- `SUPABASE_URL`: `https://jkkuzpqhyoynvbysjhkb.supabase.co`
- `SUPABASE_SERVICE_ROLE_KEY`: the same value as on Vercel.

Then Actions > Nightly backup > Run workflow (tick "files" once) and check it goes green.

## Restore

1. Download the artifact (Actions > Nightly backup > a run > Artifacts) and unzip it.
2. `age -d -i key.txt politique-backup-YYYY-MM-DD.tar.gz.age | tar -xzf - -C restore/`
3. Into a **new** Supabase project (never over the live one without a reason):
   ```sh
   pg_restore --no-owner --no-privileges -d "$NEW_DB_URL" restore/sites.dump
   pg_restore --data-only --disable-triggers -d "$NEW_DB_URL" restore/auth.dump
   pg_restore --data-only --disable-triggers -d "$NEW_DB_URL" restore/storage-meta.dump
   ```
   Restoring a single table: `pg_restore -l` lists the content, `-L` restores a chosen list.
4. Files: upload `restore/files/<bucket>/…` back to the same bucket and path (Supabase CLI
   `supabase storage cp -r`, or the storage API).

Test a restore once after setup, then every few months.
