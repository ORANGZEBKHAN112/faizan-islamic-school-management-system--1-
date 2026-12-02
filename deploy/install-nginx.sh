#!/usr/bin/env bash
# Phase 5 — Nginx reverse proxy + optional Let's Encrypt SSL
#
# Safe to re-run during deploy. An existing vhost is left as-is so a live
# site (including certbot SSL edits) is never overwritten, and other sites
# such as /etc/nginx/sites-enabled/default are never removed.
#
# Replace the FISS vhost on purpose only:
#   FISS_NGINX_FORCE=1 bash deploy/install-nginx.sh your.domain.com
set -euo pipefail

DOMAIN="${1:-}"
APP_DIR="${FISS_APP_DIR:-/var/www/fiss-erp}"
FORCE="${FISS_NGINX_FORCE:-0}"

if [[ -z "$DOMAIN" ]]; then
  echo "Usage: bash deploy/install-nginx.sh your.domain.com"
  echo "Example: bash deploy/install-nginx.sh erp.faizan.edu.pk"
  echo "Re-running does not change an existing live Nginx site."
  echo "To replace the FISS vhost on purpose: FISS_NGINX_FORCE=1 bash deploy/install-nginx.sh your.domain.com"
  exit 1
fi

if [[ ! "$DOMAIN" =~ ^[A-Za-z0-9.-]+$ ]]; then
  echo "Invalid domain: $DOMAIN"
  exit 1
fi

CONF_SRC="$APP_DIR/deploy/nginx/fiss-erp.conf"
CONF_DST="/etc/nginx/sites-available/fiss-erp"
CONF_LINK="/etc/nginx/sites-enabled/fiss-erp"

if [[ ! -f "$CONF_SRC" ]]; then
  echo "Missing $CONF_SRC — run from deployed app directory"
  exit 1
fi

same_file() {
  local left="$1"
  local right="$2"
  [[ "$left" == "$right" ]] && return 0
  [[ "$(readlink -f "$left" 2>/dev/null || true)" == "$(readlink -f "$right" 2>/dev/null || true)" ]]
}

# True when some other vhost already lists this domain.
domain_owned_elsewhere() {
  local file resolved
  while IFS= read -r file; do
    [[ -z "$file" ]] && continue
    resolved="$(readlink -f "$file" 2>/dev/null || echo "$file")"
    if same_file "$resolved" "$CONF_DST" || same_file "$file" "$CONF_LINK"; then
      continue
    fi
    return 0
  done < <(sudo grep -RslF "$DOMAIN" /etc/nginx/sites-enabled /etc/nginx/sites-available /etc/nginx/conf.d 2>/dev/null || true)
  return 1
}

# FORCE may replace only this app's vhost. It must not add a second
# server_name for a domain another live site already owns.
if domain_owned_elsewhere; then
  echo "Domain $DOMAIN is already served by another Nginx site."
  echo "Live config was not changed, and Nginx was not reloaded."
  exit 0
fi

if [[ "$FORCE" != "1" ]] && { [[ -f "$CONF_DST" ]] || [[ -e "$CONF_LINK" ]]; }; then
  echo "Nginx site already present ($CONF_DST)."
  echo "Live config was not changed. SSL / certbot edits were kept. Nginx was not reloaded."
  echo "To replace it on purpose: FISS_NGINX_FORCE=1 bash deploy/install-nginx.sh $DOMAIN"
  exit 0
fi

STAMP=""
if [[ -f "$CONF_DST" ]]; then
  STAMP="$(date +%Y%m%d%H%M%S)"
  echo "==> Backing up existing site to ${CONF_DST}.bak.${STAMP}"
  sudo cp -a "$CONF_DST" "${CONF_DST}.bak.${STAMP}"
fi

echo "==> Installing Nginx site for $DOMAIN ..."
TMP="$(mktemp)"
sed "s/erp.example.com/${DOMAIN}/g" "$CONF_SRC" > "$TMP"
sudo cp "$TMP" "$CONF_DST"
rm -f "$TMP"
sudo chmod 644 "$CONF_DST"

# Enable only this app. Never delete sites-enabled/default or any other vhost.
if [[ ! -e "$CONF_LINK" ]]; then
  sudo ln -s "$CONF_DST" "$CONF_LINK"
fi

restore_previous() {
  if [[ -n "$STAMP" && -f "${CONF_DST}.bak.${STAMP}" ]]; then
    sudo cp -a "${CONF_DST}.bak.${STAMP}" "$CONF_DST"
  else
    sudo rm -f "$CONF_LINK" "$CONF_DST"
  fi
}

if ! sudo nginx -t; then
  echo "nginx -t failed. Restoring the previous config so the live site stays up."
  restore_previous
  sudo nginx -t || true
  exit 1
fi

sudo systemctl reload nginx
echo "==> HTTP proxy ready at http://${DOMAIN}"

# Certbot rewrites the vhost. Skip it when deploy is non-interactive, and
# never run it against a site we refused to replace.
if [[ ! -t 0 ]]; then
  echo "Non-interactive deploy: SSL step skipped so the live Nginx config stays untouched."
  echo "When you are ready: sudo certbot --nginx -d ${DOMAIN}"
  echo "Done. Users should open: https://${DOMAIN}/login"
  exit 0
fi

read -r -p "Run Let's Encrypt SSL now? [y/N] " SSL_CHOICE
if [[ "${SSL_CHOICE,,}" == "y" ]]; then
  sudo certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email || \
    sudo certbot --nginx -d "$DOMAIN"
  if ! sudo nginx -t; then
    echo "nginx -t failed after certbot. Restoring the previous FISS vhost."
    restore_previous
    sudo nginx -t && sudo systemctl reload nginx
    exit 1
  fi
  sudo systemctl reload nginx
  echo "HTTPS enabled at https://${DOMAIN}"
else
  echo "Skip SSL for now. Run later: sudo certbot --nginx -d ${DOMAIN}"
fi

echo "Done. Users should open: https://${DOMAIN}/login"
