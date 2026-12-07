#!/data/data/com.termux/files/usr/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$APP_DIR"

FORCE_WEB=0
if [ "${1:-}" = "--force-web" ]; then
  FORCE_WEB=1
fi

echo "=== Actualizando ARM Scroll desde GitHub ==="
PREV_HEAD="$(git rev-parse HEAD)"

git fetch origin --tags
git pull --ff-only

NEW_HEAD="$(git rev-parse HEAD)"
CHANGED_FILES="$(git diff --name-only "$PREV_HEAD" "$NEW_HEAD" 2>/dev/null || true)"

if [ "$PREV_HEAD" = "$NEW_HEAD" ] && [ "$FORCE_WEB" -eq 0 ]; then
  VER="$(cat VERSION 2>/dev/null || echo '1.0.0')"
  echo "[OK] Ya estás en la última versión (v${VER} · $(git rev-parse --short HEAD))."
  exit 0
fi

if echo "$CHANGED_FILES" | grep -qE '^server/package(-lock)?\.json$'; then
  echo "[1/4] Cambiaron dependencias de server -> instalando..."
  npm --prefix "$APP_DIR/server" install --omit=dev --ignore-scripts
else
  echo "[1/4] Dependencias de server sin cambios (omitido)."
fi

if echo "$CHANGED_FILES" | grep -qE '^deploy/termux/openwa-lite/'; then
  echo "[2/4] Actualizando openwa-lite..."
  npm_config_allow_git=all npm --prefix "$APP_DIR/deploy/termux/openwa-lite" install --omit=dev --ignore-scripts --allow-git=all
  pm2 restart armscroll-openwa --update-env || true
else
  echo "[2/4] openwa-lite sin cambios (WhatsApp sigue conectado sin cortes)."
fi

if echo "$CHANGED_FILES" | grep -qE '^deploy/termux/tunnel-sync\.mjs$'; then
  echo "[3/4] Reiniciando puente de túnel..."
  pm2 restart armscroll-bridge --update-env || true
else
  echo "[3/4] Túnel sin cambios."
fi

echo "[4/4] Aplicando seguridad cero-demo y reiniciando backend (armscroll-bot)..."
node "$APP_DIR/deploy/termux/clean-and-secure.mjs"

BIN_DIR="${PREFIX:-/data/data/com.termux/files/usr}/bin"
if [ ! -f "$BIN_DIR/scroll-admin" ]; then
  cat > "$BIN_DIR/scroll-admin" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
exec node "$APP_DIR/deploy/termux/scroll-admin.mjs" "\$@"
EOF
  chmod +x "$BIN_DIR/scroll-admin"
fi

pm2 restart armscroll-bot --update-env || pm2 start "$APP_DIR/deploy/termux/ecosystem.config.cjs" --only armscroll-bot

VER="$(cat VERSION 2>/dev/null || echo '1.0.0')"
echo "[OK] Actualizado a v${VER} ($(git rev-parse --short HEAD))."
