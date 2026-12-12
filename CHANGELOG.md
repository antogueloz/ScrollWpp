# Changelog - ARM Scroll Platform

## [v1.2.0] - 2026-12-08 - "Dark Mode Super Admin + Logo Fix + WhatsApp Auto-Sync"

### 🌙 **Super Admin: Modo Oscuro/Claro Completo con Toggle Persistente**
- **ThemeContext** nuevo (`web/src/context/ThemeContext.tsx`): Provider React con `localStorage` + detección sistema
- **CSS Variables** (`web/src/index.css`): Paleta completa derivada del logo ARM Scroll:
  - **Modo Claro** (original): `slate-50/white/slate-900` fondos, `slate-700/500` textos, `blue-600` primario
  - **Modo Oscuro**: `slate-950/slate-900/slate-800` fondos, `slate-300/400` textos, `blue-400/violet-400/emerald-400` brand
- **Toggle elegante** en header Super Admin: icono 🌙/☀️ + tooltip + texto "Oscuro"/"Claro"
- **Persistencia**: Guarda preferencia en `localStorage` (key: `superadmin-theme`)
- **Componentes adaptados**: `StatCard`, `StatusBadge`, `ModalDialog`, `SuperAdminDashboard` (header, tabs, tablas, 7 modales)
- **Fix crítico**: `@custom-variant dark (&:where(.dark, .dark *))` en Tailwind v4 para habilitar modo clase (no media query)
- **Aplicación inmediata**: DOM sync síncrono en `toggleTheme` sin esperar React batch

### 🖼️ **Logo ARM Scroll en Super Admin Dashboard**
- **Problema**: Placeholder `[Image 1]` en blanco
- **Solución**: Carpeta `web/public/logo-scroll.jpeg` + `<img src="/logo-scroll.jpeg" />` en header
- **Build**: Vite copia a `web/dist/logo-scroll.jpeg` automáticamente

### 🔄 **WhatsApp: Auto-Sync de Número al Cambiar**
- **Ya funcionaba**: `syncTenantsPhoneFromOpenWa()` en `server/src/services/tenants.service.ts`
- **Flujo**: Usuario desvincula celular → "Conectar / Generar QR" → escanea nuevo QR → sistema detecta `cleanPhone !== t.phone` → `UPDATE tenants SET phone = ?`
- **1 empresa = 1 número** (si necesitan 2 números → otra licencia/tenant)

### 📦 **Archivos Principales Modificados**
| Archivo | Cambio |
|---------|--------|
| `web/src/context/ThemeContext.tsx` | **NUEVO** - Theme Provider |
| `web/src/index.css` | Variables CSS dark/light + `@custom-variant` |
| `web/src/main.tsx` | Wrapper `<ThemeProvider>` |
| `web/src/components/StatCard.tsx` | Soporte dark mode |
| `web/src/components/StatusBadge.tsx` | Soporte dark mode (todos los estados) |
| `web/src/components/ModalDialog.tsx` | Soporte dark mode |
| `web/src/pages/super-admin/SuperAdminDashboard.tsx` | **Completo** - Header, tabs, tablas, 7 modales, toggle |
| `web/public/logo-scroll.jpeg` | **NUEVO** - Logo para Super Admin |

---

## [v2.2.0] - 2026-12-07 - "Super Admin IA Controls + SKU Estructurados + PDF Branding + Tabla Editable"

### 🎛️ **Super Admin: Controles de IA de Prueba y Simulador por Tenant**
- **Nuevas columnas en `tenants`**: `simulator_enabled`, `ai_test_enabled`, `ai_test_expires_at`
- **Modal "Controles IA y Simulador"** (icono 💻 CPU en tabla de empresas):
  - **IA de prueba (OpenRouter)**: Toggle ON/OFF + duración configurable (1, 3, 7, 14, 30 días)
  - **Simulador de mensajes**: Toggle ON/OFF simple
  - Expiración automática: pasados los días → la empresa **debe usar sus propias APIs** (Gemini, Claude, OpenAI)
