#!/data/data/com.termux/files/usr/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$APP_DIR"

if [ "${1:-}" != "--post-pull" ]; then
  echo "=== Actualizando ARM Scroll desde GitHub ==="
  git config core.fileMode false 2>/dev/null || true
  PREV_HEAD="$(git rev-parse HEAD)"

  # Desde la siguiente actualización, el snapshot se crea antes de git reset.
  BACKUP_DONE=0
  if [ -f "$APP_DIR/deploy/termux/backup-data.mjs" ]; then
    node "$APP_DIR/deploy/termux/backup-data.mjs"
    BACKUP_DONE=1
  fi

  git fetch origin main --tags
  git reset --hard origin/main
  exec bash "$APP_DIR/deploy/termux/update-termux.sh" --post-pull "$PREV_HEAD" "$BACKUP_DONE"
fi

PREV_HEAD="${2:-$(git rev-parse HEAD)}"
BACKUP_DONE="${3:-0}"
NEW_HEAD="$(git rev-parse HEAD)"
CHANGED_FILES="$(git diff --name-only "$PREV_HEAD" "$NEW_HEAD" 2>/dev/null || true)"

chmod +x \
  "$APP_DIR/deploy/termux/update-termux.sh" \
  "$APP_DIR/deploy/termux/rollback-termux.sh" \
  "$APP_DIR/deploy/termux/install-termux.sh" \
  "$APP_DIR/deploy/termux/start-termux.sh" \
  "$APP_DIR/deploy/termux/status-termux.sh" 2>/dev/null || true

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

echo "[3/4] Verificando el respaldo de la base de datos..."
if [ "$BACKUP_DONE" != "1" ]; then
  # Primera actualización que incorpora este script: el respaldo se crea
  # inmediatamente después del reset, antes de iniciar el código nuevo.
  node "$APP_DIR/deploy/termux/backup-data.mjs"
else
  echo "[backup] Snapshot previo creado antes de git reset."
fi

echo "[4/4] Aplicando seguridad cero-demo y reiniciando los servicios..."
node "$APP_DIR/deploy/termux/clean-and-secure.mjs"

BIN_DIR="${PREFIX:-/data/data/com.termux/files/usr}/bin"
mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/scroll-start" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
exec bash "$APP_DIR/deploy/termux/start-termux.sh" "\$@"
EOF
cat > "$BIN_DIR/scroll-status" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
exec bash "$APP_DIR/deploy/termux/status-termux.sh" "\$@"
EOF
cat > "$BIN_DIR/scroll-admin" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
exec node "$APP_DIR/deploy/termux/scroll-admin.mjs" "\$@"
EOF
chmod +x "$BIN_DIR/scroll-start" "$BIN_DIR/scroll-status" "$BIN_DIR/scroll-admin"
ln -sf "$BIN_DIR/scroll-start" "$HOME/scroll-start.sh" 2>/dev/null || true

# También crea el autoarranque para instalaciones que ya existían.
BOOT_DIR="$HOME/.termux/boot"
mkdir -p "$BOOT_DIR"
cat > "$BOOT_DIR/arm-scroll" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
mkdir -p "$APP_DIR/data/logs"
exec >> "$APP_DIR/data/logs/boot.log" 2>&1
termux-wake-lock >/dev/null 2>&1 || true
for i in \$(seq 1 30); do
  if node -e 'fetch("https://www.cloudflare.com", { signal: AbortSignal.timeout(3000) }).then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))'; then
    break
  fi
  sleep 2
done
exec bash "$APP_DIR/deploy/termux/start-termux.sh"
EOF
chmod +x "$BOOT_DIR/arm-scroll"

# Si cambió la definición de PM2, los procesos afectados deben releerla.
if echo "$CHANGED_FILES" | grep -qE '^deploy/termux/ecosystem\.config\.cjs$'; then
  pm2 delete armscroll-bot >/dev/null 2>&1 || true
  pm2 delete armscroll-bridge >/dev/null 2>&1 || true
fi

# Reinicia el backend con el código nuevo y renueva el túnel público.
# OpenWA/WhatsApp no se reinicia salvo que sus archivos hayan cambiado.
bash "$APP_DIR/deploy/termux/start-termux.sh" --restart

VER="$(cat VERSION 2>/dev/null || echo '1.1.1')"
echo "[OK] Actualizado a v${VER} ($(git rev-parse --short HEAD))."
echo "La base de datos se conservó en $APP_DIR/data y tiene respaldos en $APP_DIR/data/backups/pre-update."
