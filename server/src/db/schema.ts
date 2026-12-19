import type { SqliteDb } from './index.js';

const DDL = `
CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  ruc TEXT,
  phone TEXT,
  email TEXT,
  logo_url TEXT,
  currency_symbol TEXT NOT NULL DEFAULT 'S/',
  -- Nombre lógico de la sesión (único por empresa). En OpenWA se crea una sesión con este nombre.
  openwa_session_id TEXT UNIQUE,
  -- UUID que OpenWA asigna a la sesión; llega en el webhook como sessionId.
  openwa_uuid TEXT,
  admin_whatsapp_group_id TEXT,
  plan TEXT NOT NULL DEFAULT 'BASE' CHECK (plan IN ('BASE','PREMIUM')),
  billing_cycle TEXT NOT NULL DEFAULT 'PRUEBA' CHECK (billing_cycle IN ('PRUEBA','MENSUAL','TRIMESTRAL','ANUAL','PERSONALIZADO')),
  status TEXT NOT NULL DEFAULT 'PRUEBA' CHECK (status IN ('ACTIVO','PRUEBA','VENCIDO','SUSPENDIDO')),
  valid_from TEXT,
  valid_until TEXT,
  business_profile TEXT NOT NULL DEFAULT '{}',
  data_source_type TEXT CHECK (data_source_type IN ('mysql','excel','access','postgresql','firebase')),
  data_source_config_enc TEXT,
  enabled_tools TEXT NOT NULL DEFAULT '{}',
  panel_password_hash TEXT,
  igv_enabled INTEGER NOT NULL DEFAULT 0,
  igv_rate REAL NOT NULL DEFAULT 0.18,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  wa_id TEXT NOT NULL,
  name TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, wa_id)
);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'bot' CHECK (state IN ('bot','handoff')),
  turns_date TEXT,
  turns_today INTEGER NOT NULL DEFAULT 0,
  last_inbound_at TEXT,
  last_outbound_at TEXT,
  created_at TEXT NOT NULL,
  UNIQUE (tenant_id, chat_id)
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('in','out','system')),
  kind TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text','image','file','proforma','system')),
  body TEXT,
  payload TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages (conversation_id, created_at);

CREATE TABLE IF NOT EXISTS proformas (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  numero TEXT NOT NULL,
  customer_name TEXT,
  customer_phone TEXT,
  items TEXT NOT NULL,
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  discount_label TEXT,
  tax REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  currency_symbol TEXT NOT NULL DEFAULT 'S/',
  status TEXT NOT NULL DEFAULT 'ENVIADA' CHECK (status IN ('BORRADOR','ENVIADA','ACEPTADA','RECHAZADA','CERRADA')),
  payment_status TEXT NOT NULL DEFAULT 'PENDIENTE',
  dispatch_status TEXT NOT NULL DEFAULT 'SIN_DESPACHO',
  payment_method TEXT,
  payment_ref TEXT,
  voucher_path TEXT,
  voucher_mime TEXT,
  payment_reminded INTEGER NOT NULL DEFAULT 0,
  pdf_path TEXT,
  valid_until TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, numero)
);

CREATE TABLE IF NOT EXISTS catalog_cache (
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  sku TEXT NOT NULL,
  nombre TEXT NOT NULL,
  categoria TEXT,
  stock REAL,
  precios TEXT NOT NULL DEFAULT '{}',
  atributos TEXT NOT NULL DEFAULT '{}',
  search_text TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (tenant_id, sku)
);

CREATE TABLE IF NOT EXISTS catalog_meta (
  tenant_id TEXT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  last_sync_at TEXT,
  items_count INTEGER NOT NULL DEFAULT 0,
  price_visibility TEXT NOT NULL DEFAULT '{}',
  sync_error TEXT
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  day TEXT NOT NULL,
  model TEXT NOT NULL,
  requests INTEGER NOT NULL DEFAULT 0,
  prompt_tokens INTEGER NOT NULL DEFAULT 0,
  completion_tokens INTEGER NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, day, model)
);

-- Deduplicación de webhooks (OpenWA entrega at-least-once)
CREATE TABLE IF NOT EXISTS webhook_events (
  idempotency_key TEXT PRIMARY KEY,
  session_id TEXT,
  created_at TEXT NOT NULL
);

-- Ajustes globales de la plataforma (claves IA cifradas AES-256-GCM)
CREATE TABLE IF NOT EXISTS platform_settings (
  key TEXT PRIMARY KEY,
  value_enc TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Reservas / citas (módulo de agenda por empresa)
CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  customer_id TEXT REFERENCES customers(id) ON DELETE SET NULL,
  codigo TEXT NOT NULL,
  customer_name TEXT,
  customer_phone TEXT,
  servicio TEXT,
  fecha TEXT NOT NULL,
  hora TEXT NOT NULL,
  duracion_min INTEGER NOT NULL DEFAULT 60,
  personas INTEGER NOT NULL DEFAULT 1,
  noches INTEGER NOT NULL DEFAULT 1,
  fecha_salida TEXT,
  payment_status TEXT NOT NULL DEFAULT 'NO_REQUIERE',
  payment_amount REAL,
  payment_ref TEXT,
  promocion TEXT,
  ticket_numero TEXT,
  habitacion_unidad TEXT,
  tipo_promocion TEXT,
  voucher_path TEXT,
  voucher_mime TEXT,
  ticket_pdf_path TEXT,
  motivo_consulta TEXT,
  notas TEXT,
  reminded_at TEXT,
  reminded_day_before_at TEXT,
  reminded_hour_before_at TEXT,
  status TEXT NOT NULL DEFAULT 'PENDIENTE' CHECK (status IN ('PENDIENTE','CONFIRMADA','CANCELADA','COMPLETADA','NO_ASISTIO')),
  source TEXT NOT NULL DEFAULT 'whatsapp' CHECK (source IN ('whatsapp','panel')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (tenant_id, codigo)
);
CREATE INDEX IF NOT EXISTS idx_reservations_tenant_fecha ON reservations (tenant_id, fecha, hora);
CREATE INDEX IF NOT EXISTS idx_reservations_tenant_fecha_status ON reservations (tenant_id, fecha, status);
CREATE INDEX IF NOT EXISTS idx_reservations_customer_fecha ON reservations (tenant_id, customer_id, fecha);
CREATE INDEX IF NOT EXISTS idx_reservations_payment_status ON reservations (tenant_id, payment_status, fecha);
CREATE INDEX IF NOT EXISTS idx_reservations_conversation ON reservations (conversation_id);
CREATE INDEX IF NOT EXISTS idx_reservations_habitacion ON reservations (tenant_id, habitacion_unidad, fecha);

-- Historial clínico / médico de pacientes (consultorios y clínicas)
CREATE TABLE IF NOT EXISTS medical_treatments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  nombre TEXT NOT NULL,
  especialidad TEXT,
  profesional TEXT,
  diagnostico_base TEXT,
  plan_detalle TEXT,
  sesiones_totales INTEGER NOT NULL DEFAULT 1,
  sesiones_realizadas INTEGER NOT NULL DEFAULT 0,
  costo_total REAL NOT NULL DEFAULT 0,
  monto_abonado REAL NOT NULL DEFAULT 0,
  estado TEXT NOT NULL DEFAULT 'EN_CURSO' CHECK (estado IN ('EN_CURSO','COMPLETADO','PAUSADO','CANCELADO')),
  fecha_inicio TEXT NOT NULL,
  fecha_fin_estimada TEXT,
  notas TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_medical_treatments_customer ON medical_treatments(tenant_id, customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS medical_records (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  reservation_id TEXT,
  treatment_id TEXT,
  fecha TEXT NOT NULL,
  especialidad TEXT,
  motivo_consulta TEXT,
  antecedentes_alergias TEXT,
  signos_vitales TEXT,
  diagnostico TEXT,
  tratamiento TEXT,
  receta_medica TEXT,
  indicaciones TEXT,
  proxima_cita TEXT,
  profesional TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_medical_records_customer ON medical_records(tenant_id, customer_id, fecha DESC, created_at DESC);

-- Adjuntos/imágenes para historial clínico (radiografías, fotos, resultados lab, etc.)
CREATE TABLE IF NOT EXISTS medical_record_attachments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  medical_record_id TEXT NOT NULL REFERENCES medical_records(id) ON DELETE CASCADE,
  customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  path TEXT NOT NULL,
  description TEXT,
  uploaded_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_medical_attachments_record ON medical_record_attachments(medical_record_id);
CREATE INDEX IF NOT EXISTS idx_medical_attachments_customer ON medical_record_attachments(tenant_id, customer_id);

-- Notificaciones internas del panel (reservas nuevas, proformas, comprobantes, handoff)
CREATE TABLE IF NOT EXISTS panel_notifications (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_panel_notifications_tenant ON panel_notifications (tenant_id, is_read, created_at DESC);

-- Productos solicitados por clientes que no existen en catálogo o tienen stock insuficiente
CREATE TABLE IF NOT EXISTS product_demand (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id TEXT,
  customer_id TEXT,
  customer_name TEXT,
  customer_phone TEXT,
  label TEXT NOT NULL,
  label_key TEXT NOT NULL,
  sku TEXT,
  cantidad INTEGER NOT NULL DEFAULT 1,
  reason TEXT NOT NULL CHECK (reason IN ('sin_modelo','agotado','stock_insuficiente')),
  status TEXT NOT NULL DEFAULT 'pendiente' CHECK (status IN ('pendiente','por_comprar','guardado','descartado')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_product_demand_tenant ON product_demand (tenant_id, status, label_key);
`;