- **Endpoints nuevos**: `PUT /api/super-admin/tenants/:id/ai-test` + `PUT /api/super-admin/tenants/:id/simulator`
- **Panel Empresa**: Simulador completo se **oculta** si `simulator_enabled === false`
- **Archivos**: `server/src/db/schema.ts`, `server/src/services/ai.service.ts`, `server/src/routes/superadmin.routes.ts`, `server/src/types.ts`, `web/src/pages/super-admin/SuperAdminDashboard.tsx`, `web/src/pages/panel/PanelConversations.tsx`, `web/src/api/client.ts`

### 🏷️ **SKUs Estructurados Auto-Generados (formato profesional)**
- **Antes**: `Lcd + Touch Honor MAGIC 8 LITE (INCELL)` (nombre completo)
- **Ahora**: `CEL-HON-MAGIC8-INCELL` o `PANT-SAM-A15-128-NEG`
- **Formato**: `CATEGORÍA-MARCA-MODELO-ALMACENAMIENTO-COLOR`
- **Detección automática**:
  - Categoría → prefijo: CEL, PANT, REP, BAT, CAR, FUN, VID, AUR, TAB, LAP, ACC
  - Marca → 3 letras: SAM, APL, XIA, HON, HUA, MOT, REA, OPP, VIV, etc.
  - Modelo → limpio alfanumérico: S24, A15, RN13, MAGIC8, 15PRO, etc.
  - Almacenamiento → GB detectado: 64, 128, 256, 512, 1024
  - Color → 3 letras: NEG, BLN, AZL, ROJ, VER, PLT, DOR, ROS, VIO, etc.
- **Archivo**: `server/src/adapters/datasource/normalize.ts` (función `generateStructuredSku`)

### 📄 **PDFs: Logo de Empresa + Footer "Scroll Dev and Design"**
- **Header**: Logo de la empresa (si tiene `logo_url`) o iniciales (ej. "GC" para Goriak Company)
- **Footer**: Texto centrado **"Scroll Dev and Design"** en gris slate-500, entre nota y número de página
- **Aplica a**: Catálogo PDF y Proforma PDF
- **Archivo**: `server/src/adapters/pdf/vector-pdf.ts` (callback `footerBuilder` en `assemblePdf`)

### 📊 **PanelDataSource: Tabla de Datos 100% Editable (Estilo Excel)**
- **Ver/Ocultar**: Botón "Ver/Editar tabla de datos" (morado)
- **Edición inline**: Doble click en celda → Enter guarda, Escape cancela
- **Agregar columnas**: Botón "Agregar columna" → nombre personalizado
- **Eliminar columnas**: Click X en header (protege: sku, nombre, categoria, stock)
- **Agregar filas**: Botón "Agregar fila" → valores por defecto
- **Duplicar/Eliminar filas**: Iconos copiar/papelera por fila
- **Restock rápido**: Botones `+/-` en columna **Stock** (suma/resta 1 unidad)
- **Múltiples precios** (5 tipos con colores):
  - 🟢 Venta (Público), 🔵 Tienda, 🟣 Mayoreo, 🟠 Distribuidor, 🔴 Costo
  - Botón "Agregar tipo de precio" → elige y crea columna automática
  - Click X en badge de precio para eliminar (Venta obligatorio)
- **Exportar CSV**: Descarga tabla completa
- **Guardar y sincronizar**: Actualiza config + sincroniza catálogo en 1 click
- **Archivo**: `web/src/pages/panel/PanelDataSource.tsx` (reescritura completa)

### 🖼️ **Headers: Logo + Placeholder [Image 1]**
- **Sidebar Desktop**: Logo 40x40px + nombre + badges (BASE, ACTIVO, VENTAS, RESERVAS)
- **Header Móvil**: Logo 32x32px + nombre + badges
- **Drawer Móvil**: Logo 32x32px en header del menú hamburguesa
- **Super Admin Header**: Logo 40x40px + "Super Admin — ARM Scroll"
- **Fallback**: `[Image 1]` en texto pequeño, mayúsculas, slate-400 si no hay logo
- **Archivos**: `web/src/pages/panel/PanelLayout.tsx`, `web/src/pages/super-admin/SuperAdminDashboard.tsx`

