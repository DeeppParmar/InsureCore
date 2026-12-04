#!/usr/bin/env bash
set -euo pipefail

BACKUP_FILE="${1:?Usage: ./scripts/restore.sh <backup.sql|backup.sql.enc>}"
TMP_SQL=""

cleanup() {
  if [ -n "$TMP_SQL" ] && [ -f "$TMP_SQL" ]; then
    rm -f "$TMP_SQL"
  fi
}
trap cleanup EXIT

INPUT_SQL="$BACKUP_FILE"
if [[ "$BACKUP_FILE" == *.enc ]]; then
  : "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE required to decrypt .enc backup}"
  TMP_SQL="$(mktemp)"
  openssl enc -d -aes-256-cbc -pbkdf2 -in "$BACKUP_FILE" -out "$TMP_SQL" -pass env:BACKUP_PASSPHRASE
  INPUT_SQL="$TMP_SQL"
fi

if [ -n "${DATABASE_URL:-}" ]; then
  psql "$DATABASE_URL" < "$INPUT_SQL"
else
  docker compose exec -T postgres psql -U postgres -d insurecore < "$INPUT_SQL"
fi

echo "Restore completed from $BACKUP_FILE"
