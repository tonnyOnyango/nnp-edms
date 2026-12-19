# ADAMS on the Hostinger VPS, next to Moodle

Technical guide for running ADAMS (Academic Documents and Assessment
Management System) on the Polytechnic's Hostinger VPS, which also runs the
Moodle LMS. Moodle comes first: ADAMS is installed so that it gives way to
Moodle whenever both are busy.

Status of each step is marked **[done]**, **[ready]** (prepared, waiting for
approval) or **[to do]**.

## 1. The servers

| | Campus server | Hostinger VPS |
|---|---|---|
| Name | jitume-server (10.1.14.198, campus network only) | KVM 2, hPanel VPS 2041663, IP 191.215.44.237 |
| Size | | 2 CPU cores, 8 GB memory, 100 GB disk, 8 TB bandwidth; renews 2027-10-07 |
| OS | Ubuntu | Ubuntu 24.04 LTS |
| Runs | ADAMS (until the move), then the test copy and backups | Moodle (live and test copy) and ADAMS |

### Addresses

ADAMS needs two web addresses on the VPS: one for the portal and one for its
data service (the Supabase API). They can come from the institution's own
domain (option A) or from a separate domain (option B). Both are described
below so the guide also serves other institutions.

**In use at Nyamira (from 19 Dec 2026): option B, `nyamirapoly.cloud`.**
The HostAfrica cPanel for `nyamirapoly.ac.ke` could not be reached (its
password kept being reset), so ADAMS starts on the Hostinger domain. Moving
to option A later is described at the end of this section.

| Address | What | DNS |
|---|---|---|
| `https://lms.nyamirapoly.ac.ke` | Moodle (live) | A record at HostAfrica -> 191.215.44.237 |
| `https://adams.nyamirapoly.cloud` | ADAMS portal | A record in hPanel -> 191.215.44.237 **[done 19 Dec 2026]** |
| `https://adams-api.nyamirapoly.cloud` | ADAMS data service (Supabase API) | A record in hPanel -> 191.215.44.237 **[done 19 Dec 2026]** |
| `nyamirapoly.cloud`, `www.nyamirapoly.cloud` | redirect to the ADAMS portal | already point to 191.215.44.237 |
| `http://127.0.0.1:8081` | Moodle test copy, reachable only from the VPS itself | none |

The names follow one pattern, `adams.<domain>` and `adams-api.<domain>`, so
changing the domain later touches only the DNS, the certificates and the
portal's settings, not the data.

#### Option A: the institution's own domain (e.g. `adams.nyamirapoly.ac.ke`)

Best for staff: the address carries the institution's name. It needs access
to whoever runs that domain's DNS. Find out who with
`nslookup -type=NS <domain>` (for `nyamirapoly.ac.ke` the answer is
`ns1/ns2.host-ww.net`, i.e. HostAfrica, managed in its cPanel).

In cPanel:

1. **Domains -> Zone Editor**, then **Manage** on the domain's line (not the
   "+ A Record" shortcut, which hides the TTL).
2. **+ Add Record**, twice:

   | Name | TTL | Type | Record |
   |---|---|---|---|
   | `adams` | 3600 | A | the VPS IP (`191.215.44.237`) |
   | `adams-api` | 3600 | A | the VPS IP |

   If cPanel adds the domain itself, type only `adams`; the saved name must
   read `adams.<domain>.`, not the domain twice. Leave any proxy switch off.
3. Leave existing records (such as `lms`) alone.

At other DNS hosts the screen is usually **Manage DNS** or **DNS
Management**: Type A, Host `adams` / `adams-api`, Points to the VPS IP.

#### Option B: a separate domain (e.g. `nyamirapoly.cloud`)

For when the institution's DNS cannot be reached, or to test before going
live. Hostinger gives one free domain with the VPS plan (claimed in hPanel ->
Domains); any bought domain works the same.

In hPanel:

