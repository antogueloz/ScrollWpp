#!/data/data/com.termux/files/usr/bin/bash
# shellcheck disable=SC2016 # Los bloques Node usan plantillas JavaScript intencionales.
set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
ECOSYSTEM="$APP_DIR/deploy/termux/ecosystem.config.cjs"
cd "$APP_DIR"

if ! command -v pm2 >/dev/null 2>&1; then
  echo "[ERROR] PM2 no está instalado. Ejecuta: npm install -g pm2"
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js no está disponible en Termux."
  exit 1
fi
if ! command -v cloudflared >/dev/null 2>&1; then
  echo "[ERROR] cloudflared no está instalado. Ejecuta: pkg install cloudflared"
  exit 1
fi
if [ ! -f "$APP_DIR/.env" ]; then
  echo "[ERROR] No existe $APP_DIR/.env. Ejecuta primero el instalador de Termux."
  exit 1
fi
if [ ! -f "$ECOSYSTEM" ]; then
  echo "[ERROR] No existe la configuración de PM2: $ECOSYSTEM"
  exit 1
fi

mkdir -p "$APP_DIR/data/uploads" "$APP_DIR/data/proformas" "$APP_DIR/data/backups" "$APP_DIR/data/openwa"

# Evita dos arranques simultáneos (por ejemplo, Termux:Boot y uno manual).
LOCK_DIR="$APP_DIR/data/.scroll-start.lock"
if ! mkdir "$LOCK_DIR" 2>/dev/null; then
  OLD_PID="$(cat "$LOCK_DIR/pid" 2>/dev/null || true)"
  if [ -n "$OLD_PID" ] && kill -0 "$OLD_PID" 2>/dev/null; then
    echo "[OK] ARM Scroll ya se está iniciando (proceso $OLD_PID)."
    exit 0
  fi
  rm -f "$LOCK_DIR/pid" 2>/dev/null || true
  rmdir "$LOCK_DIR" 2>/dev/null || true
  mkdir "$LOCK_DIR"
fi
echo "$$" > "$LOCK_DIR/pid"
cleanup_lock() {
  rm -f "$LOCK_DIR/pid" 2>/dev/null || true
  rmdir "$LOCK_DIR" 2>/dev/null || true
}
trap cleanup_lock EXIT INT TERM

termux-wake-lock >/dev/null 2>&1 || true

# Exporta el .env local sin ejecutarlo como shell. PM2 recibe así los valores
# actuales al reiniciar, sin correr contenido arbitrario del archivo.
load_env() {
  local line key value
  while IFS= read -r line || [ -n "$line" ]; do
    line="${line%$'\r'}"
    case "$line" in
      ''|'#'*) continue ;;
      *=*) ;;
      *) continue ;;
    esac
    key="${line%%=*}"
    value="${line#*=}"
    case "$key" in
      ''|*[!A-Za-z0-9_]*) continue ;;
    esac
    export "$key=$value"
  done < "$APP_DIR/.env"
}
load_env

get_env() {
  local key="$1"
  printf '%s' "${!key-}"
}

PORT="$(get_env PORT)"
PORT="${PORT:-8085}"
OPENWA_PORT="$(get_env OPENWA_PORT)"
OPENWA_PORT="${OPENWA_PORT:-2785}"
BRIDGE_REGISTER_URL="$(get_env DREAMHOST_BRIDGE_URL)"
BRIDGE_REGISTER_URL="${BRIDGE_REGISTER_URL:-https://scrollwpp.acochoba.com/_bridge/register}"
BRIDGE_STATUS_URL="$(printf '%s' "$BRIDGE_REGISTER_URL" | sed 's#/_bridge/register/*$#/_bridge/status#')"
PUBLIC_ORIGIN="$(get_env WEB_ORIGIN)"
PUBLIC_ORIGIN="${PUBLIC_ORIGIN:-https://scrollwpp.acochoba.com}"
PUBLIC_ORIGIN="${PUBLIC_ORIGIN%/}"

RESTART_BOT=0
RESTART_OPENWA=0
RESTART_BRIDGE=0
for arg in "$@"; do
  case "$arg" in
    --restart)
      RESTART_BOT=1
      RESTART_BRIDGE=1
      ;;
    --restart-bot)
      RESTART_BOT=1
      ;;
    --restart-bridge)
      RESTART_BRIDGE=1
      ;;
    --all)
      RESTART_BOT=1
      RESTART_OPENWA=1
      RESTART_BRIDGE=1
      ;;
    -h|--help)
      echo "Uso: scroll-start [--restart] [--restart-bridge] [--all]"
      echo "  --restart        Reinicia backend y renueva el túnel; conserva WhatsApp."
      echo "  --restart-bridge Renueva solamente el túnel público."
      echo "  --all            Reinicia backend, túnel y OpenWA/WhatsApp."
      exit 0
      ;;
    *)
      echo "[AVISO] Opción desconocida: $arg"
      ;;
  esac
done

pm2_status() {
  local name="$1"
  pm2 jlist 2>/dev/null | node -e '
    let raw = "";
    process.stdin.on("data", (chunk) => { raw += chunk; });
    process.stdin.on("end", () => {
      try {
        const apps = JSON.parse(raw);
        const app = apps.find((item) => item.name === process.argv[1]);
        process.stdout.write(app?.pm2_env?.status || "");
      } catch {
        process.stdout.write("");
      }
    });
  ' "$name" 2>/dev/null || true
}