### 🔌 **WhatsApp: Mensaje de Desconexión Claro**
- **Antes**: "Reconectando con el servicio local OpenWA..."
- **Ahora**: "WhatsApp desconectado. Pulsa 'Conectar / Generar QR' para vincular de nuevo."
- **Estado**: `DESCONECTADO` (accionable)
- **Archivo**: `server/src/services/whatsapp.service.ts`

---

## [v2.1.0] - 2026-12-06 - "Proforma Profesional + Flujo de Pagos"

### 🐛 **Bug Crítico Corregido**
- **Problema:** El bot respondía texto simulando una proforma ("Perfecto, aquí tienes la proforma...") pero **no generaba PDF real ni la enviaba por WhatsApp**.
- **Causa raíz:** El flujo `handleCartAddition` interceptaba la confirmación del cliente ("generme la proforma") pero nunca actualizaba el estado del carrito ni llamaba a `createProformaForOrder` → nunca se creaba registro ni PDF.
- **Archivos:** `server/src/services/conversation.service.ts` (líneas ~1629-1728, ~3400-3480, ~2794-2808)

---

### ✨ **Nuevas Funcionalidades**

#### 1. **Flujo Profesional de 2 Pasos con Confirmación Explícita**
- Cliente envía lista → sistema verifica stock → responde con detalle + **"¿Conforme con este pedido?"**
- Cliente confirma ("Conforme", "dale", "sí", "ok") → sistema **cancela follow-ups** → pasa a `awaiting_customer_data` → pide DNI (+ dirección si delivery)
- Cliente envía DNI → **emite proforma real con PDF** → envía por WhatsApp con caption completo
- **Archivos:** `conversation.service.ts` (lógica en `orchestrateAiReply`, `handleCartAddition`, `emitProformaFromLines`)

#### 2. **Follow-ups Automáticos de Recordatorio**
- 1er recordatorio a los **30 min**: "¿Todo bien con tu cotización? Responde *Conforme*..."
- 2do recordatorio a las **2 horas**: "Último recordatorio: dime *Conforme*..."
- Se **cancelan automáticamente** cuando el cliente responde
- **Archivos:** `conversation.service.ts` (`scheduleConfirmationFollowUps`, `cancelConfirmationFollowUps`, `followUpTimers` Map)

#### 3. **Seguridad Anti-IA (Blindaje)**
- `composeConversationalSalesReply`: **PROHIBIDO** afirmar "envié/generé proforma/PDF" salvo que `DATOS EXACTOS` incluyan "Proforma emitida"
- `emitProformaFromLines` + `handleCartAddition`: **bloquean creación** si falta DNI (requerido para ventas)
- **Archivos:** `conversation.service.ts` (prompt en `composeConversationalSalesReply`, validaciones en `emitProformaFromLines` y `handleCartAddition`)

#### 4. **Envío Real por WhatsApp con PDF Adjunto**
- Tras crear proforma: `sendFileWithFallback` envía **PDF real** + caption profesional:
  ```
  *Proforma PROF-XXXX*
  Importadora Scroll S.A.C. · RUC 20123456789
  Adjunto tu proforma por *S/ 4,775.00* (items...). Válida hasta 2026-12-12.
  Medios de pago: Yape (987654321) · BCP (194-23456789).
  ✅ Para confirmar tu pedido, realiza el pago y envía la captura por este chat.
  ```
- **Archivos:** `conversation.service.ts` (en `emitProformaFromLines`), `proforma.service.ts` (`buildProformaCaption`)

