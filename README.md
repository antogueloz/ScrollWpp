# Plataforma Multi-Tenant de Ventas por WhatsApp con IA + Super Admin (Fase 1)

Sistema **multi-tenant y self-hosted** para automatizar la atención y ventas entrantes por WhatsApp (sin spam), adaptable a cualquier rubro comercial y compatible con **Kiri (`libracoder/kiri`)**.

## Seguridad y Acceso Inicial

- **Super Admin (`/super-admin/login`)**: las credenciales se definen únicamente en variables de entorno privadas (`.env` en servidor o mediante `scroll-admin` en Termux) y pueden rotarse desde el botón **Mi Clave**.
- **Empresas (`/panel/login`)**: la plataforma inicia sin empresas creadas por defecto (`0 empresas`). Cada empresa se registra desde el panel de Super Admin con su contraseña generada aleatoriamente.

---

## Despliegue con Kiri (`libracoder/kiri`)

Este proyecto está configurado para ejecutarse en **Kiri** usando `docker-compose.yml`:

1. Copia `.env.example` a `.env` y ajusta si deseas tus secretos y `OPENROUTER_API_KEY` (si dejas `OPENROUTER_API_KEY` vacía, el bot funciona igual con el motor local por reglas y catálogo).
2. Levanta los tres contenedores (`sales-bot`, `openwa` y `gotenberg`):

```bash
npm run kiri:up
# equivalente a: kiri compose up -d --build
```

3. Verifica el estado y logs:

```bash
npm run kiri:ps
npm run kiri:logs
```

4. Accesos:
   - **Panel Super Admin**: `http://127.0.0.1:8080/super-admin` (o `http://sales-bot.<proyecto>.kiri.local/super-admin`)
   - **Panel de Empresa**: `http://127.0.0.1:8080/panel`
   - **API OpenWA**: `http://127.0.0.1:2785`

> **Compatibilidad Kiri:** Todos los servicios y healthchecks usan direcciones IPv4 explícitas (`0.0.0.0` / `127.0.0.1`) y OpenWA está configurado con `SSRF_ALLOWED_HOSTS=sales-bot,127.0.0.1,host.docker.internal` para entregar webhooks sin bloqueos dentro de `plataforma-net`.

---

## Desarrollo Local y Pruebas de APIs (sin contenedores)

1. Instala dependencias:

```bash
npm run install:all
```

2. Inicializa la base de datos con `Importadora Scroll S.A.C.`:

```bash
npm run seed
```

3. Inicia backend y frontend:

```bash
npm run dev:server
npm run dev:web
```

4. Pruebas automatizadas y simulación E2E:

```bash
npm test
npm run build
npm run simulate
```

## Cómo Probar las Conexiones desde los Dashboards

- En **`/super-admin`**: la tarjeta **Estado de APIs y Contenedores** muestra en tiempo real la conexión con SQLite/FTS5, OpenWA (`:2785` o Modo Mock), Gotenberg PDF y OpenRouter (con botón **Probar OpenRouter IA**). Además cada empresa tiene el botón **Probar Bot** para simular mensajes y verificar el guard de licencia.
- En **`/panel/conversaciones`**: usa el **Simulador de mensaje entrante** con botones rápidos para probar consultas de catálogo, generación real de proformas PDF y recepción de comprobantes de pago.
