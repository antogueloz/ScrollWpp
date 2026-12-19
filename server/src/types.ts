// Tipos de dominio compartidos (DTO universal de catálogo, perfil de negocio, etc.)

// ── DTO universal de catálogo (SPEC §4) ────────────────────────────────────
export interface CatalogItem {
  sku: string;
  nombre: string; // Ej. "Pantalla Samsung A15" o "Zapatilla Running"
  categoria: string; // Configurable por el cliente
  stock: number | null; // null = servicio sin stock físico
  precios: Record<string, number>; // Dinámico: ej. { distribuidor: 40.42, venta: 60.00 }
  atributos: Record<string, string>; // Dinámico: ej. { marca: "Samsung", modelo: "A15" }
}

// ── Tenant ─────────────────────────────────────────────────────────────────
export type TenantPlan = 'BASE' | 'PREMIUM';
export type TenantBillingCycle = 'PRUEBA' | 'MENSUAL' | 'TRIMESTRAL' | 'ANUAL' | 'PERSONALIZADO';
export type TenantStatus = 'ACTIVO' | 'PRUEBA' | 'VENCIDO' | 'SUSPENDIDO';
export type DataSourceType = 'mysql' | 'excel' | 'access' | 'postgresql' | 'firebase';

export type PaymentModality = 'yape_plin' | 'transferencia_bancaria' | 'interbancaria_cci' | 'otro';

export interface PaymentAccount {
  modalidad?: PaymentModality;
  tipo: string; // 'Yape' | 'Plin' | 'BCP' | 'Interbank' | 'CCI' | ...
  banco?: string;
  titular: string;
  numero: string;
  cci?: string;
}

export type BusinessMode = 'ventas' | 'reservas' | 'mixto';
export type ReservationVertical =
  | 'general'
  | 'clinica_medica'
  | 'hotel_hospedaje'
  | 'restaurante'
  | 'salon_servicio'
  | 'barber_estetica';
export type ReservationPaymentStatus = 'NO_REQUIERE' | 'PENDIENTE_PAGO' | 'COMPROBANTE_RECIBIDO' | 'PAGADO';

export interface HotelRoomType {
  nombre: string;
  cantidad: number;
  precio_noche: number;
  capacidad_personas?: number;
  descripcion?: string;
}

export interface HotelPromotion {
  nombre: string;
  descripcion?: string;
  precio: number;
  noches?: number;
  tipo_habitacion?: string;
  servicios_incluidos?: string[];
  vigencia?: string;
  personas?: number;
  activo?: boolean;
}

export interface BeautyServiceItem {
  nombre: string;
  categoria?: string;
  precio: number;
  duracion_min?: number;
  descripcion?: string;
  activo?: boolean;
}

export interface RestaurantDishItem {
  nombre: string;
  categoria?: string;
  precio: number;
  descripcion?: string;
  activo?: boolean;
}

export interface RestaurantExtraItem {
  nombre: string;
  categoria?: string;
  precio: number;
  activo?: boolean;
}

export interface ReservationExtraLine {
  nombre: string;
  cantidad: number;
  precio: number;
}