start_or_resume() {
  local name="$1"
  local restart_if_needed="${2:-0}"
  local status
  status="$(pm2_status "$name")"

  if [ "$status" = "online" ]; then
    if [ "$restart_if_needed" -eq 1 ]; then
      echo "[start] Reiniciando $name..."
      pm2 restart "$name" --update-env >/dev/null
    else
      echo "[start] $name ya está activo."
    fi
    return
  fi

  if [ -n "$status" ]; then
    echo "[start] Recuperando $name (estado: $status)..."
    pm2 restart "$name" --update-env >/dev/null 2>&1 || {
      pm2 delete "$name" >/dev/null 2>&1 || true
      pm2 start "$ECOSYSTEM" --only "$name" >/dev/null
    }
  else
    echo "[start] Iniciando $name..."
    pm2 start "$ECOSYSTEM" --only "$name" >/dev/null
  fi
}

backend_healthy() {
  node -e '
    const port = process.argv[1];
    fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(2500) })
      .then((res) => process.exit(res.ok ? 0 : 1))
      .catch(() => process.exit(1));
  ' "$PORT" >/dev/null 2>&1
}

openwa_healthy() {
  node -e '
    const port = process.argv[1];
    fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2500) })
      .then((res) => process.exit(res.ok ? 0 : 1))
      .catch(() => process.exit(1));
  ' "$OPENWA_PORT" >/dev/null 2>&1
}

public_healthy() {
  node -e '
    const origin = process.argv[1].replace(/\/$/, "");
    fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(4000) })
      .then((res) => process.exit(res.ok ? 0 : 1))
      .catch(() => process.exit(1));
  ' "$PUBLIC_ORIGIN" >/dev/null 2>&1
}

wait_backend() {
  local attempts="$1"
  local i
  for ((i = 1; i <= attempts; i++)); do
    if backend_healthy; then return 0; fi
    sleep 1
  done
  return 1
}

wait_openwa() {
  local attempts="$1"
  local i
  for ((i = 1; i <= attempts; i++)); do
    if openwa_healthy; then return 0; fi
    sleep 1
  done
  return 1
}

wait_public() {
  local attempts="$1"
  local i
  for ((i = 1; i <= attempts; i++)); do
    if public_healthy; then return 0; fi
    sleep 2
  done
  return 1
}

restart_bridge() {
  echo "[start] Renovando el túnel público hacia DreamHost..."
  if pm2 describe "armscroll-bridge" >/dev/null 2>&1; then
    pm2 restart "armscroll-bridge" --update-env >/dev/null
  else
    pm2 start "$ECOSYSTEM" --only "armscroll-bridge" >/dev/null
  fi
}

# Inicia solamente las tres apps de ARM Scroll; no revive otras apps de PM2.
start_or_resume "armscroll-bot" "$RESTART_BOT"
start_or_resume "armscroll-openwa" "$RESTART_OPENWA"
start_or_resume "armscroll-bridge" 0

if ! wait_backend 30; then
  echo "[start] El backend figuraba activo pero no respondió; reiniciándolo..."
  pm2 restart "armscroll-bot" --update-env >/dev/null 2>&1 || {
    pm2 delete "armscroll-bot" >/dev/null 2>&1 || true
    pm2 start "$ECOSYSTEM" --only "armscroll-bot" >/dev/null
  }
  if ! wait_backend 30; then
    echo "[ERROR] El backend no respondió en http://127.0.0.1:$PORT/api/health"
    echo "Últimos logs del backend:"
    pm2 logs "armscroll-bot" --lines 40 --nostream 2>/dev/null || true
    exit 1
  fi
fi
echo "[OK] Backend local activo en http://127.0.0.1:$PORT"

if ! wait_openwa 10; then
  echo "[AVISO] OpenWA aún no responde en http://127.0.0.1:$OPENWA_PORT/health."
  echo "El backend y el túnel pueden funcionar, pero revisa WhatsApp con: scroll-status"
fi

if [ "$RESTART_BRIDGE" -eq 1 ]; then
  restart_bridge
fi

# Si el enlace público ya funciona, no se genera otra URL quick tunnel.
if public_healthy; then
  echo "[OK] Enlace público activo: $PUBLIC_ORIGIN"
else
  if [ "$RESTART_BRIDGE" -ne 1 ]; then
    restart_bridge
  fi
  if ! wait_public 25; then
    echo "[AVISO] El backend local funciona, pero el enlace público aún no responde."
    echo "Estado del puente: $BRIDGE_STATUS_URL"
    echo "Últimos logs del túnel:"
    pm2 logs "armscroll-bridge" --lines 40 --nostream 2>/dev/null || true
    echo "Si el log muestra una URL trycloudflare nueva, espera 1-2 minutos y ejecuta: scroll-status"
    pm2 save >/dev/null 2>&1 || true
    exit 2
  fi
  echo "[OK] Enlace público activo: $PUBLIC_ORIGIN"
fi

pm2 save >/dev/null 2>&1 || true
echo "[OK] Los datos siguen en $APP_DIR/data (no se recrearon ni borraron)."
