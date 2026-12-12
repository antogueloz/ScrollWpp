#!/data/data/com.termux/files/usr/bin/bash
# shellcheck disable=SC2016 # Los bloques Node usan plantillas JavaScript intencionales.
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$APP_DIR"

if [ -f "$APP_DIR/.env" ]; then
  while IFS= read -r env_line || [ -n "$env_line" ]; do
    env_line="${env_line%$'\r'}"
    case "$env_line" in
      ''|'#'*) continue ;;
      *=*) ;;
      *) continue ;;
    esac
    env_key="${env_line%%=*}"
    env_value="${env_line#*=}"
    case "$env_key" in
      ''|*[!A-Za-z0-9_]*) continue ;;
    esac
    export "$env_key=$env_value"
  done < "$APP_DIR/.env"
fi

PORT="${PORT:-8085}"
OPENWA_PORT="${OPENWA_PORT:-2785}"
PUBLIC_ORIGIN="${WEB_ORIGIN:-https://scrollwpp.acochoba.com}"
PUBLIC_ORIGIN="${PUBLIC_ORIGIN%/}"
BRIDGE_STATUS_URL="${PUBLIC_ORIGIN}/_bridge/status"
SQLITE_PATH="${SQLITE_PATH:-./data/plataforma.db}"
case "$SQLITE_PATH" in
  /*) DB_PATH="$SQLITE_PATH" ;;
  *) DB_PATH="$APP_DIR/${SQLITE_PATH#./}" ;;
esac

echo "=== ARM Scroll / Termux ==="
echo "Versión local: v$(cat "$APP_DIR/VERSION" 2>/dev/null || echo '1.0.0')"
echo "Datos:         $APP_DIR/data"
echo "Base SQLite:   $DB_PATH"
if [ -f "$DB_PATH" ]; then
  ls -lh "$DB_PATH" 2>/dev/null || true
  node -e '
    const fs = require("node:fs");
    const { DatabaseSync } = require("node:sqlite");
    const file = process.argv[1];
    if (!fs.existsSync(file)) process.exit(0);
    try {
      const db = new DatabaseSync(file, { readOnly: true });
      const tenants = Number(db.prepare("SELECT COUNT(*) AS count FROM tenants").get()?.count || 0);
      const customers = Number(db.prepare("SELECT COUNT(*) AS count FROM customers").get()?.count || 0);
      const reservations = Number(db.prepare("SELECT COUNT(*) AS count FROM reservations").get()?.count || 0);
      console.log(`Contenido:     ${tenants} empresa(s), ${customers} cliente(s), ${reservations} reserva(s)`);
      db.close();
    } catch (err) {
      console.log(`No se pudo inspeccionar la base: ${err.message}`);
    }
  ' "$DB_PATH" || true
else
  echo "La base todavía no existe (se creará en el primer arranque)."
fi
echo

echo "=== Procesos PM2 ==="
pm2 status 2>/dev/null || echo "PM2 no está disponible."
echo

echo "=== Salud local ==="
node -e '
  const port = process.argv[1];
  fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(5000) })
    .then(async (res) => {
      const body = await res.text();
      console.log(res.ok ? `Backend local OK (${res.status}): ${body}` : `Backend local ERROR (${res.status}): ${body}`);
      process.exit(res.ok ? 0 : 1);
    })
    .catch((err) => {
      console.log(`Backend local sin respuesta: ${err.message}`);
      process.exit(1);
    });
' "$PORT" || true
echo

echo "=== OpenWA / WhatsApp ==="
node -e '
  const port = process.argv[1];
  fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(5000) })
    .then(async (res) => {
      const body = await res.text();
      console.log(res.ok ? `OpenWA local OK (${res.status}): ${body}` : `OpenWA local ERROR (${res.status}): ${body}`);
      process.exit(res.ok ? 0 : 1);
    })
    .catch((err) => {
      console.log(`OpenWA local sin respuesta: ${err.message}`);
      process.exit(1);
    });
' "$OPENWA_PORT" || true
echo

echo "=== Enlace público ==="
node -e '
  const url = process.argv[1];
  fetch(url, { signal: AbortSignal.timeout(10000) })
    .then(async (res) => {
      const body = await res.text();
      console.log(res.ok ? `Puente OK (${res.status}): ${body}` : `Puente ERROR (${res.status}): ${body}`);
      process.exit(res.ok ? 0 : 1);
    })
    .catch((err) => {
      console.log(`No se pudo consultar el puente: ${err.message}`);
      process.exit(1);
    });
' "$BRIDGE_STATUS_URL" || true

node -e '
  const origin = process.argv[1].replace(/\/$/, "");
  fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(10000) })
    .then(async (res) => {
      const body = await res.text();
      console.log(res.ok ? `Sitio público OK (${res.status}): ${body}` : `Sitio público ERROR (${res.status}): ${body}`);
      process.exit(res.ok ? 0 : 1);
    })
    .catch((err) => {
      console.log(`Sitio público sin respuesta: ${err.message}`);
      process.exit(1);
    });
' "$PUBLIC_ORIGIN" || true