export interface ReservationSettings {
  /** Perfil/contexto de reservas: clinica_medica, hotel_hospedaje, restaurante, salon_servicio, barber_estetica o general */
  tipo_reserva?: ReservationVertical;
  /** Cómo llama el negocio a lo que se reserva: "Cita", "Mesa", "Turno", "Habitación"... */
  etiqueta?: string;
  /** Días hábiles: 0=Dom, 1=Lun ... 6=Sáb */
  dias?: number[];
  hora_inicio?: string; // "09:00"
  hora_fin?: string; // "20:00" (último inicio posible = hora_fin - duración)
  duracion_min?: number; // duración de cada turno
  capacidad?: number; // reservas simultáneas permitidas por franja
  anticipacion_min_horas?: number; // mínimo de horas de anticipación
  max_dias_adelante?: number; // hasta cuántos días adelante se puede reservar
  pide_personas?: boolean; // solicitar número de personas (restaurantes/hoteles)
  auto_confirmar?: boolean; // true = CONFIRMADA directa; false = PENDIENTE hasta que el negocio confirme
  auto_recordatorio?: boolean; // enviar recordatorio automático por WhatsApp antes de cada cita
  servicios?: string[]; // servicios ofrecidos (opcional)
  zona_horaria?: string; // IANA, por defecto America/Lima
  /** Exige pago o adelanto obligatorio para confirmar la reserva (obligatorio en hotel_hospedaje) */
  requiere_pago?: boolean;
  /** Modalidad de cobro previo: 'precio_completo' (servicio + extras) o 'adelanto_fijo' (monto fijo + extras) */
  pago_modalidad?: 'precio_completo' | 'adelanto_fijo';
  /** Tarifa o adelanto base referencial (por noche en hotel o por cita) */
  monto_adelanto?: number;
  /** Política o instrucción breve de pago para reservas */
  politica_pago?: string;
  /** Hora estándar de check-in en hoteles (ej. "14:00") */
  hora_checkin?: string;
  /** Hora estándar de check-out en hoteles (ej. "12:00") */
  hora_checkout?: string;
  /** Habilita captura de motivo de consulta/alergias e historial clínico */
  captura_historial_clinico?: boolean;
  /** Unidades / cuartos físicos en hoteles (ej. ["Hab. 101", "Hab. 201", "Suite 301"]) */
  habitaciones_unidades?: string[];
  /** Calidades / tipos de habitación con cantidad y tarifa por noche */
  habitaciones_tipos?: HotelRoomType[];
  /** Promociones o paquetes configurados para reservas/hotel/barbería */
  promociones?: HotelPromotion[];
  /** Catálogo de servicios, cortes o tratamientos (Barber & Centro Estético) */
  servicios_catalogo?: BeautyServiceItem[];
  /** Carta / menú de platillos con precio (Restaurante) */
  platillos_menu?: RestaurantDishItem[];
  /** Adicionales, guarniciones o extras con precio (Restaurante) */
  adicionales_menu?: RestaurantExtraItem[];
}

export interface BusinessProfile {
  rubro?: string;
  tono?: string;
  horarios?: string;
  direccion?: string;
  politicas_envio?: string;
  cuentas_pago?: PaymentAccount[];
  notas_adicionales?: string;
  vigencia_proforma_dias?: number;
  /** Qué hace el bot: solo ventas (proformas), solo reservas, o ambas */
  modo_negocio?: BusinessMode;
  reservas?: ReservationSettings;
  /** Teléfonos WhatsApp del odontólogo/secretaria/encargado para recibir avisos directos */
  notificar_telefonos?: string[];
  /** Correo personal del dueño (Gmail / Hotmail) para enviar credenciales de acceso */
  contacto_email?: string;
  /** WhatsApp personal del dueño para enviar credenciales de acceso */
  contacto_telefono?: string;
  /** True cuando el administrador ocultó el mensaje de bienvenida inicial */
  onboarding_completed?: boolean;
  /** Qué columnas/campos se incluyen en el Catálogo PDF enviado por WhatsApp */
  catalogo_pdf?: CatalogPdfConfig;
  /** Reglas de descuento por cantidad / volumen */
  reglas_descuento?: VolumeDiscountRule[];
  /** Política de calificación Importador vs Técnico en Ventas */
  politica_precios?: SalesPricingPolicy;
}

export type PriceTierType = 'minoreo' | 'mayoreo' | 'fijo';

export interface PriceColumnMeta {
  label?: string;
  tier: PriceTierType;
}

export interface SalesPricingPolicy {
  preguntar_tipo_cliente?: boolean;
  /** Cantidad mínima de modelos distintos para tarifa Importador / Mayoreo (default 5 = más de 4 modelos) */
  mayoreo_min_modelos?: number;
  /** Cantidad mínima de unidades por cada modelo para tarifa Importador / Mayoreo (default 6 = más de 5 unidades c/u) */
  mayoreo_min_unidades_por_modelo?: number;
}

export interface CatalogPdfConfig {
  habilitado?: boolean;
  solo_con_stock?: boolean;
  mostrar_marca?: boolean;
  mostrar_modelo?: boolean;
  mostrar_calidad?: boolean;
  mostrar_stock?: boolean;
  mostrar_precio?: boolean;
  mostrar_descuentos?: boolean;
  mostrar_sku?: boolean;
  mostrar_nombre?: boolean;
}

export interface VolumeDiscountRule {
  id: string;
  activo: boolean;
  aplica_a: 'todo' | 'categoria' | 'sku';
  valor_filtro?: string;
  cantidad_minima: number;
  tipo_descuento: 'porcentaje' | 'monto_fijo_unidad';
  valor_descuento: number;
}

export interface EnabledTools {
  enviar_comprobante_pago?: boolean;
  [key: string]: boolean | undefined;
}

