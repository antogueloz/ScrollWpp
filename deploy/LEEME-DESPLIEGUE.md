# Despliegue y Actualizaciones con GitHub — `https://scrollwpp.acochoba.com`

Con este flujo **nunca más comprimes ZIPs ni usas `cd` en Termux**:
- Tu código fuente y compilado (`server/dist` y `web/dist`) viven versionados en **GitHub** (con tags `v1.0.0`, `v1.0.1`, etc.).
- Tu **Samsung A21s (Termux)** descarga los cambios en segundos con un solo comando global: **`scroll-update`**.
- WhatsApp (`armscroll-openwa`) **no se desconecta** en las actualizaciones normales del bot o de la web.
- Además, `scroll-update` sube automáticamente la nueva interfaz web al subdominio **`https://scrollwpp.acochoba.com`** en DreamHost.

---

## Instalación inicial (una sola vez)

### Paso 1: Subir el paquete inicial a DreamHost (1 minuto)
1. En DreamHost entra a la carpeta raíz de tu subdominio: `/home/<tu_usuario>/scrollwpp.acochoba.com/`
2. Sube y descomprime **`deploy/1-SUBIR-A-DREAMHOST-scrollwpp.zip`** (contiene `.htaccess`, `bridge.php` y `.bridge_secret.php`; la interfaz web `index.html` y `assets/*` se sirven automáticamente desde tu A21s).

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
git clone https://github.com/antogueloz/ScrollWpp.git ~/armscroll && cd ~/armscroll && BRIDGE_SECRET=scrl_dh_8f3c91a47e2b60d5c84a19f73e2b5d90 bash deploy/termux/install-termux.sh
```
*(Si el repositorio es privado, GitHub te pedirá tu usuario y Personal Access Token una sola vez).*

Esto instala Node, PM2, `cloudflared`, levanta `armscroll-openwa` (puerto `2785`), `armscroll-bot` (puerto `8085`) y `armscroll-bridge`, y crea comandos globales en Termux.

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
- `scroll-update` — Descarga la última versión, reinicia solo lo que cambió y actualiza todo.
- `scroll-admin` — Muestra o cambia tus credenciales privadas de Super Admin en el teléfono.
- `scroll-status` — Muestra la versión instalada y los procesos en PM2.
- `scroll-rollback` — Vuelve inmediatamente a la versión anterior si algo falló (o `scroll-rollback v1.0.0`).