1. **Domains -> nyamirapoly.cloud -> DNS / Nameservers** (the domain must use
   Hostinger's name servers, `*.dns-parking.com`; it does by default).
2. **Add record**, twice:

   | Type | Name | Points to | TTL |
   |---|---|---|---|
   | A | `adams` | `191.215.44.237` | 3600 (or the default) |
   | A | `adams-api` | `191.215.44.237` | 3600 (or the default) |

3. Leave the existing records alone (the bare domain and `www` already point
   to the VPS; the MX record is for mail).

#### Checking either option

Changes usually show within minutes, at most a few hours. From any computer:
`nslookup adams.<domain>` and `nslookup adams-api.<domain>` must answer the
VPS IP. Only then can the certificates (step 3 of section 4) be issued.

#### Moving from option B to option A later

1. Add the two option A records.
2. On the VPS: add the new names to the two Apache sites and run certbot for them.
3. Change the site address and allowed redirects in the backend's settings (`SITE_URL`, `API_EXTERNAL_URL`, `ADDITIONAL_REDIRECT_URLS`) and restart the auth service.
4. Rebuild the portal with the new API address and copy it to `/var/www/adams`.
5. Google sign-in (if used): add the new callback address in Google Cloud.
6. Keep the old addresses redirecting to the new ones for a term.

## 2. What was on the VPS before (18 Dec 2026)

- Apache 2.4 (prefork MPM, PHP 8.3 as `mod_php`, up to 150 PHP processes), MariaDB 11.4, PHP 8.3, certbot, ufw firewall (22, 80, 443 open), Monarx malware scanner.
- Moodle live: `/srv/nnp-moodle` (code `moodle/`, data `moodledata/`), database `moodle`, site `/etc/apache2/sites-available/nnp-moodle.conf`, cron `/etc/cron.d/nnp-moodle` (every minute).
- Moodle test copy: `/srv/nnp-moodle-test`, database `moodle_test`, Apache site on `127.0.0.1:8081`.
- An old Moodle backup: `/srv/nnp-moodle-backup-20261008-122735` (1.2 GB).
- Measured: memory used at peak over 4 weeks about 520 MB; CPU at least 89% idle; disk 9 GB used, 87 GB free; 30 Moodle users; no swap.

**Risk found:** 150 `mod_php` processes at 60-130 MB each could need 9-19 GB when many students arrive at once (an online quiz), more than the 8 GB the VPS has, with or without ADAMS. Hence the Moodle tuning below.

## 3. Moodle tuning (before ADAMS)

Backup of all settings first: `/root/adams-prep-backup-20261218-1421/etc-before-tuning.tar.gz`
(Apache, PHP, MariaDB, cron, firewall, fstab, sysctl) and the package list. **[done]**

| Step | What | Status |
|---|---|---|
| Swap | 2 GB `/swapfile` (in `/etc/fstab`), `vm.swappiness=10`, `vm.vfs_cache_pressure=50` in `/etc/sysctl.d/60-adams-swap.conf`. A memory spike now slows the server instead of killing processes. | **[done]** |
| PHP-FPM | `php8.3-fpm` installed (same version as before, nothing else upgraded). Same modules and settings as Apache's PHP: `phpenmod -v 8.3 -s fpm nnp-moodle session-upload-hardening monarxprotect` (256 MB per request, 5000 input vars, 100 MB uploads, OPcache, Africa/Nairobi, Monarx). | **[done]** |
| Worker pool | `/etc/php/8.3/fpm/pool.d/www.conf` (original kept as `/root/www.conf.dist`): `pm = dynamic`, `pm.max_children = 32`, `start 6`, `spare 4-10`, `pm.max_requests = 500`, `request_terminate_timeout = 310`, status page `/fpm-status` (local only). Extra visitors wait a moment in a queue instead of exhausting memory. | **[done]** |
| Test copy | Moodle test copy switched to PHP-FPM; status page at `http://127.0.0.1:8081/fpm-status`. Load test: 600 requests, 60 at a time, 0 failed, about 108 pages/s, slowest 0.7 s, memory stayed about 1 GB, at most 13 of 32 workers busy. | **[done]** |
| Live switch | `switch-moodle-to-fpm.sh` (in the backup folder): Apache event MPM; PHP for every site through PHP-FPM (`a2enconf php8.3-fpm`); MariaDB `innodb_buffer_pool_size = 1G` (`/etc/mysql/mariadb.conf.d/60-nnp-tuning.cnf`); Moodle services first (`/etc/systemd/system/{apache2,php8.3-fpm,mariadb}.service.d/60-moodle-first.conf`: out-of-memory protection, double CPU and disk share, memory reserved for MariaDB 1 GB and PHP-FPM 1.5 GB). Restarts Apache, PHP-FPM and MariaDB: a few seconds without Moodle. Run on 19 Dec 2026 10:43 UTC: login page 200 (0.04-0.09 s afterwards), MariaDB buffer 1024 MB, Moodle cron running every minute, no errors in the logs, memory in use 773 MB. | **[done]** |
| Undo | `rollback-moodle-tuning.sh` (same folder) puts Moodle back on `mod_php` and the old MariaDB setting. | ready if needed |

For another server, run (as root): `/root/adams-prep-backup-20261218-1421/switch-moodle-to-fpm.sh`; it ends by checking the login page.

### Checking Moodle afterwards

- `curl -sI https://lms.nyamirapoly.ac.ke/login/index.php` -> `200`.
- Worker use: `curl -s http://127.0.0.1:8081/fpm-status` ("max children reached" should stay 0; if it grows during busy times, raise `pm.max_children` a little, memory allowing).
- Errors: `/var/log/apache2/nnp-moodle-error.log`, `/var/log/php8.3-fpm.log`.

## 4. ADAMS on the VPS (Moodle first)

Installed 19 Dec 2026 with the code at commit `6e2d40e`. Files for this
setup are in `deploy/vps/` (reusable for another institution: only the names
change). Steps 1-6 are **[done]**; 7-9 are **[to do]**.

### What runs where

| Part | Where | Notes |
|---|---|---|
| Portal (React build) | `/var/www/adams`, Apache site `zz-adams-https.conf` | `https://adams.nyamirapoly.cloud` |
| Data service (Supabase gateway) | Docker, `127.0.0.1:8000` only, Apache proxies `https://adams-api.nyamirapoly.cloud` | only `/auth /rest /storage /functions /realtime` `/v1/` are published; Studio is not |
| Backend services | `/opt/supabase` (Docker Compose): db, auth, rest, realtime, storage, functions, api-gw | same versions as campus (`self-hosted/v0.8.6`) |
| Secrets | `/opt/supabase/.env` and `/opt/supabase/.env.functions` (root only, mode 600) | generated on the VPS; never in git |
| Code copy | `/opt/nnp-edms` (a plain copy of the git branch, no `.git`; version in `.adams-version`) | used for migrations, functions and the scripts below |
| Stored papers and signatures | `/opt/supabase/volumes/storage` | stays on the server (papers are sensitive) |
| Database files | `/opt/supabase/volumes/db/data` | |
| Backups | `/var/backups/nightly` (one night, root only); history on the campus server | section 5 |

### Steps

1. **Docker** from Docker's own repository (`docker-ce`, Compose plugin;
   Docker 29.10, Compose 5.8). `/etc/docker/daemon.json`: container logs
   capped at 3 x 10 MB, `live-restore` (containers keep running while Docker
   itself restarts). **[done]**
