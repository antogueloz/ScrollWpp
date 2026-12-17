# Guía de Actualización Local con Kiri (ARM Scroll)

Esta guía documenta el flujo para crear (máquina nueva) y actualizar el contenedor local `armscroll-sales-bot-1` usando **Kiri** en Windows, sin depender de `docker compose` y sin afectar el entorno de producción.

> **Nota de seguridad:** Todos los comandos con `--context kiri` se ejecutan exclusivamente en el motor local de Kiri en tu PC (`127.0.0.1:8080`). Asegúrate únicamente de que tu archivo `.env` local contenga credenciales de desarrollo.

---

## 0. Preparación inicial (solo la primera vez, motor Kiri vacío)

Si Kiri es una máquina nueva, primero comprueba que el motor responda y crea la red interna y el volumen de datos persistentes.

```bash
cd "/c/Users/antog/OneDrive/Escritorio/Proyectos a Despliegue/ARM Scroll"

# El motor debe responder (no debe salir error de conexión)
docker --context kiri ps -a

# Red interna para hablar con openwa y gotenberg (si ya existe, ignora el aviso)
docker --context kiri network create armscroll_plataforma-net

# Volumen para la base de datos y los archivos subidos
docker --context kiri volume create armscroll_app-data
```

En PowerShell:

```powershell
cd "C:\Users\antog\OneDrive\Escritorio\Proyectos a Despliegue\ARM Scroll"
docker --context kiri network create armscroll_plataforma-net
docker --context kiri volume create armscroll_app-data
```

Si el proyecto lo pide, crea también los contenedores auxiliares en la misma red:

- `openwa` (WhatsApp), alias `openwa`.
- `gotenberg` (PDF), alias `gotenberg`.

Sin ellos la app arranca igual, pero no envía WhatsApp ni genera PDFs con Gotenberg (usa el respaldo local).

---

## 1. Ubicarse en la carpeta del proyecto

