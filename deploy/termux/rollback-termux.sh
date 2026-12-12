#!/data/data/com.termux/files/usr/bin/bash
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$APP_DIR"

TARGET="${1:-}"
if [ -z "$TARGET" ]; then
  TARGET="$(git describe --tags --abbrev=0 HEAD~1 2>/dev/null || echo 'HEAD~1')"
fi

echo "=== Revirtiendo ARM Scroll a: $TARGET ==="
git fetch origin --tags >/dev/null 2>&1 || true

# Conserva una copia de la base actual antes de cambiar de versión.
if [ -f "$APP_DIR/deploy/termux/backup-data.mjs" ]; then
  node "$APP_DIR/deploy/termux/backup-data.mjs" || true
fi

git checkout "$TARGET"
chmod +x "$APP_DIR/deploy/termux/start-termux.sh" "$APP_DIR/deploy/termux/status-termux.sh" 2>/dev/null || true

if [ -f "$APP_DIR/deploy/termux/start-termux.sh" ]; then
  bash "$APP_DIR/deploy/termux/start-termux.sh" --restart
else
  pm2 restart armscroll-bot --update-env || true
fi
node "$APP_DIR/deploy/termux/sync-web-to-dreamhost.mjs"

VER="$(cat VERSION 2>/dev/null || echo '1.0.0')"
echo "[OK] Revertido a v${VER} ($(git rev-parse --short HEAD))."
echo "Para volver a la rama principal más adelante: git checkout main && scroll-update"