2. **The ADAMS slice** `/etc/systemd/system/adams.slice`: `CPUWeight=25`
   (Moodle's services 200), `IOWeight=25`, `MemoryHigh=1536M` (slowed down
   above), `MemoryMax=2G` (never more), `MemorySwapMax=512M`. **[done]**
3. **Backend** in `/opt/supabase`. **[done]**
   - The Supabase Docker files were copied from the campus server without
     `.env`, `.env.functions`, database files, stored files or functions.
   - `.env` from `.env.example` with new keys
     (`sh utils/generate-keys.sh --update-env`), then:
     `SUPABASE_PUBLIC_URL=https://adams-api.<domain>`,
     `API_EXTERNAL_URL=https://adams-api.<domain>/auth/v1`,
     `SITE_URL=https://adams.<domain>`,
     `ADDITIONAL_REDIRECT_URLS=https://adams.<domain>/**`,
     `DISABLE_SIGNUP=true`, phone and anonymous sign-up off,
     `FUNCTIONS_MEMORY_LIMIT=768m`,
     `COMPOSE_FILE=docker-compose.yml:docker-compose.nnp.yml:docker-compose.vps.yml`.
   - `deploy/vps/docker-compose.vps.yml` (copied next to `docker-compose.yml`):
     leaves out Studio, its metadata service, image resizing and the pooler;
     puts every container in `adams.slice`; marks them to be stopped before
     Moodle if memory runs out (database last); publishes only the gateway,
     on `127.0.0.1:8000`; database sized for about 1 GB in total
     (`shared_buffers=256MB`, 60 connections).
   - Functions: the router (`volumes/functions/main`) copied from campus,
     then `deploy/sync-functions.sh /opt/supabase`. `.env.functions` has
     `PUBLIC_SITE_URL` and a new `CRON_SECRET`; mail, Google Drive and AI
     settings come with the data copy (step 7).
   - `docker compose up -d`: all 7 services healthy, about 600 MB in use.
   - Tables from the migrations (`deploy/apply-migrations.sh /opt/supabase`):
     52 tables and 6 storage buckets, the same as campus. This empty
     database is replaced in step 7.
