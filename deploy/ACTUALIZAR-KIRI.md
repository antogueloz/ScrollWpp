# Guía de Actualización Local con Kiri (ARM Scroll)

Esta guía documenta el flujo para reconstruir y actualizar el contenedor local `armscroll-sales-bot-1` usando **Kiri** en Windows PowerShell, sin depender de `docker compose` y sin afectar el entorno de producción.

> **Nota de seguridad:** Todos los comandos con `--context kiri` se ejecutan exclusivamente en el motor local de Kiri en tu PC (`127.0.0.1:8080`). Asegúrate únicamente de que tu archivo `.env` local contenga credenciales de desarrollo.

---

## 1. Ubicarse en la carpeta del proyecto

Abre PowerShell y navega a la raíz del proyecto (donde se encuentran `.env`, `server\` y `web\`):

```powershell
cd "C:\Users\User\Desktop\Subida Desk\ARM Scroll"
```

---

## 2. Reconstruir y actualizar el contenedor (Comando rápido)

Cada vez que realices cambios en el código (`server` o `web`) y quieras verlos reflejados en `http://127.0.0.1:8080/super-admin`, ejecuta este bloque completo:

```powershell
docker --context kiri build -f server\Dockerfile -t armscroll-sales-bot:latest . ; `
docker --context kiri rm -f armscroll-sales-bot-1 ; `
docker --context kiri run -d --name armscroll-sales-bot-1 --network armscroll_plataforma-net --network-alias sales-bot --env-file .env -e NODE_ENV=production -e PORT=8080 -e HOST=0.0.0.0 -v armscroll_app-data:/app/data -p 8080:8080 --restart unless-stopped armscroll-sales-bot:latest
```

### ¿Qué hace cada parte?
1. **`docker --context kiri build ...`**: Compila la nueva imagen usando `server\Dockerfile` (incluye la compilación de `web/dist` y `server/dist`).
2. **`docker --context kiri rm -f armscroll-sales-bot-1`**: Elimina el contenedor anterior para liberar el nombre y el puerto `8080`.
3. **`docker --context kiri run ...`**: Levanta el contenedor actualizado conservando:
   - **Red interna:** `--network armscroll_plataforma-net --network-alias sales-bot` (para comunicarse con `openwa` y `gotenberg`).
   - **Datos persistentes:** `-v armscroll_app-data:/app/data`.
   - **Variables clave:** `-e NODE_ENV=production` (evita el error de `pino-pretty`), `-e PORT=8080` y `-e HOST=0.0.0.0` (asegura que responda en el puerto `8080` y no en el `3000`).

---

## 3. Verificar que el contenedor arrancó correctamente

Comprueba el estado del contenedor y los logs de inicio:

```powershell
kiri ps -a
docker --context kiri logs --tail 10 armscroll-sales-bot-1
```

**Qué debes ver:**
- En `kiri ps -a`: `armscroll-sales-bot-1` con estado `Up ... (healthy)` y puerto `0.0.0.0:8080->8080/tcp`.
- En los logs: `"port":8080` y `"SPA del panel servida desde web/dist"`.

---

## 4. Ver los cambios en el navegador

1. Abre **`http://127.0.0.1:8080/super-admin`**.
2. Presiona **`Ctrl + Shift + R`** para forzar la recarga sin caché del navegador.

---

## Solución rápida de problemas comunes

| Problema | Causa probable | Solución |
| :--- | :--- | :--- |
| **No se ven los cambios nuevos** | Hay contenedores duplicados ocupando el puerto `8080` o la imagen no se reconstruyó. | Ejecuta `kiri ps -a`, elimina contenedores sueltos con `docker --context kiri rm -f <nombre>` y vuelve a correr el paso 2. |
| **Error `unable to determine transport target for "pino-pretty"`** | Falta la variable `NODE_ENV=production` al iniciar el contenedor. | Verifica que el comando `docker run` incluya `-e NODE_ENV=production`. |
| **Error `ERR_EMPTY_RESPONSE` en el navegador** | El servidor arrancó en el puerto `3000` en lugar del `8080`. | Verifica que el comando `docker run` incluya `-e PORT=8080 -e HOST=0.0.0.0`. |
| **`docker compose` falla en PowerShell** | Seguridad de Windows (Smart App Control) bloquea ejecutables sin firma de GitHub. | Usa siempre el comando directo del **Paso 2** con `docker --context kiri`. |