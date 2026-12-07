# Changelog - ARM Scroll Platform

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