4. **Apache sites and certificates**:
   `sh deploy/vps/install-apache.sh adams.nyamirapoly.cloud adams-api.nyamirapoly.cloud nyamirapoly.cloud www.nyamirapoly.cloud`
   **[done]**
   - Enables `proxy proxy_http proxy_wstunnel headers rewrite ssl`.
   - `zz-adams-http.conf` (port 80): certificate checks from
     `/var/www/letsencrypt`, everything else to HTTPS.
   - One Let's Encrypt certificate for the four names (`certbot certonly
     --webroot`, renews by itself; Apache reloads after renewal). Expires
     2027-03-19 and renews about 30 days before.
   - `zz-adams-https.conf`: portal, data service, and the bare domain and
     `www` redirecting to the portal.
   - The names start with `zz-` so Moodle stays Apache's default site.
   - Apache is reloaded gracefully: Moodle keeps serving.
   - Checked: portal 200, data service 200, live updates (websocket) 101,
     `/` on the data service 404, redirects 301, Moodle 200.
5. **Portal**: built on the campus server with `deploy/vps/publish-vps.sh`
   (reads the VPS's public key over SSH, builds into `dist-vps/`, copies to
   `/var/www/adams`). The campus build is untouched. Login page checked at
   phone and laptop widths, no errors. **[done]**
6. **Moodle-first tools** **[done]**
   - `adams-mode exam | normal | status` (`/usr/local/sbin`, from
     `deploy/vps/adams-mode.sh`). Exam mode: ADAMS limited to 1 GB and a
     tenth of Moodle's CPU share; reminders and Drive offload skipped.
     ADAMS stays usable. Turn it on before a Moodle exam window, off after.
   - `adams-jobs` (`deploy/vps/adams-jobs.sh`) and `/etc/cron.d/adams`
     (`deploy/vps/cron.d-adams`); keys are read at run time, the cron file
     holds none:

     | Job | When |
     |---|---|
     | Queued ADAMS emails | every 5 minutes |
     | Verifier reminders | 08:00-17:00 hourly, weekdays (skipped in exam mode) |
     | Morning summary email | 06:30 weekdays |
     | Google Drive offload | 01:30 (skipped in exam mode) |
     | Backups | see section 5 (dumps 01:00, pulled to campus 02:00) |
     | Memory sample | every 5 minutes, `/var/log/adams/memory.log` |
     | Memory report | in the 06:00 morning summary of `server-watch` (section 5) |

     Times are the server's clock (UTC): add 3 hours for Nairobi time.
7. **Moving the data from campus** **[done 19 Dec 2026, 11:19 UTC]**
   - Campus paused for 30 seconds by stopping only its API gateway
     (`docker stop supabase-envoy`, then `docker start`).
   - Database: data only, from schemas `public`, `auth` (accounts with their
     passwords) and `storage`; the two migration-tracking tables left out
     (identical versions on both servers):
     `pg_dump -U supabase_admin --data-only --schema=public --schema=auth --schema=storage --exclude-table=auth.schema_migrations --exclude-table=storage.migrations`,
     piped over SSH. Loaded on the VPS as `supabase_admin` in one
     transaction: `SET session_replication_role = replica`, `TRUNCATE` every
     table in the three schemas (except the two tracking tables), load,
     commit. A dry run with `ROLLBACK` came first.
   - Checked: all 91 tables have the same row count on both (1,975 rows).
   - Stored papers and signatures: campus `volumes/storage` copied with tar
     (18 files); all 17 stored objects open through the VPS storage service.
   - Settings: Google Drive, AI and mail values taken from the running campus
     containers and written into the VPS's `.env.functions` and `.env`
     through a pipe, never displayed; then `docker compose up -d
     --force-recreate auth functions`. Compared afterwards by hash: identical.
     Previous VPS files kept as `/root/env.before-copy` and
     `/root/env.functions.before-copy`.
   - Mail checked from the VPS: TLS connection to the mail server on port 587
     accepted. Google Drive: press **Check Drive** in System settings as a
     real administrator (demo accounts may not).
   - Self sign-up turned on: `DISABLE_SIGNUP=false` in `.env`, auth recreated.
   - Demo accounts sign in with their campus passwords.
   - **From now on campus and VPS are two separate copies**: what is done on
     one does not appear on the other.
   - **The VPS is a test copy until the switch-over**: `/etc/adams/testing`
     makes `adams-jobs` skip reminders, the morning summary and Drive
     offload (campus still runs them), so nobody gets emails twice and files
     are not uploaded twice.

   **Switch-over: done 19 Dec 2026** (campus jobs moved to `/root/nnp-edms.cron.off`,
   no recopy needed, `/etc/adams/testing` removed). Steps, for reference:
   1. On campus: `sudo mv /etc/cron.d/nnp-edms /root/nnp-edms.cron.off`
      (stops campus reminders, summaries, offload and backups).
   2. If campus was used after 19 Dec 11:19 UTC and that work must be kept:
      repeat the copy above (campus paused, about 1 minute).
   3. On the VPS: `rm /etc/adams/testing`.
   4. Tell staff the address; campus stays as a test copy (or is stopped:
      `cd /opt/supabase && sudo docker compose stop`).

   **How staff get accounts (decided 19 Dec 2026): email sign-up with
   approval.** The sign-up form asks for name, email, PF number, department
   and (where the department has sections) section. The person clicks the
   activation link in the email, then their HOD or the system administrator
   approves the account. "Continue with Google" is off: staff signed in to
   several Google accounts in Chrome would end up with duplicate accounts.
   It can be turned on for another institution by building with
   `VITE_GOOGLE_SIGNIN=true` and enabling Google in Supabase's `.env`.
   The approval list warns when a new account has the same PF number or
   name as an existing one. Activation and password emails are limited to
   200 an hour (`GOTRUE_RATE_LIMIT_EMAIL_SENT` in `docker-compose.vps.yml`).
8. **Backup off the VPS** **[done]**: pulled to the campus server every night (section 5).
9. **Afterwards** **[to do]**: tell staff the new address. (Google sign-in
   is off; if it is ever turned on, its redirect is
   `https://adams-api.<domain>/auth/v1/callback` in Google Cloud.)