const FTS_DDL = `
CREATE VIRTUAL TABLE IF NOT EXISTS catalog_fts USING fts5(
  tenant_id UNINDEXED,
  sku UNINDEXED,
  nombre,
  categoria,
  atributos_text
);
`;

// Columnas añadidas después de la primera versión del esquema (CREATE IF NOT EXISTS no las agrega).
const COLUMN_MIGRATIONS: { table: string; column: string; ddl: string }[] = [
  { table: 'tenants', column: 'openwa_uuid', ddl: 'ALTER TABLE tenants ADD COLUMN openwa_uuid TEXT' },
  // Configuración de IA propia de la empresa (cifrada): proveedor, API key y modelos
  { table: 'tenants', column: 'ai_config_enc', ddl: 'ALTER TABLE tenants ADD COLUMN ai_config_enc TEXT' },
  // Controles de Super Admin para testing IA y simulador
  { table: 'tenants', column: 'ai_test_enabled', ddl: 'ALTER TABLE tenants ADD COLUMN ai_test_enabled INTEGER NOT NULL DEFAULT 1' },
  { table: 'tenants', column: 'ai_test_expires_at', ddl: 'ALTER TABLE tenants ADD COLUMN ai_test_expires_at TEXT' },
  { table: 'tenants', column: 'simulator_enabled', ddl: 'ALTER TABLE tenants ADD COLUMN simulator_enabled INTEGER NOT NULL DEFAULT 1' },
  // Contexto conversacional persistente (borrador de reserva en curso, etc.)
  { table: 'conversations', column: 'context', ddl: "ALTER TABLE conversations ADD COLUMN context TEXT NOT NULL DEFAULT '{}'" },
  // Cartera / banco de clientes por empresa
  { table: 'customers', column: 'phone', ddl: 'ALTER TABLE customers ADD COLUMN phone TEXT' },
  { table: 'customers', column: 'dni_ruc', ddl: 'ALTER TABLE customers ADD COLUMN dni_ruc TEXT' },
  { table: 'customers', column: 'email', ddl: 'ALTER TABLE customers ADD COLUMN email TEXT' },
  { table: 'customers', column: 'notes', ddl: 'ALTER TABLE customers ADD COLUMN notes TEXT' },
  { table: 'customers', column: 'registered_at', ddl: 'ALTER TABLE customers ADD COLUMN registered_at TEXT' },
  { table: 'customers', column: 'updated_at', ddl: 'ALTER TABLE customers ADD COLUMN updated_at TEXT' },
  { table: 'customers', column: 'address', ddl: 'ALTER TABLE customers ADD COLUMN address TEXT' },
  { table: 'customers', column: 'ruc', ddl: 'ALTER TABLE customers ADD COLUMN ruc TEXT' },
  { table: 'customers', column: 'alergias', ddl: 'ALTER TABLE customers ADD COLUMN alergias TEXT' },
  { table: 'customers', column: 'antecedentes_medicos', ddl: 'ALTER TABLE customers ADD COLUMN antecedentes_medicos TEXT' },
  { table: 'customers', column: 'fecha_nacimiento', ddl: 'ALTER TABLE customers ADD COLUMN fecha_nacimiento TEXT' },
  { table: 'customers', column: 'grupo_sanguineo', ddl: 'ALTER TABLE customers ADD COLUMN grupo_sanguineo TEXT' },
  { table: 'reservations', column: 'customer_dni', ddl: 'ALTER TABLE reservations ADD COLUMN customer_dni TEXT' },
  { table: 'reservations', column: 'customer_address', ddl: 'ALTER TABLE reservations ADD COLUMN customer_address TEXT' },
  { table: 'reservations', column: 'reminded_at', ddl: 'ALTER TABLE reservations ADD COLUMN reminded_at TEXT' },
  { table: 'reservations', column: 'reminded_day_before_at', ddl: 'ALTER TABLE reservations ADD COLUMN reminded_day_before_at TEXT' },
  { table: 'reservations', column: 'reminded_hour_before_at', ddl: 'ALTER TABLE reservations ADD COLUMN reminded_hour_before_at TEXT' },
  { table: 'reservations', column: 'noches', ddl: 'ALTER TABLE reservations ADD COLUMN noches INTEGER NOT NULL DEFAULT 1' },
  { table: 'reservations', column: 'fecha_salida', ddl: 'ALTER TABLE reservations ADD COLUMN fecha_salida TEXT' },
  { table: 'reservations', column: 'payment_status', ddl: "ALTER TABLE reservations ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'NO_REQUIERE'" },
  { table: 'reservations', column: 'payment_amount', ddl: 'ALTER TABLE reservations ADD COLUMN payment_amount REAL' },
  { table: 'reservations', column: 'payment_ref', ddl: 'ALTER TABLE reservations ADD COLUMN payment_ref TEXT' },
  { table: 'reservations', column: 'promocion', ddl: 'ALTER TABLE reservations ADD COLUMN promocion TEXT' },
  { table: 'reservations', column: 'ticket_numero', ddl: 'ALTER TABLE reservations ADD COLUMN ticket_numero TEXT' },
  { table: 'reservations', column: 'habitacion_unidad', ddl: 'ALTER TABLE reservations ADD COLUMN habitacion_unidad TEXT' },
  { table: 'reservations', column: 'tipo_promocion', ddl: 'ALTER TABLE reservations ADD COLUMN tipo_promocion TEXT' },
  { table: 'reservations', column: 'voucher_path', ddl: 'ALTER TABLE reservations ADD COLUMN voucher_path TEXT' },
  { table: 'reservations', column: 'voucher_mime', ddl: 'ALTER TABLE reservations ADD COLUMN voucher_mime TEXT' },
  { table: 'reservations', column: 'ticket_pdf_path', ddl: 'ALTER TABLE reservations ADD COLUMN ticket_pdf_path TEXT' },
  { table: 'reservations', column: 'motivo_consulta', ddl: 'ALTER TABLE reservations ADD COLUMN motivo_consulta TEXT' },
  { table: 'reservations', column: 'extras_json', ddl: 'ALTER TABLE reservations ADD COLUMN extras_json TEXT' },
  { table: 'medical_records', column: 'treatment_id', ddl: 'ALTER TABLE medical_records ADD COLUMN treatment_id TEXT' },
  { table: 'medical_records', column: 'signos_vitales', ddl: 'ALTER TABLE medical_records ADD COLUMN signos_vitales TEXT' },
  { table: 'medical_records', column: 'receta_medica', ddl: 'ALTER TABLE medical_records ADD COLUMN receta_medica TEXT' },
  { table: 'medical_records', column: 'chart_data', ddl: 'ALTER TABLE medical_records ADD COLUMN chart_data TEXT' },
  { table: 'proformas', column: 'customer_dni', ddl: 'ALTER TABLE proformas ADD COLUMN customer_dni TEXT' },
  { table: 'proformas', column: 'customer_ruc', ddl: 'ALTER TABLE proformas ADD COLUMN customer_ruc TEXT' },
  { table: 'proformas', column: 'sold_at', ddl: 'ALTER TABLE proformas ADD COLUMN sold_at TEXT' },
  { table: 'proformas', column: 'delivery_address', ddl: 'ALTER TABLE proformas ADD COLUMN delivery_address TEXT' },
  { table: 'proformas', column: 'stock_deducted', ddl: 'ALTER TABLE proformas ADD COLUMN stock_deducted INTEGER NOT NULL DEFAULT 0' },
  { table: 'proformas', column: 'payment_status', ddl: "ALTER TABLE proformas ADD COLUMN payment_status TEXT NOT NULL DEFAULT 'PENDIENTE'" },
  { table: 'proformas', column: 'dispatch_status', ddl: "ALTER TABLE proformas ADD COLUMN dispatch_status TEXT NOT NULL DEFAULT 'SIN_DESPACHO'" },
  { table: 'proformas', column: 'payment_method', ddl: 'ALTER TABLE proformas ADD COLUMN payment_method TEXT' },
  { table: 'proformas', column: 'payment_ref', ddl: 'ALTER TABLE proformas ADD COLUMN payment_ref TEXT' },
  { table: 'proformas', column: 'voucher_path', ddl: 'ALTER TABLE proformas ADD COLUMN voucher_path TEXT' },
  { table: 'proformas', column: 'voucher_mime', ddl: 'ALTER TABLE proformas ADD COLUMN voucher_mime TEXT' },
  { table: 'proformas', column: 'payment_reminded', ddl: 'ALTER TABLE proformas ADD COLUMN payment_reminded INTEGER NOT NULL DEFAULT 0' },
  { table: 'proformas', column: 'discount', ddl: 'ALTER TABLE proformas ADD COLUMN discount REAL NOT NULL DEFAULT 0' },
  { table: 'proformas', column: 'discount_label', ddl: 'ALTER TABLE proformas ADD COLUMN discount_label TEXT' },
  { table: 'tenants', column: 'login_count', ddl: 'ALTER TABLE tenants ADD COLUMN login_count INTEGER NOT NULL DEFAULT 0' },
];

export interface DbFeatures {
  fts5: boolean;
}

let features: DbFeatures | null = null;

function hasColumn(db: SqliteDb, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return rows.some((r) => r.name === column);
}

export function runSchema(db: SqliteDb): DbFeatures {
  db.exec(DDL);
  for (const m of COLUMN_MIGRATIONS) {
    if (!hasColumn(db, m.table, m.column)) db.exec(m.ddl);
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_tenants_openwa_uuid ON tenants (openwa_uuid);');
  let fts5 = false;
  try {
    db.exec(FTS_DDL);
    db.prepare('INSERT INTO catalog_fts (tenant_id, sku, nombre) VALUES (?, ?, ?)').run('___probe___', 'probe', 'probe');
    db.prepare("DELETE FROM catalog_fts WHERE tenant_id = '___probe___'").run();
    fts5 = true;
  } catch {
    fts5 = false;
  }
  features = { fts5 };
  return features;
}

export function dbFeatures(): DbFeatures {
  if (!features) throw new Error('Esquema aún no inicializado');
  return features;
}
