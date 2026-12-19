# Self-hosting NNP EDMS on campus

This folder holds everything needed to run the EDMS on the Polytechnic's own
servers with self-hosted Supabase. Lovable Cloud keeps working from the same
code: every self-hosting setting is opt-in and defaults to the Lovable
behaviour.

```
Users ──HTTPS──> Cloudflare Tunnel / reverse proxy ──> website server   (edms.<domain>, static React build)
                                                  └──> Supabase server  (api.edms.<domain>, Docker, port 8000)
                                                         └── Edge Functions ──> Google Drive API, AI API, SMTP
```

## What is in this folder

| File | Purpose |
| --- | --- |
| `sync-functions.sh` | Copies `supabase/functions/*` into the Supabase Docker install, patches the router so 3 public functions skip the JWT check, adds `docker-compose.nnp.yml`, creates `.env.functions`. Re-run after every `git pull`. |
| `docker-compose.nnp.yml` | Compose override: loads `.env.functions`, turns router JWT checks on, lists the public functions. |
| `functions.env.example` | Template for the functions' secrets (Google service account, Drive root, AI key, cron secret, site URL). |
| `apply-migrations.sh` | Applies `supabase/migrations/*.sql` that have not run yet, then `seed-storage.sql`. For a fresh install and for later schema changes. |
| `mark-migrations-applied.sh` | After restoring a Lovable Cloud backup, records all current migrations as applied. |
| `seed-storage.sql` | Creates the 4 storage buckets (`templates` and `backups` are not in the migrations). |
| `build-frontend.sh` | Builds `dist/` against the campus API using `.env.production.local`. |
| `nginx-edms.conf` | Nginx site for the frontend (single-page-app fallback, caching). |
| `cloudflared-config.yml` | Cloudflare Tunnel for both hostnames, no inbound ports. |
| `crontab.example` | Host cron: verifier reminders, Drive offload schedules, nightly DB backup. |
| `backup-db.sh` | Nightly `pg_dumpall` with retention. |
| `vps/` | ADAMS on a VPS shared with Moodle: compose override, Apache sites, exam mode, jobs, publishing. Steps in `VPS-GUIDE.md`. |
| `release.sh` | Puts the committed code live on both copies (online VPS and campus test copy). |
| `backup-pull.sh` | Campus side of the nightly backups: pulls the VPS's dumps and files, keeps dated copies. |

## Server

- Ubuntu Server 24.04 LTS, 4+ cores, 8+ GB RAM (16 GB better), 100+ GB SSD.
- Docker Engine with the Compose plugin, Git, `cron`.
- Outbound HTTPS to `www.googleapis.com`, `oauth2.googleapis.com`, your AI
  provider, your SMTP relay, Docker Hub and `ghcr.io`.

## 1. Google service account (Drive)

1. In Google Cloud Console, create a project, enable the **Google Drive API**.
2. Create a service account, then a JSON key for it. Keep the file safe.
3. In Google Drive, open the EDMS Shared Drive, **Manage members**, add the
   service account's email (`...@...iam.gserviceaccount.com`) as
   **Content manager**.
4. Put the JSON key on one line into `GOOGLE_SERVICE_ACCOUNT_JSON` in
   `.env.functions` (`jq -c . key.json` prints it on one line).

## 2. Install Supabase

```sh
sudo mkdir -p /opt && cd /opt
git clone --depth 1 https://github.com/supabase/supabase supabase-src
cp -r supabase-src/docker /opt/supabase
cd /opt/supabase
cp .env.example .env
sh utils/generate-keys.sh --update-env      # new JWT secret, anon/service keys, passwords
```

Edit `/opt/supabase/.env`:

| Setting | Value |
| --- | --- |
| `SUPABASE_PUBLIC_URL` | `https://api.edms.<domain>` |
| `API_EXTERNAL_URL` | `https://api.edms.<domain>/auth/v1` |
| `SITE_URL` | `https://edms.<domain>` |
| `ADDITIONAL_REDIRECT_URLS` | `https://edms.<domain>/reset-password` |
| `DISABLE_SIGNUP` | `true` if admins create every account (new self-signups get the TRAINER role) |
| `ENABLE_PHONE_SIGNUP` | `false` |
| `SMTP_ADMIN_EMAIL`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SENDER_NAME` | Campus mail server or Google Workspace SMTP relay |
| `GOOGLE_ENABLED`, `GOOGLE_CLIENT_ID`, `GOOGLE_SECRET` | Only for the "Sign in with Google" button; also uncomment the `GOTRUE_EXTERNAL_GOOGLE_*` lines in `docker-compose.yml`. OAuth redirect URI: `https://api.edms.<domain>/auth/v1/callback` |

Then add this repo and the functions:

```sh
sudo git clone https://github.com/tonnyOnyango/nnp-edms /opt/nnp-edms
/opt/nnp-edms/deploy/sync-functions.sh /opt/supabase
nano /opt/supabase/.env.functions          # fill in the secrets
cd /opt/supabase && docker compose up -d
docker compose ps                          # wait until everything is healthy
```

## 3. Database

**Moving the live NNP data from Lovable Cloud:**