export interface TenantRow {
  id: string;
  name: string;
  slug: string;
  ruc: string | null;
  phone: string | null;
  email: string | null;
  logo_url: string | null;
  currency_symbol: string;
  openwa_session_id: string | null;
  // UUID que OpenWA asigna a la sesión (llega como sessionId en los webhooks)
  openwa_uuid: string | null;
  admin_whatsapp_group_id: string | null;
  plan: TenantPlan;
  billing_cycle: TenantBillingCycle;
  status: TenantStatus;
  valid_from: string | null;
  valid_until: string | null;
  business_profile: string;
  data_source_type: DataSourceType | null;
  data_source_config_enc: string | null;
  enabled_tools: string;
  panel_password_hash: string | null;
  ai_config_enc?: string | null;
  login_count?: number;
  igv_enabled: number;
  igv_rate: number;
  created_at: string;
  updated_at: string;
  simulator_enabled?: number;
  ai_test_enabled?: number;
  ai_test_expires_at?: string | null;
}

export interface Tenant extends Omit<TenantRow, 'business_profile' | 'enabled_tools'> {
  business_profile: BusinessProfile;
  enabled_tools: EnabledTools;
}

export function parseTenant(row: TenantRow): Tenant {
  let bp: BusinessProfile = {};
  let tools: EnabledTools = {};
  try {
    bp = JSON.parse(row.business_profile || '{}');
  } catch {
    /* perfil vacío */
  }
  try {
    tools = JSON.parse(row.enabled_tools || '{}');
  } catch {
    /* tools vacías */
  }
  return { ...row, business_profile: bp, enabled_tools: tools };
}

// ── Conversación ───────────────────────────────────────────────────────────
export interface CustomerRow {
  id: string;
  tenant_id: string;
  wa_id: string;
  name: string | null;
  phone?: string | null;
  dni_ruc?: string | null;
  ruc?: string | null;
  address?: string | null;
  email?: string | null;
  notes?: string | null;
  alergias?: string | null;
  antecedentes_medicos?: string | null;
  fecha_nacimiento?: string | null;
  grupo_sanguineo?: string | null;
  registered_at?: string | null;
  updated_at?: string | null;
  created_at?: string;
}

export interface PanelNotificationRow {
  id: string;
  tenant_id: string;
  kind: string;
  title: string;
  body: string;
  is_read: number;
  created_at: string;
}

export interface ConversationRow {
  id: string;
  tenant_id: string;
  customer_id: string;
  chat_id: string;
  state: 'bot' | 'handoff';
  turns_date: string | null;
  turns_today: number;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  context?: string | null;
  created_at: string;
}

export interface ReservationRow {
  id: string;
  tenant_id: string;
  conversation_id: string | null;
  customer_id: string | null;
  codigo: string;
  customer_name: string | null;
  customer_phone: string | null;
  customer_dni?: string | null;
  customer_address?: string | null;
  reminded_at?: string | null;
  reminded_day_before_at?: string | null;
  reminded_hour_before_at?: string | null;
  servicio: string | null;
  fecha: string;
  hora: string;
  duracion_min: number;
  personas: number;
  noches: number;
  fecha_salida: string | null;
  payment_status: ReservationPaymentStatus;
  payment_amount: number | null;
  payment_ref: string | null;
  promocion: string | null;
  ticket_numero?: string | null;
  habitacion_unidad?: string | null;
  tipo_promocion?: string | null;
  voucher_path: string | null;
  voucher_mime?: string | null;
  ticket_pdf_path: string | null;
  motivo_consulta: string | null;
  extras_json?: string | null;
  notas: string | null;
  status: 'PENDIENTE' | 'CONFIRMADA' | 'CANCELADA' | 'COMPLETADA' | 'NO_ASISTIO';
  source: 'whatsapp' | 'panel';
  created_at: string;
  updated_at: string;
}

export type MedicalTreatmentStatus = 'EN_CURSO' | 'COMPLETADO' | 'PAUSADO' | 'CANCELADO';

export interface MedicalTreatmentRow {
  id: string;
  tenant_id: string;
  customer_id: string;
  nombre: string;
  especialidad: string | null;
  profesional: string | null;
  diagnostico_base: string | null;
  plan_detalle: string | null;
  sesiones_totales: number;
  sesiones_realizadas: number;
  costo_total: number;
  monto_abonado: number;
  estado: MedicalTreatmentStatus;
  fecha_inicio: string;
  fecha_fin_estimada: string | null;
  notas: string | null;
  created_at: string;
  updated_at: string;
}