### Publishing a new version (both copies)

From 19 Dec 2026 the online VPS is the live ADAMS (real data) and the
campus server is the development and test copy. There is one code branch
(`campus`); both copies always run the same code, each with its own data.

1. Make and check the change on campus (the test copy), commit, `git push`.
2. `deploy/release.sh` (on campus, in `/opt/nnp-edms`):
   - online: backs up the database, copies the code, applies new
     migrations, updates the functions if they changed, publishes the portal;
   - campus: publishes the portal and prints the three `sudo` commands to
     run when the release has database or function changes.
   `--vps` or `--campus` releases to one copy only.
3. The version running online is in `/opt/nnp-edms/.adams-version` on the VPS.

Data never moves by itself between the copies. To refresh the campus test
copy with live data, repeat the copy in step 7 the other way round.

### Useful commands (VPS, as root)

- State: `cd /opt/supabase && docker compose ps`; memory per part:
  `systemctl status adams.slice`, `docker stats --no-stream`.
- Logs: `docker compose logs --tail 50 <service>`; Apache
  `/var/log/apache2/adams_error.log`, `adams_api_error.log`.
- Stop ADAMS completely (Moodle unaffected): `cd /opt/supabase && docker compose stop`;
  start: `docker compose up -d`.
- Database or Studio from a computer: SSH tunnel
  (`ssh -L 8000:127.0.0.1:8000 root@<vps>`), nothing is published.

