# SPEC_FASE1.md — Plataforma Multi-Tenant de Ventas por WhatsApp con IA + Super Admin (Fase 1)

## 1. Objetivo del Proyecto
Construir un sistema **multi-tenant, versátil y self-hosted** para automatizar atención y ventas entrantes por WhatsApp (sin spam) adaptable a **cualquier rubro de negocio** (importadoras, tiendas, ferreterías, servicios, etc.).
El sistema debe:
1. Gestionar múltiples empresas (tenants) y sus licencias desde un panel **Super Admin** (control de vigencia, renovación y suspensión automática).
2. Conectarse a los datos de cada empresa mediante **MySQL, Excel o Access** (Plan Base), bloqueando PostgreSQL/Firebase para Plan Premium.
3. Usar un **esquema de catálogo dinámico** (campos base + precios configurables + atributos por rubro) sin exponer jamás costos internos ni tablas sensibles.
4. Operar con **OpenRouter** (modelo gratuito para pruebas + fallback automático a modelo de pago).
5. Generar y enviar **proformas PDF** personalizadas con la marca de cada empresa y notificar al grupo personal de WhatsApp del dueño para el cierre.

---

## 2. Arquitectura y Stack Técnico
- **Gateway WhatsApp:** `OpenWA` (https://github.com/rmyndharis/OpenWA) con motor **Baileys** (multi-sesión: 1 sesión por empresa).
- **Backend + Panel Web:** Node.js 20+ con TypeScript, Express/Fastify y frontend ligero (React + Vite + Tailwind) para:
  - `/super-admin`: Gestión de empresas y licencias.
  - `/panel`: Configuración básica de cada empresa (datos de negocio, cuentas de pago, categorías/precios extra, subida de Excel/Access).
- **Generador de PDF:** `Gotenberg` (Docker HTML -> PDF).
- **Base de Datos Propia (Licencias + Semilla CRM):** SQLite (`better-sqlite3` o Prisma) con tablas `tenants`, `customers`, `conversations`, `messages`, `proformas`.
- **Despliegue:** `docker-compose.yml` unificado (`openwa`, `gotenberg`, `sales-bot`).

---

## 3. Módulo Super Admin y Control de Licencias

### Tabla `tenants`
- `id`, `name`, `slug`, `ruc`, `phone`, `email`, `logo_url`, `currency_symbol` (default `'S/'`)
- `openwa_session_id` (único por empresa)
- `admin_whatsapp_group_id` (grupo de WhatsApp del dueño para avisos de cierre)
- `plan`: `'BASE' | 'PREMIUM'`
- `billing_cycle`: `'PRUEBA' | 'MENSUAL' | 'TRIMESTRAL' | 'ANUAL' | 'PERSONALIZADO'`
- `status`: `'ACTIVO' | 'PRUEBA' | 'VENCIDO' | 'SUSPENDIDO'`
- `valid_from` (DATE), `valid_until` (DATE)
- `business_profile` (JSON: rubro, tono de voz, horarios, dirección, políticas de envío, cuentas de pago Yape/Plin/Bancos)
- `data_source_type`: `'mysql' | 'excel' | 'access' | 'postgresql' | 'firebase'`
- `data_source_config` (JSON cifrado: credenciales DB o ruta de archivo + mapeo de columnas)
- `enabled_tools` (JSON: ej. `{"enviar_comprobante_pago": true}`)

### Reglas del Super Admin
1. Login JWT (`SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`).
2. Crear/editar tenants, asignar plan (`BASE` / `PREMIUM`), definir vigencia (+7d, +30d, +90d, +365d o fecha exacta), renovar, suspender y reactivar.
3. **Guard de Licencia en Tiempo Real:** Antes de procesar cualquier webhook de OpenWA para un `sessionId`, verificar `status` y `valid_until`. Si está vencida o suspendida, marcar `VENCIDO` y **no responder ni consumir tokens de IA**.

---

## 4. Capa de Datos Versátil (Multi-Rubro + Mínimo Privilegio)

Todos los conectores implementan `DataSourceAdapter` y normalizan los registros de cualquier negocio a este DTO universal:

```ts
export interface CatalogItem {
  sku: string;
  nombre: string;                     // Ej. "Pantalla Samsung A15" o "Zapatilla Running"
  categoria: string;                  // Configurable por el cliente
  stock: number | null;               // null = servicio sin stock físico
  precios: Record<string, number>;    // Dinámico: ej. { distribuidor: 40.42, venta: 60.00 }
  atributos: Record<string, string>;  // Dinámico: ej. { marca: "Samsung", modelo: "A15", calidad: "Incell C/M" }
}
```