export interface OdontogramToothEntry {
  tooth: number;
  toothType: string;
  status: string;
  exceptionality?: string;
  note?: string;
}

export interface BodyMapZoneEntry {
  zoneId: string;
  zoneLabel: string;
  view: 'anterior' | 'posterior';
  finding: string;
  severity?: 'leve' | 'moderada' | 'severa';
  note?: string;
}

export type ClinicalChartData =
  | { kind: 'odontograma'; teeth: OdontogramToothEntry[] }
  | { kind: 'cuerpo'; zones: BodyMapZoneEntry[] };

export interface MedicalRecordRow {
  id: string;
  tenant_id: string;
  customer_id: string;
  reservation_id: string | null;
  treatment_id?: string | null;
  fecha: string;
  especialidad: string | null;
  motivo_consulta: string | null;
  antecedentes_alergias: string | null;
  signos_vitales?: string | null;
  diagnostico: string | null;
  tratamiento: string | null;
  receta_medica?: string | null;
  indicaciones: string | null;
  proxima_cita: string | null;
  profesional: string | null;
  chart_data?: string | null;
  created_at: string;
  updated_at: string;
}

export interface MedicalRecordAttachmentRow {
  id: string;
  tenant_id: string;
  medical_record_id: string;
  customer_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  path: string;
  description: string | null;
  uploaded_at: string;
}

export interface MedicalRecordAttachment extends MedicalRecordAttachmentRow {
  url: string; // URL temporal para acceso
}

export interface MessageRow {
  id: string;
  tenant_id: string;
  conversation_id: string;
  direction: 'in' | 'out' | 'system';
  kind: 'text' | 'image' | 'file' | 'proforma' | 'system';
  body: string | null;
  payload: string | null;
  created_at: string;
}

export interface ProformaItemSnapshot {
  sku: string;
  nombre: string;
  cantidad: number;
  precio_unitario: number;
  precio_key: string;
}

export type ProformaPaymentStatus = 'PENDIENTE' | 'EN_VERIFICACION' | 'PAGADO' | 'AUN_NO_LLEGA';
export type ProformaDispatchStatus = 'SIN_DESPACHO' | 'PARA_ENVIAR' | 'ENVIADO';

export interface ProformaRow {
  id: string;
  tenant_id: string;
  conversation_id: string | null;
  customer_id: string | null;
  numero: string;
  customer_name: string | null;
  customer_phone: string | null;
  customer_dni?: string | null;
  customer_ruc?: string | null;
  delivery_address?: string | null;
  stock_deducted?: number;
  sold_at?: string | null;
  items: string;
  subtotal: number;
  discount?: number;
  discount_label?: string | null;
  tax: number;
  total: number;
  currency_symbol: string;
  status: 'BORRADOR' | 'ENVIADA' | 'ACEPTADA' | 'RECHAZADA' | 'CERRADA';
  payment_status?: ProformaPaymentStatus;
  dispatch_status?: ProformaDispatchStatus;
  payment_method?: string | null;
  payment_ref?: string | null;
  voucher_path?: string | null;
  voucher_mime?: string | null;
  payment_reminded?: number;
  pdf_path: string | null;
  valid_until: string | null;
  created_at: string;
  updated_at: string;
}

export interface Proforma extends Omit<ProformaRow, 'items'> {
  items: ProformaItemSnapshot[];
}

export function parseProforma(row: ProformaRow): Proforma {
  let items: ProformaItemSnapshot[] = [];
  try {
    items = JSON.parse(row.items || '[]');
  } catch {
    /* items vacíos */
  }
  return { ...row, items };
}

// ── Evento de mensaje entrante (normalizado desde el webhook de OpenWA o del mock dev) ──
export interface InboundEvent {
  /** sessionId del webhook de OpenWA: el UUID de la sesión. */
  sessionId: string;
  messageId: string;
  chatId: string; // ej. 519xxxxxxxx@c.us
  senderWaId: string; // teléfono del remitente sin sufijo (o su id @lid si OpenWA no lo resolvió)
  senderPhone?: string;
  /** JID crudo del remitente (útil cuando es un @lid). */
  rawSender?: string;
  senderName?: string;
  text: string;
  isGroup: boolean;
  fromMe: boolean;
  hasMedia: boolean;
  mediaBase64?: string;
  mediaMimeType?: string;
}
