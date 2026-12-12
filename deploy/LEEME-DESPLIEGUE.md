# Despliegue y Actualizaciones con GitHub — `https://scrollwpp.acochoba.com`

Con este flujo **nunca más comprimes ZIPs ni usas `cd` en Termux**:
- Tu código fuente y compilado (`server/dist` y `web/dist`) viven versionados en **GitHub** (con tags `v1.0.0`, `v1.0.1`, etc.).
- Tu **Samsung A21s (Termux)** descarga los cambios en segundos con un solo comando global: **`scroll-update`**.
- El servidor se mantiene activo mediante **PM2**; después de reiniciar el teléfono puedes recuperarlo con **`scroll-start`**.
- WhatsApp (`armscroll-openwa`) **no se desconecta** en las actualizaciones normales del bot o de la web.
- Además, `scroll-update` sube automáticamente la nueva interfaz web al subdominio **`https://scrollwpp.acochoba.com`** en DreamHost.

---

## Instalación inicial (una sola vez)

### Paso 1: Subir el paquete inicial a DreamHost (1 minuto)
1. En DreamHost entra a la carpeta raíz de tu subdominio: `/home/<tu_usuario>/scrollwpp.acochoba.com/`
2. Sube y descomprime **`deploy/1-SUBIR-A-DREAMHOST-scrollwpp.zip`** (contiene `.htaccess`, `bridge.php` y el archivo local `.bridge_secret.php`; la interfaz web `index.html` y `assets/*` se sirven automáticamente desde tu A21s).

> `.bridge_secret.php` contiene un secreto y no se versiona en Git. Para una instalación nueva, copia `deploy/dreamhost-upload/.bridge_secret.php.example` como `.bridge_secret.php` y coloca allí el mismo `BRIDGE_SECRET` que usarás en Termux.

### Paso 2: Subir este proyecto a tu GitHub (1 minuto)
1. Crea un repositorio en GitHub (puede ser **Privado**), por ejemplo `arm-scroll`.
2. Desde la carpeta del proyecto en tu PC ejecuta:
   ```powershell
   git remote add origin https://github.com/antogueloz/ScrollWpp.git
   git push -u origin main --tags
   ```

### Paso 3: Instalar una sola vez en tu Samsung A21s (Termux)
Ejecuta en Termux (usa el comando completo de `deploy/MIS-CREDENCIALES-PRIVADAS.txt`):
```bash
git clone https://github.com/antogueloz/ScrollWpp.git ~/armscroll && cd ~/armscroll && BRIDGE_SECRET='<TU_BRIDGE_SECRET>' bash deploy/termux/install-termux.sh
```
*(Si el repositorio es privado, GitHub te pedirá tu usuario y Personal Access Token una sola vez).*

Esto instala Node, PM2, `cloudflared`, levanta `armscroll-openwa` (puerto `2785`), `armscroll-bot` (puerto `8085`) y `armscroll-bridge`, y crea comandos globales en Termux.

### ¿El servidor queda iniciado automáticamente?

Sí. El instalador inicia los tres procesos de PM2 y guarda su estado con `pm2 save`. Android puede cerrar Termux al reiniciar el teléfono o por falta de memoria; en ese caso ejecuta:

```bash
scroll-start
```

`scroll-start` es seguro de repetir: recupera lo que falte, conserva la base de datos y renueva el túnel público.

---

## Cómo actualizar en el futuro (30 segundos)

1. **En tu PC**, cuando hagas mejoras, ejecuta:
   ```powershell
   .\publish.ps1 "Mejora en proformas"
   ```
   *(Compila `server` y `web`, sube versión en `VERSION`, crea commit + tag `v1.0.x` y hace push a GitHub).*

2. **En tu celular Termux** (estés en la carpeta que estés, **sin `cd`**), ejecuta:
   ```bash
   scroll-update
   ```

### Comandos útiles en Termux (desde cualquier carpeta)
- `scroll-start` — Inicia o recupera el backend, OpenWA y el túnel público sin borrar datos.
- `scroll-update` — Descarga la última versión, respalda la base, reinicia lo necesario y actualiza todo.
- `scroll-admin` — Muestra o cambia tus credenciales privadas de Super Admin en el teléfono.
- `scroll-status` — Muestra la versión, el contenido de la base, los procesos PM2 y la salud local/pública.
- `scroll-rollback` — Vuelve inmediatamente a la versión anterior si algo falló (o `scroll-rollback v1.0.0`).

## Si DreamHost muestra `Could not resolve host: ...trycloudflare.com`

Los túneles rápidos de Cloudflare cambian de URL cuando se reinicia `cloudflared`. DreamHost puede quedar apuntando a una URL anterior. Ejecuta en Termux:

```bash
scroll-start
scroll-status
```

`scroll-start` reinicia el puente, obtiene una URL nueva y la registra en DreamHost.

Si tu instalación actual todavía no tiene `scroll-start`, usa esta secuencia equivalente:

```bash
cd ~/armscroll
pm2 describe armscroll-bot >/dev/null 2>&1 || pm2 start deploy/termux/ecosystem.config.cjs --only armscroll-bot
pm2 describe armscroll-openwa >/dev/null 2>&1 || pm2 start deploy/termux/ecosystem.config.cjs --only armscroll-openwa
pm2 delete armscroll-bridge >/dev/null 2>&1 || true
pm2 start deploy/termux/ecosystem.config.cjs --only armscroll-bridge
pm2 save
```

No uses `git reset`, `rm` ni borres `data/`: la base de datos no se reconstruye al reiniciar.

Si el sitio sigue sin responder, revisa el log con:

```bash
pm2 logs armscroll-bridge --lines 50 --nostream
```

El log debe mostrar `Enlazado correctamente` y una URL `trycloudflare.com` nueva.

## ¿Dónde quedan los datos?

La información persistente está en:

```text
~/armscroll/data/plataforma.db
~/armscroll/data/uploads/
~/armscroll/data/proformas/
~/armscroll/data/openwa/
```

`data/` está ignorado por Git: ni `scroll-update` ni `git reset --hard` borran esa carpeta. Antes de cada actualización se crea además un snapshot en `data/backups/pre-update/`. El proceso `clean-and-secure` solo elimina una empresa demo identificada por un RUC exacto y una sola vez.

> Importante: `data/` es local de cada instalación. Los datos creados en el PC **no se copian automáticamente** al A21s porque Git los excluye. Para traslado usa el backup global `.db` desde Super Admin o copia el archivo `plataforma-pre-update-*.db` generado por `deploy/termux/backup-data.mjs`. `scroll-status` permite comprobar empresas, clientes y reservas antes de restaurar.

## Inicio automático después de encender el teléfono

El instalador crea `~/.termux/boot/arm-scroll`. Para que Android lo ejecute:

1. Instala la app **Termux:Boot** desde F-Droid.
2. Abre Termux:Boot una vez para Android y confirma el permiso de ejecución.
3. Mantén Termux:Boot habilitada en los ajustes de inicio automático de Android.

Mientras esa configuración esté activa, el teléfono vuelve a levantar ARM Scroll sin intervención manual.