### Another institution

Same steps with its names. In short: DNS (section 1), Moodle tuning if
Moodle shares the server (section 3), then 1-6 above with
`install-apache.sh <portal> <api> [other names]` and
`VPS=... API_URL=... SITE_URL=... deploy/vps/publish-vps.sh`.

## 5. Backups, monitoring and capacity

### Backups (set up 19 Dec 2026)

Three layers; the VPS disk holds only one night of dumps.

| Layer | What | Where | Kept |
|---|---|---|---|
| Hostinger | Whole server (Moodle and ADAMS together), weekly on Thursdays about 03:36, about 9 GB | Hostinger, outside the server (hPanel -> VPS -> Backups & Monitoring -> Snapshots & Backups) | last 2; restore replaces the whole server (about 33 min) |
| Nightly dumps | Moodle database, ADAMS data and table definitions, settings of both (contains secrets) | VPS `/var/backups/nightly` | one night |
| Campus copy | The dumps plus Moodle's uploaded files (`moodledata`, without caches) and ADAMS's stored papers | campus server `~/server-backups/vps/snapshots/<date>` | 14 days, Sundays for 8 weeks, 1st of the month for 12 months |

- **01:00 Nairobi, VPS**: `server-dumps` (`deploy/vps/server-dumps.sh`,
  `/etc/cron.d/server-backups`), lowest priority, about 2 seconds.
  `adams-jobs backup` (also run by `deploy/release.sh`) runs the same.
- **02:00 Nairobi, campus**: `deploy/backup-pull.sh` (crontab of the server
  user). Only new or changed files travel; unchanged files are stored once
  (hard links), so each further night adds about 20 MB. First copy 159 MB.
  `deploy/backup-pull.sh --status` lists the copies.
- **Access**: the campus key `~/.ssh/server_backup_pull` may only *read*
  `/srv/backup-export` on the VPS (`rrsync -ro` in root's `authorized_keys`;
  read-only bind mounts of the three folders in `/etc/fstab`). It cannot run
  commands, write, or read anything else (all three tested). The VPS never
  connects to campus.
- **Restore tested 19 Dec 2026**: Moodle's dump into an empty MariaDB 11.4
  (510 tables, 30 users, 7 courses); ADAMS's data dump with
  `deploy/vps/restore-adams-data.sql` (91 tables, identical row counts to
  the live VPS; tested on the campus test copy inside a rolled-back
  transaction).

