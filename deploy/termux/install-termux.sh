#!/data/data/com.termux/files/usr/bin/bash
set -e

echo "=== Instalador ARM Scroll (GitHub + Termux A21s) ==="

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
cd "$APP_DIR"

echo "[1/6] Verificando paquetes en Termux (usando mirror oficial Cloudflare)..."
TERMUX_PREFIX="${PREFIX:-/data/data/com.termux/files/usr}"
mkdir -p "$TERMUX_PREFIX/etc/apt"
echo "deb https://packages-cf.termux.dev/apt/termux-main stable main" > "$TERMUX_PREFIX/etc/apt/sources.list"
rm -f "$TERMUX_PREFIX/etc/termux/chosen_mirrors" 2>/dev/null || true

APT_UPDATED=0
ensure_pkg() {
  local cmd="$1"
  local pkg_name="$2"
  if ! command -v "$cmd" >/dev/null 2>&1; then
    if [ "$APT_UPDATED" -eq 0 ]; then
      apt-get update -y
      APT_UPDATED=1
    fi
    apt-get install -y "$pkg_name"
  fi
}

ensure_pkg git git
ensure_pkg node nodejs-lts
ensure_pkg cloudflared cloudflared
ensure_pkg openssl openssl-tool

if ! node -v >/dev/null 2>&1; then
  echo "[1.5/6] Actualizando librerías compartidas de Termux (libicu para Node)..."
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get upgrade -y -o Dpkg::Options::="--force-confold"
fi

if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2
fi

echo "[2/6] Configurando .env y carpetas de datos..."
if [ ! -f "$APP_DIR/.env" ]; then
  if [ -z "${BRIDGE_SECRET:-}" ]; then
    printf "Pega tu BRIDGE_SECRET (el mismo de .bridge_secret.php en DreamHost): "
    read -r BRIDGE_SECRET
  fi
  if [ -z "${BRIDGE_SECRET:-}" ]; then
    echo "Error: falta BRIDGE_SECRET."
    exit 1
  fi

  cp "$APP_DIR/deploy/termux/.env.termux.example" "$APP_DIR/.env"
  GEN_JWT="scrl_jwt_$(openssl rand -hex 16)"
  GEN_ENC="scrl_enc_$(openssl rand -hex 16)"
  GEN_WH="scrl_wh_$(openssl rand -hex 16)"
  GEN_OWA="scrl_owa_$(openssl rand -hex 16)"
  GEN_ADMIN_EMAIL="root-$(openssl rand -hex 3)@acochoba.com"
  GEN_ADMIN_PASS="Scrl_$(openssl rand -hex 8)!"

  sed -i "s|__GEN_JWT__|$GEN_JWT|g" "$APP_DIR/.env"
  sed -i "s|__GEN_ENC__|$GEN_ENC|g" "$APP_DIR/.env"
  sed -i "s|__GEN_WH__|$GEN_WH|g" "$APP_DIR/.env"
  sed -i "s|__GEN_OWA__|$GEN_OWA|g" "$APP_DIR/.env"
  sed -i "s|__GEN_ADMIN_EMAIL__|$GEN_ADMIN_EMAIL|g" "$APP_DIR/.env"
  sed -i "s|__GEN_ADMIN_PASS__|$GEN_ADMIN_PASS|g" "$APP_DIR/.env"
  sed -i "s|__BRIDGE_SECRET__|$BRIDGE_SECRET|g" "$APP_DIR/.env"
  chmod 600 "$APP_DIR/.env"
fi

mkdir -p "$APP_DIR/data/uploads" "$APP_DIR/data/proformas" "$APP_DIR/data/backups" "$APP_DIR/data/openwa"

echo "[3/6] Instalando dependencias de producción del servidor..."
npm --prefix "$APP_DIR/server" install --omit=dev --ignore-scripts

echo "[4/6] Instalando openwa-lite (Baileys puro JS)..."
npm_config_allow_git=all npm --prefix "$APP_DIR/deploy/termux/openwa-lite" install --omit=dev --ignore-scripts --allow-git=all

echo "[5/6] Creando comandos globales (sin necesidad de cd)..."
git config core.fileMode false 2>/dev/null || true
chmod +x \
  "$APP_DIR/deploy/termux/update-termux.sh" \
  "$APP_DIR/deploy/termux/rollback-termux.sh" \
  "$APP_DIR/deploy/termux/start-termux.sh" \
  "$APP_DIR/deploy/termux/status-termux.sh"

BIN_DIR="${PREFIX:-/data/data/com.termux/files/usr}/bin"
mkdir -p "$BIN_DIR"

cat > "$BIN_DIR/scroll-update" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
exec bash "$APP_DIR/deploy/termux/update-termux.sh" "\$@"
EOF

cat > "$BIN_DIR/scroll-rollback" <<EOF
#!/data/data/com.termux/files/usr/bin/bash
exec bash "$APP_DIR/deploy/termux/rollback-termux.sh" "\$@"
EOF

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

chmod +x "$BIN_DIR/scroll-update" "$BIN_DIR/scroll-rollback" "$BIN_DIR/scroll-start" "$BIN_DIR/scroll-status" "$BIN_DIR/scroll-admin"
ln -sf "$BIN_DIR/scroll-update" "$HOME/scroll-update.sh"
ln -sf "$BIN_DIR/scroll-start" "$HOME/scroll-start.sh"

# Script de autoinicio de Termux:Boot. La app Termux:Boot debe estar
# instalada y habilitada en el teléfono.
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

echo "[6/6] Respaldando datos, limpiando demo, activando wake-lock e iniciando PM2..."
node "$APP_DIR/deploy/termux/backup-data.mjs"
node "$APP_DIR/deploy/termux/clean-and-secure.mjs"
bash "$APP_DIR/deploy/termux/start-termux.sh"

echo ""
echo "LISTO. Desde cualquier carpeta en Termux ya puedes ejecutar:"
echo "  scroll-start     -> Inicia/recupera el servidor, el túnel y conserva los datos"
echo "  scroll-update    -> Descarga la última versión de GitHub y actualiza todo"
echo "  scroll-status    -> Muestra versión, base de datos, procesos y salud pública"
echo "  scroll-admin     -> Ver o cambiar tus credenciales privadas de Super Admin"
echo "  scroll-rollback  -> Revierte a la versión anterior si algo falla"
echo "Panel web en vivo: https://scrollwpp.acochoba.com"
