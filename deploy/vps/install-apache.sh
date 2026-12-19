#!/bin/sh
# Publish ADAMS through the Apache that already serves Moodle, with
# Let's Encrypt certificates. Safe to re-run. Run as root on the server:
#
#   sh install-apache.sh ADAMS_HOST API_HOST [EXTRA_HOST ...]
#   sh install-apache.sh adams.nyamirapoly.cloud adams-api.nyamirapoly.cloud nyamirapoly.cloud www.nyamirapoly.cloud
#
# All names must already point to this server in DNS. Apache is reloaded
# gracefully: Moodle keeps serving throughout.
set -eu
[ $# -ge 2 ] || { sed -n 2,9p "$0"; exit 1; }
HERE="$(cd "$(dirname "$0")" && pwd)"
ADAMS_HOST=$1; API_HOST=$2; shift 2; EXTRA="$*"; EXTRA_FIRST="${1:-}"
SITES=/etc/apache2/sites-available

fill() {
  sed -e "s/ADAMS_HOST/$ADAMS_HOST/g" -e "s/API_HOST/$API_HOST/g" \
      -e "s/EXTRA_HOSTS/$EXTRA/g" -e "s/EXTRA_FIRST/$EXTRA_FIRST/g" \
      -e "s/CERT_NAME/$ADAMS_HOST/g" "$1"
}

a2enmod -q proxy proxy_http proxy_wstunnel headers rewrite ssl
mkdir -p /var/www/letsencrypt /var/www/adams
[ -e /var/www/adams/index.html ] || echo '<!doctype html><title>ADAMS</title><p>ADAMS is being set up.</p>' > /var/www/adams/index.html

# 1. Port 80: certificate checks and the redirect to HTTPS.
fill "$HERE/apache-adams-http.conf" | sed 's/ServerAlias \(.*\) $/ServerAlias \1/' > $SITES/zz-adams-http.conf
a2ensite -q zz-adams-http
apache2ctl configtest
systemctl reload apache2

# 2. One certificate for every name.
DOMAINS="-d $ADAMS_HOST -d $API_HOST"
for h in $EXTRA; do DOMAINS="$DOMAINS -d $h"; done
# shellcheck disable=SC2086
certbot certonly --webroot -w /var/www/letsencrypt --cert-name "$ADAMS_HOST" $DOMAINS \
  --non-interactive --agree-tos --keep-until-expiring --expand \
  --deploy-hook "systemctl reload apache2"

# 3. The HTTPS sites.
if [ -n "$EXTRA" ]; then
  fill "$HERE/apache-adams-https.conf" > $SITES/zz-adams-https.conf
else
  fill "$HERE/apache-adams-https.conf" | sed '/# EXTRA-BEGIN/,/# EXTRA-END/d' > $SITES/zz-adams-https.conf
fi
a2ensite -q zz-adams-https
apache2ctl configtest
systemctl reload apache2

for u in "https://$ADAMS_HOST/" "https://$API_HOST/auth/v1/health"; do
  curl -s -o /dev/null -w "$u -> %{http_code}\n" "$u"
done