Restoring:
- Moodle: `gunzip -c moodle.sql.gz | mariadb moodle`; files: copy the
  snapshot's `moodledata/` back to `/srv/nnp-moodle/moodledata` (owner
  `www-data`).
- ADAMS: on an install with its tables (section 4, steps 1-3), unzip
  `adams-data.sql.gz`, `docker cp` it to `/tmp/adams-restore/` in the db
  container, run `restore-adams-data.sql` as `supabase_admin`; copy the
  snapshot's `adams-storage/` to `/opt/supabase/volumes/storage`; settings
  from `server-settings.tar.gz`.

Automatic security updates now run at **02:00 Nairobi** (they used to run at
about 09:30 and restarted the web server during classes):
`/etc/systemd/system/apt-daily-upgrade.timer.d/60-night.conf`.

### Monitoring and alerts

`server-watch` (`deploy/vps/server-watch.sh`, `/etc/cron.d/server-watch`)
checks every 5 minutes (0.6 s) and emails the addresses in
`/etc/adams/alert-to` when a problem starts and when it is resolved, plus
a summary every morning at 06:00 Nairobi. Mail goes out through the ADAMS
mailbox. `server-watch status` shows the current state; `server-watch test`
sends a test email. Recipients at Nyamira: `sysadmin@nyamirapoly.ac.ke`
(the role's mailbox) and the Hostinger account holder's address as a backup
channel on another mail system. The name shown in the emails is in
`/etc/adams/server-name` ("Nyamira VPS (Moodle + ADAMS)"); the server's
own hostname is left as Hostinger set it.

| Check | Alert when |
|---|---|
| Memory | 85% for 10 minutes, or 93% |
| Swap | over 512 MB for 10 minutes |
| Disk | 70% (warning), 85% |
| Load | 3.0 on the 2 cores for 10 minutes |
| ADAMS memory | near its 2 GB cap for 10 minutes |
| Moodle | login page not answering, or slower than 5 s, twice in a row |
| ADAMS | portal or data service not answering, twice in a row |
| Services | Apache, PHP-FPM, MariaDB or Docker stopped; an ADAMS part unhealthy |
| Moodle workers | all 32 PHP workers busy (visitors queued) |
| Out of memory | the kernel stopped a process |
| Certificates | under 14 days left (renewal failing) |
| Backups | dumps older than 26 h; campus has not collected for 30 h |

Hostinger's own graphs: hPanel -> VPS -> Backups & Monitoring -> Server Usage.

### Capacity (measured 19 Dec 2026)

Load test on the live server: 100 simultaneous users each repeating ADAMS
requests with no pause (a signed-in trainer reading 50 documents, then 30
notifications), 12,000 requests:

- 270-365 requests a second, **no failures**; half answered within 0.25 s.
- **Moodle during the test**: login page median 0.067 s, slowest 0.107 s
  (0.04-0.10 s before): the Moodle-first limits hold.
- ADAMS memory peaked at 820 MB of its 2 GB cap; 6.1 GB of memory stayed
  free.

100 trainers actually using ADAMS make roughly 30-100 requests a second at
the busiest (a click every 10-30 s, a few requests per page), so the server
has about 3-10 times that headroom. Uploads are limited by the users'
internet connection rather than by the server. Trainers do not need to
upload at night; during Moodle exam windows use `adams-mode exam`. Watch the
morning summaries: if memory peaks pass 75% or "all workers busy" appears
often once Moodle is in full use, move to KVM 4 (hPanel upgrade, same server).

## 6. Access

- From the campus server: `ssh -i ~/.ssh/adams_vps root@191.215.44.237` (key "ADAMS deploy from jitume-server", added in hPanel -> VPS -> Settings -> SSH keys). Remove it there to cut off access.
- The older key "NNP Moodle VPS" has a passphrase and needs someone at the desktop to unlock it.
