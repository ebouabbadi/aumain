#!/usr/bin/env bash
# Daily copy of InstaAuto data (automations, accounts, tokens). Keeps 14 days.
set -euo pipefail
DEST=/home/ubuntu/backups/instaauto
mkdir -p "$DEST"
sudo cp /home/ubuntu/instaauto/data/db.json "$DEST/db-$(date -u +%Y%m%d).json"
sudo chown ubuntu:ubuntu "$DEST"/db-*.json && chmod 600 "$DEST"/db-*.json
find "$DEST" -name "db-*.json" -mtime +14 -delete
echo "$(date -u +%FT%TZ) ok $(ls "$DEST" | wc -l) files"