Abre una terminal y navega a la raíz del proyecto (donde se encuentran `.env`, `server\` y `web\`):

```bash
cd "/c/Users/antog/OneDrive/Escritorio/Proyectos a Despliegue/ARM Scroll"
```

En PowerShell:

```powershell
cd "C:\Users\antog\OneDrive\Escritorio\Proyectos a Despliegue\ARM Scroll"
```

---

## 2. Crear la imagen (primera vez) o reconstruirla (cada cambio)

Cada vez que realices cambios en el código (`server` o `web`) y quieras verlos reflejados en `http://127.0.0.1:8080/super-admin` y en el panel, ejecuta este bloque completo:

```bash
docker --context kiri build -f server/Dockerfile -t armscroll-sales-bot:latest . ; \
docker --context kiri rm -f armscroll-sales-bot-1 ; \
docker --context kiri run -d --name armscroll-sales-bot-1 --network armscroll_plataforma-net --network-alias sales-bot --env-file .env -e NODE_ENV=production -e PORT=8080 -e HOST=0.0.0.0 -v armscroll_app-data:/app/data -p 8080:8080 --restart unless-stopped armscroll-sales-bot:latest
```

### ¿Qué hace cada parte?
1. **`docker --context kiri build ...`**: Compila la nueva imagen usando `server\Dockerfile` (incluye la compilación de `web/dist` y `server/dist`). Si la imagen no existe todavía, este paso la crea.
2. **`docker --context kiri rm -f armscroll-sales-bot-1`**: Elimina el contenedor anterior para liberar el nombre y el puerto `8080`. En una máquina nueva avisa que no existe el contenedor; es normal.
3. **`docker --context kiri run ...`**: Levanta el contenedor actualizado conservando:
   - **Red interna:** `--network armscroll_plataforma-net --network-alias sales-bot` (para comunicarse con `openwa` y `gotenberg`).
   - **Datos persistentes:** `-v armscroll_app-data:/app/data`.
   - **Variables clave:** `-e NODE_ENV=production` (evita el error de `pino-pretty`), `-e PORT=8080` y `-e HOST=0.0.0.0` (asegura que responda en el puerto `8080` y no en el `3000`).

Solo compilar, sin levantar el contenedor:

```bash
docker --context kiri build -f server/Dockerfile -t armscroll-sales-bot:latest .
```

---

## 3. Verificar que el contenedor arrancó correctamente

Comprueba el estado del contenedor y los logs de inicio:

```bash
docker --context kiri ps -a
docker --context kiri logs --tail 10 armscroll-sales-bot-1
```

**Qué debes ver:**
- En `docker --context kiri ps -a`: `armscroll-sales-bot-1` con estado `Up ... (healthy)` y puerto `0.0.0.0:8080->8080/tcp`.
- En los logs: `"port":8080` y `"SPA del panel servida desde web/dist"`.

Prueba rápida del API:

```bash
curl http://127.0.0.1:8080/api/health
```

---

## 4. Ver los cambios en el navegador

1. Abre **`http://127.0.0.1:8080/super-admin`**.
2. Presiona **`Ctrl + Shift + R`** para forzar la recarga sin caché del navegador.

Para ver el calendario grande de reservas y citas: entra al panel de la empresa, sección **Reservas y Citas**, y elige **Calendario grande**. Aparece en los negocios de tipo consultorio/clínica, hotel y salón (también reuniones). En modo ventas no se muestra.

---

## 5. Calendario grande de reservas y citas (vista semanal)

La pestaña **Reservas y Citas → Calendario grande** muestra una tabla semanal:

- 7 columnas (lunes a domingo) y filas por hora, de la hora de inicio a la hora de fin configurada.
- Cada cliente tiene uno de **5 colores** para distinguir sus citas de un vistazo.
- Clic en un espacio libre: abre la reserva nueva con la fecha y hora ya cargadas.
- Clic en un bloque: abre el detalle (cliente, servicio, habitación, pago) y permite cambiar el estado, recordar por WhatsApp, confirmar el pago o abrir el historial clínico.
- En hoteles, una estadía de varias noches ocupa todos los días del rango, con llegada y salida marcadas.

---

## 6. Recordatorios por WhatsApp

Los recordatorios salen solos solo si el equipo tiene OpenWA conectado. El archivo `.env` debe tener `OPENWA_BASE_URL` con la dirección de OpenWA y `OPENWA_API_KEY`.

Si `OPENWA_BASE_URL` está vacía, el bot trabaja en modo simulado: **no entrega mensajes reales**. En ese caso el panel ya no dice "enviado"; abre **WhatsApp Web** con el texto listo para que lo envíes desde el teléfono.

Ajustes: **Reservas y Citas → Configuración → Enviar recordatorio automático**. El envío automático revisa las citas de hoy y de mañana una vez al día.

---

## 7. Historial médico: control y plan de tratamiento

Dentro de la ficha clínica del paciente, el médico puede:

- Registrar la consulta y dejar la fecha del **próximo control**.
- Pulsar **Agendar control / revisión** en cualquier registro: elige fecha y hora, y se crea la cita en la agenda (con aviso al paciente si OpenWhatsApp está conectado).
- Crear un **plan de tratamiento** y pulsar **Agendar sesiones**: elige primera fecha, hora, frecuencia y número de sesiones. El sistema busca cupo y mueve la sesión al día cercano si está ocupado.

---

## Solución rápida de problemas comunes

| Problema | Causa probable | Solución |
| :--- | :--- | :--- |
| **`docker --context kiri` no responde** | El motor de Kiri está apagado o cambió de puerto. | Abre la app de Kiri y confirma que escucha en `127.0.0.1:8080`. |
| **`network armscroll_plataforma-net not found`** | Máquina nueva, red aún no creada. | Ejecuta el paso 0: `docker --context kiri network create armscroll_plataforma-net`. |
| **No se ven los cambios nuevos** | Hay contenedores duplicados ocupando el puerto `8080` o la imagen no se reconstruyó. | Ejecuta `docker --context kiri ps -a`, elimina contenedores sueltos con `docker --context kiri rm -f <nombre>` y vuelve a correr el paso 2. |
| **Error `unable to determine transport target for "pino-pretty"`** | Falta la variable `NODE_ENV=production` al iniciar el contenedor. | Verifica que el comando `docker run` incluya `-e NODE_ENV=production`. |
| **Error `ERR_EMPTY_RESPONSE` en el navegador** | El servidor arrancó en el puerto `3000` en lugar del `8080`. | Verifica que el comando `docker run` incluya `-e PORT=8080 -e HOST=0.0.0.0`. |
| **`docker compose` falla en PowerShell** | Seguridad de Windows (Smart App Control) bloquea ejecutables sin firma de GitHub. | Usa siempre el comando directo del **Paso 2** con `docker --context kiri`. |
| **El calendario sale vacío** | No hay citas en esa semana o el tipo de negocio es "General"/"Restaurante". | Usa las flechas de semana o el botón **Hoy**; el calendario grande se activa en Clínica, Hotel y Salón. |
| **El recordatorio dice enviado pero no llega** | No hay OpenWA conectado (`OPENWA_BASE_URL` vacía) y se usaba el modo simulado. | Configura `OPENWA_BASE_URL` y `OPENWA_API_KEY` en `.env`, reinicia el contenedor y vuelve a enviar. Mientras tanto usa el enlace de WhatsApp Web que abre el panel. |