1. In Lovable, **Export project data** (backup arrives by email; it includes
   user password hashes, so staff keep their passwords).
2. Restore it with `psql` into the campus database, following
   [Restore a Platform Project to Self-Hosted](https://supabase.com/docs/guides/self-hosting/restore-from-platform).
3. `deploy/mark-migrations-applied.sh /opt/supabase`, then
   `docker compose exec -T db psql -U postgres < /opt/nnp-edms/deploy/seed-storage.sql`.
4. Copy storage files (signatures, templates, backups, older PDFs): Lovable's
   export leaves files out. Document PDFs on Google Drive need no copying.

**Brand-new install (another institution, or a test server):**

```sh
/opt/nnp-edms/deploy/apply-migrations.sh /opt/supabase
```

After either path, later schema changes made in Lovable are applied with the
same `apply-migrations.sh` (it skips files already applied;
`--list` shows what would run).

## 4. Frontend

On any machine with Node 20+:

```sh
cd nnp-edms
cat > .env.production.local <<'ENV'
VITE_SUPABASE_URL=https://api.edms.<domain>
VITE_SUPABASE_PUBLISHABLE_KEY=<ANON_KEY from /opt/supabase/.env>
VITE_SUPABASE_PROJECT_ID=self-hosted
VITE_AUTH_MODE=supabase
ENV
deploy/build-frontend.sh
rsync -av --delete dist/ user@webserver:/var/www/edms/
```

Optional: `VITE_IDLE_TIMEOUT_MINUTES` (default 30) signs a user out after that
many minutes with no keyboard, mouse, touch or scroll activity, with a warning
for the last minute. Set it to 0 to turn the idle sign-out off. Rebuild after
changing it.

Install `deploy/nginx-edms.conf` on the website server
(`/etc/nginx/sites-available/edms`, symlink into `sites-enabled`,
`nginx -t && systemctl reload nginx`).

## 5. HTTPS and public access

**Cloudflare Tunnel (recommended, no open ports):** follow the commands at the
top of `cloudflared-config.yml`. Studio (the admin dashboard) is served by the
same gateway behind `DASHBOARD_USERNAME` / `DASHBOARD_PASSWORD`; keep that
password strong, and prefer using Studio over an SSH tunnel
(`ssh -L 8000:localhost:8000 server`, then http://localhost:8000).

**Port forwarding instead:** forward 80/443 to a reverse proxy. Supabase ships
`docker-compose.caddy.yml` (automatic Let's Encrypt via `PROXY_DOMAIN`) for the
API host; use certbot with Nginx on the website server.

## 6. Scheduled jobs and backups

```sh
crontab -e      # paste deploy/crontab.example and fill in the keys
```

Copy `/var/backups/nnp-edms` off the server (for example with `rclone` to a
Google Drive folder). Test a restore once.

## 7. Smoke test

Sign in as each role and run: upload a document (it lands in Drive
`01 - PENDING`), approve it through to the archive (`02 - APPROVED - ARCHIVE`),
stamp, download, open a verification-pack link from a phone off campus, then
**Admin, Integration health**: the Drive check shows `drive_mode:
service_account`.

## Updating

```sh
cd /opt/nnp-edms && git pull
deploy/sync-functions.sh /opt/supabase && (cd /opt/supabase && docker compose up -d --force-recreate functions)
deploy/apply-migrations.sh /opt/supabase
deploy/build-frontend.sh && rsync -av --delete dist/ user@webserver:/var/www/edms/
```

Supabase itself is updated with its own `update.sh` (see Supabase's docs);
back up the database first.

## Settings reference (Edge Functions)

| Variable | Default when unset | Meaning |
| --- | --- | --- |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Lovable connector gateway | Service-account key; switches Drive to direct Google API calls |
| `GOOGLE_DRIVE_IMPERSONATE` | none | Workspace user to act as (domain-wide delegation only) |
| `DRIVE_ROOT_FOLDER_ID` | `0AOij6d_FfJPzUk9PVA` | EDMS Shared Drive / root folder |
| `DEMO_DRIVE_ROOT_FOLDER_ID` | `0AGZhMUN2ZEOSUk9PVA` | Shared Drive for the Demo department (demo accounts) |
| `AI_API_KEY` | Lovable AI gateway | Key for an OpenAI-compatible endpoint; empty = AI buttons off |
| `AI_GATEWAY_URL` | `https://api.openai.com/v1/chat/completions` | Chat-completions URL |
| `AI_MODEL` | model each function asks for | Model name at that endpoint |
| `CRON_SECRET` | check off | Required `x-cron-secret` header for `send-verifier-reminders` |
| `PUBLIC_SITE_URL` | empty | App address used in emailed links |
| `NNP_PUBLIC_FUNCTIONS` | set in `docker-compose.nnp.yml` | Functions the router lets through without a JWT |

Frontend: `VITE_AUTH_MODE=supabase` uses Supabase's own Google OAuth instead of
Lovable's sign-in bridge.

## Known gaps

- Verifier reminder emails call `send-transactional-email`, a Lovable-managed
  function that is not in this repo. On campus the reminders run but only log
  until an SMTP-based replacement is added.
- The `signatures` bucket is public (as on Lovable Cloud).