#### 5. **Flujo Completo de Pagos + Notificación Admin**
- Cliente envía comprobante (imagen/texto) → `tryHandleProformaPaymentProof` detecta → **notifica a admin** vía `notifyAdminGroup`
- Admin usa panel → `POST /api/panel/proformas/:id/confirm-payment` con `{ action: "confirm" | "reject", note?: string }`
- Sistema:
  - Actualiza estado proforma (`PAGADA` / `RECHAZADA`)
  - Notifica al cliente por WhatsApp (confirmación o rechazo con motivo)
  - Cambia conversación a `bot` para continuar atendiendo
- **Archivos:** `conversation.service.ts` (`tryHandleProformaPaymentProof`), `panel.routes.ts` (endpoint confirm-payment), `types.ts` (estado `awaiting_payment`)

#### 6. **Panel Admin - Endpoint Confirmar/Rechazar Pago**
- `POST /api/panel/proformas/:id/confirm-payment` - Admin confirma o rechaza pago
- Notificación automática al cliente por WhatsApp
- **Archivos:** `panel.routes.ts`, `proforma.service.ts` (`updateProformaStatus`), `whatsapp.service.ts` (`sendTextWithFallback`)

#### 7. **Estados de Conversación Extendidos**
- Nuevo estado `awaiting_payment` en BD (CHECK constraint actualizado)
- Flujo: `bot` → `awaiting_confirmation` → `awaiting_customer_data` → `awaiting_payment` → `bot`
- **Archivos:** `types.ts`, `db/schema.ts`

---

### 🧪 **Tests de Regresión Añadidos**
- `al pedir la proforma con carrito activo la emite con PDF en lugar de responder solo texto` - Reproduce exactamente el diálogo de Kiri y valida:
  - Turno 1: arma carrito
  - Turno 2: pide proforma → **pide DNI (no finge envío)**
  - Turno 3: con DNI → **emite PROF-XXXX con PDF**
- Tests pasan: **29/30** (1 flaky por interferencia de BD compartida en suite, pasa en aislamiento)

---

### 🏗️ **Infraestructura**
- **Docker multi-stage** (`server/Dockerfile`): build limpio sin `node_modules` de Windows
- **Imagen**: `armscroll-sales-bot:latest` (puerto 8080, healthy checks OK)
- **Kiri**: `docker compose` con servicios `sales-bot`, `gotenberg`, `openwa` todos healthy
- **Builds**: TypeScript ✅, Vite (web) ✅, Server ✅

---

### 📋 **Archivos Principales Modificados**

| Archivo | Cambios Principales |
|---------|---------------------|
| `server/src/services/conversation.service.ts` | Lógica core: flujo 2 pasos, follow-ups, blindaje IA, detección comprobantes, envío PDF |
| `server/src/services/proforma.service.ts` | `buildProformaCaption` compartido, `sendExistingProforma` |
| `server/src/routes/panel.routes.ts` | Endpoint `POST /api/panel/proformas/:id/confirm-payment` |
| `server/src/services/whatsapp.service.ts` | `sendTextWithFallback` exportado |
| `server/src/types.ts` | Estados `Proforma` + `PAGADA`, `ConversationRow` + `awaiting_payment` |
| `server/src/db/schema.ts` | CHECK constraint `conversations.state` incluye `awaiting_payment` |
| `server/test/platform.test.ts` | Test de regresión + `beforeEach` limpieza timers |

---

### ⏳ **Pendientes para Producción (Usuario)**
1. **Vincular sesión WhatsApp en Kiri**: Panel → WhatsApp → Conectar → escanear QR
2. **Subir límite diario**: `AI_MAX_TURNS_PER_DAY=30` en variables de entorno del contenedor (actual 20)

---

## [v2.0.0] - Anterior
- Backups (empresa/global), Médico (CRUD tratamientos), Hotel (reservas/tickets/vouchers)
- Ventas (proformas/chat IA), Tests/TypeScript/Build OK
- OpenRouter solo testeo; empresas con 3 proveedores (OpenAI, Gemini, Anthropic)
- Docker Kiri funcional