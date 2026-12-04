#!/usr/bin/env bash
set -euo pipefail

OUT_DIR="${1:-./backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
SQL_FILE="${OUT_DIR}/insurecore-${STAMP}.sql"
ENC_FILE="${SQL_FILE}.enc"

if [ -n "${DATABASE_URL:-}" ]; then
  pg_dump "$DATABASE_URL" > "$SQL_FILE"
else
  docker compose exec -T postgres pg_dump -U postgres insurecore > "$SQL_FILE"
fi

if [ -n "${BACKUP_PASSPHRASE:-}" ]; then
  openssl enc -aes-256-cbc -pbkdf2 -salt -in "$SQL_FILE" -out "$ENC_FILE" -pass env:BACKUP_PASSPHRASE
  rm -f "$SQL_FILE"
  echo "Encrypted backup created: $ENC_FILE"
else
  echo "Backup created (set BACKUP_PASSPHRASE to encrypt): $SQL_FILE"
fi
