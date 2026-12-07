#!/data/data/com.termux/files/usr/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$APP_DIR"

if [ "${1:-}" != "--post-pull" ]; then
  echo "=== Actualizando ARM Scroll desde GitHub ==="
  git config core.fileMode false 2>/dev/null || true
  PREV_HEAD="$(git rev-parse HEAD)"
  git fetch origin main --tags
  git reset --hard origin/main
  exec bash "$APP_DIR/deploy/termux/update-termux.sh" --post-pull "$PREV_HEAD"
fi

PREV_HEAD="${2:-$(git rev-parse HEAD)}"
NEW_HEAD="$(git rev-parse HEAD)"
CHANGED_FILES="$(git diff --name-only "$PREV_HEAD" "$NEW_HEAD" 2>/dev/null || true)"

chmod +x "$APP_DIR/deploy/termux/update-termux.sh" "$APP_DIR/deploy/termux/rollback-termux.sh" "$APP_DIR/deploy/termux/install-termux.sh" 2>/dev/null || true

if echo "$CHANGED_FILES" | grep -qE '^server/package(-lock)?\.json$'; then
  echo "[1/4] Cambiaron dependencias de server -> instalando..."
  npm --prefix "$APP_DIR/server" install --omit=dev --ignore-scripts
else
  echo "[1/4] Dependencias de server sin cambios (omitido)."
fi

if echo "$CHANGED_FILES" | grep -qE '^(deploy/termux/openwa-lite/|deploy/termux/ecosystem\.config\.cjs$)'; then
  echo "[2/4] Actualizando openwa-lite..."
  if echo "$CHANGED_FILES" | grep -qE '^deploy/termux/openwa-lite/package(-lock)?\.json$'; then
    npm_config_allow_git=all npm --prefix "$APP_DIR/deploy/termux/openwa-lite" install --omit=dev --ignore-scripts --allow-git=all
  fi
  pm2 delete armscroll-openwa >/dev/null 2>&1 || true
  pm2 start "$APP_DIR/deploy/termux/ecosystem.config.cjs" --only armscroll-openwa
else
  echo "[2/4] openwa-lite sin cambios (WhatsApp sigue conectado sin cortes)."
fi

if echo "$CHANGED_FILES" | grep -qE '^deploy/termux/(tunnel-sync\.mjs|ecosystem\.config\.cjs)$'; then
  echo "[3/4] Reiniciando puente de túnel..."
  pm2 delete armscroll-bridge >/dev/null 2>&1 || true
  pm2 start "$APP_DIR/deploy/termux/ecosystem.config.cjs" --only armscroll-bridge
else
  echo "[3/4] Túnel sin cambios."
fi

echo "[4/4] Aplicando seguridad cero-demo y recargando backend (armscroll-bot)..."
node "$APP_DIR/deploy/termux/clean-and-secure.mjs"

BIN_DIR="${PREFIX:-/data/data/com.termux/files/usr}/bin"
mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/scroll-admin" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
exec node "$APP_DIR/deploy/termux/scroll-admin.mjs" "\$@"
EOF
chmod +x "$BIN_DIR/scroll-admin"

pm2 delete armscroll-bot >/dev/null 2>&1 || true
pm2 start "$APP_DIR/deploy/termux/ecosystem.config.cjs" --only armscroll-bot
pm2 save >/dev/null 2>&1 || true

VER="$(cat VERSION 2>/dev/null || echo '1.1.1')"
echo "[OK] Actualizado a v${VER} ($(git rev-parse --short HEAD))."
