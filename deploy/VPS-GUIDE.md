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

| Address | What | DNS |
|---|---|---|
| `https://lms.nyamirapoly.ac.ke` | Moodle (live) | A record at HostAfrica -> 191.215.44.237 |
| `https://adams.nyamirapoly.ac.ke` | ADAMS portal | A record at HostAfrica -> 191.215.44.237 **[to do]** |
| `https://adams-api.nyamirapoly.ac.ke` | ADAMS data service (Supabase API) | A record at HostAfrica -> 191.215.44.237 **[to do]** |
| `nyamirapoly.cloud` | Hostinger domain; to redirect to the ADAMS portal | hPanel |
| `http://127.0.0.1:8081` | Moodle test copy, reachable only from the VPS itself | none |

### Adding the DNS records at HostAfrica **[to do]**

1. Log in to the HostAfrica client area, open **Domains -> nyamirapoly.ac.ke -> Manage DNS** (or DNS Management / Zone Editor).
2. Add two records:

   | Type | Host / Name | Value / Points to | TTL |
   |---|---|---|---|
   | A | `adams` | `191.215.44.237` | 3600 (or the default) |
   | A | `adams-api` | `191.215.44.237` | 3600 (or the default) |

   Some panels want the full name (`adams.nyamirapoly.ac.ke.`); others only `adams`.
3. Save. Changes usually show within minutes, at most a few hours. Check from any computer:
   `nslookup adams.nyamirapoly.ac.ke` and `nslookup adams-api.nyamirapoly.ac.ke` must answer `191.215.44.237`.
4. Do not change the existing `lms` record.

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
| Live switch | `switch-moodle-to-fpm.sh` (in the backup folder): Apache event MPM; PHP for every site through PHP-FPM (`a2enconf php8.3-fpm`); MariaDB `innodb_buffer_pool_size = 1G` (`/etc/mysql/mariadb.conf.d/60-nnp-tuning.cnf`); Moodle services first (`/etc/systemd/system/{apache2,php8.3-fpm,mariadb}.service.d/60-moodle-first.conf`: out-of-memory protection, double CPU and disk share, memory reserved for MariaDB 1 GB and PHP-FPM 1.5 GB). Restarts Apache, PHP-FPM and MariaDB: a few seconds without Moodle. | **[ready]** |
| Undo | `rollback-moodle-tuning.sh` (same folder) puts Moodle back on `mod_php` and the old MariaDB setting. | ready if needed |

Run (as root on the VPS): `/root/adams-prep-backup-20261218-1421/switch-moodle-to-fpm.sh`

### Checking Moodle afterwards

- `curl -sI https://lms.nyamirapoly.ac.ke/login/index.php` -> `200`.
- Worker use: `curl -s http://127.0.0.1:8081/fpm-status` ("max children reached" should stay 0; if it grows during busy times, raise `pm.max_children` a little, memory allowing).
- Errors: `/var/log/apache2/nnp-moodle-error.log`, `/var/log/php8.3-fpm.log`.

## 4. ADAMS on the VPS (Moodle first) **[to do]**

Plan, in order; each line is filled in as it is done.

1. Docker Engine and the Compose plugin from Docker's own repository.
2. ADAMS backend in `/opt/supabase`, only the services ADAMS needs (database, auth, REST, storage, realtime, functions, API gateway); not Studio, the metadata service, image resizing or the pooler.
   - Every port bound to `127.0.0.1` only (Docker would otherwise open ports past the ufw firewall).
   - All ADAMS containers in a systemd slice `adams.slice`: `CPUWeight=25` (Moodle 200), `MemoryHigh=1.5G`, `MemoryMax=2G`, `IOWeight=25`; containers marked to be stopped first if memory runs out.
   - New secret keys, generated on the VPS.
3. Apache sites: `adams.nyamirapoly.ac.ke` (the built portal in `/var/www/adams`, single-page-app fallback) and `adams-api.nyamirapoly.ac.ke` (reverse proxy to `127.0.0.1:8000`, with websockets for live updates); Let's Encrypt certificates with certbot once the DNS records exist. `nyamirapoly.cloud` redirects to the portal.
4. Night-time jobs only: backups, Google Drive offload, daily summaries.
5. Exam mode: one command for Moodle exam windows that pauses ADAMS's background jobs and lowers its memory cap to 1 GB; ADAMS stays usable.
6. Daily check: warn the administrator when memory use at peak passes about 75% (time to move to KVM 4).
7. Moving the data from campus (planned separately, at a quiet time): database (accounts with their passwords, documents, assessments, settings), stored papers, and the functions' settings file (mail, Google Drive, AI keys), copied server to server.
8. Nightly encrypted backup of the ADAMS database and papers, pulled to the campus server.
9. Afterwards: Google sign-in redirect `https://adams-api.nyamirapoly.ac.ke/auth/v1/callback` in Google Cloud (if used); tell staff the new address; publishing updates from the campus server with one command.

## 5. Access

- From the campus server: `ssh -i ~/.ssh/adams_vps root@191.215.44.237` (key "ADAMS deploy from jitume-server", added in hPanel -> VPS -> Settings -> SSH keys). Remove it there to cut off access.
- The older key "NNP Moodle VPS" has a passphrase and needs someone at the desktop to unlock it.
