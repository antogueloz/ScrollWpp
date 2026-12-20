export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  ruc: string | null;
  phone: string | null;
  email: string | null;
  logo_url: string | null;
  currency_symbol: string;
  openwa_session_id: string | null;
  admin_whatsapp_group_id: string | null;
  plan: 'BASE' | 'PREMIUM';
  billing_cycle: 'PRUEBA' | 'MENSUAL' | 'TRIMESTRAL' | 'ANUAL' | 'PERSONALIZADO';
  status: 'ACTIVO' | 'PRUEBA' | 'VENCIDO' | 'SUSPENDIDO';
  valid_from: string | null;
  valid_until: string | null;
  days_left: number | null;
  business_profile: BusinessProfile;
  data_source_type: DataSourceType | null;
  data_source_config: Record<string, unknown> | null;
  enabled_tools: Record<string, boolean>;
  igv_enabled: boolean;
  igv_rate: number;
  ai_effective?: {
    source: 'empresa' | 'plataforma' | 'ninguna';
    provider: AiProvider;
    providerLabel: string;
    configured: boolean;
    modelPrimary: string;
    configuredCount?: number;
    activeHealthyCount?: number;
    allExhausted?: boolean;
  };
  whatsapp_online?: boolean;
  whatsapp_state?: string | null;
  reservation_stats?: { hoy: number; proximas: number; pendientes: number };
  customers_count?: number;
  unread_notifications?: number;
  login_count?: number;
  first_session_auto?: boolean;
  created_at?: string;
  updated_at?: string;
  catalog?: {
    last_sync_at: string | null;
    items_count: number;
    sync_error: string | null;
    price_visibility: Record<string, 'public' | 'internal'>;
  };
  simulator_enabled?: boolean;
  ai_test_enabled?: boolean;
  onboarding_completed?: boolean;
}

export type DataSourceType = 'mysql' | 'excel' | 'access' | 'postgresql' | 'firebase';

export type PaymentModality = 'yape_plin' | 'transferencia_bancaria' | 'interbancaria_cci' | 'otro';

export interface PaymentAccount {
  modalidad?: PaymentModality;
  tipo: string;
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

export function modeToArmFlags(mode?: BusinessMode | null): { ventas: boolean; reservas: boolean } {
  if (mode === 'reservas') return { ventas: false, reservas: true };
  if (mode === 'mixto') return { ventas: true, reservas: true };
  return { ventas: true, reservas: false };
}

export function armFlagsToMode(flags: { ventas: boolean; reservas: boolean }): BusinessMode {
  if (flags.ventas && flags.reservas) return 'mixto';
  if (flags.reservas) return 'reservas';
  return 'ventas';
}

export interface ReservationSettings {
  tipo_reserva?: ReservationVertical;
  etiqueta?: string;
  dias?: number[];
  hora_inicio?: string;
  hora_fin?: string;
  duracion_min?: number;
  capacidad?: number;
  anticipacion_min_horas?: number;
  max_dias_adelante?: number;
  pide_personas?: boolean;
  auto_confirmar?: boolean;
  auto_recordatorio?: boolean;
  servicios?: string[];
  zona_horaria?: string;
  requiere_pago?: boolean;
  pago_modalidad?: 'precio_completo' | 'adelanto_fijo';
  monto_adelanto?: number;
  politica_pago?: string;
  hora_checkin?: string;
  hora_checkout?: string;
  captura_historial_clinico?: boolean;
  habitaciones_unidades?: string[];
  habitaciones_tipos?: HotelRoomType[];
  promociones?: HotelPromotion[];
  servicios_catalogo?: BeautyServiceItem[];
  platillos_menu?: RestaurantDishItem[];
  adicionales_menu?: RestaurantExtraItem[];
}

export interface Reservation {
  id: string;
  customer_id?: string | null;
  codigo: string;
  customer_name: string | null;
  customer_phone: string | null;
  customer_dni?: string | null;
  customer_address?: string | null;
  reminded_at?: string | null;
  reminded_day_before_at?: string | null;
  reminded_hour_before_at?: string | null;
  servicio: string | null;
  promocion?: string | null;
  fecha: string;
  hora: string;
  duracion_min: number;
  personas: number;
  noches?: number;
  fecha_salida?: string | null;
  payment_status?: ReservationPaymentStatus;
  payment_amount?: number | null;
  payment_ref?: string | null;
  voucher_path?: string | null;
  ticket_pdf_path?: string | null;
  habitacion_unidad?: string | null;
  motivo_consulta?: string | null;
  extras_json?: string | null;
  notas: string | null;
  status: 'PENDIENTE' | 'CONFIRMADA' | 'CANCELADA' | 'COMPLETADA' | 'NO_ASISTIO';
  source: 'whatsapp' | 'panel';
  created_at: string;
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

export interface MedicalRecord {
  id: string;
  tenant_id: string;
  customer_id: string;
  reservation_id: string | null;
  fecha: string;
  especialidad: string | null;
  motivo_consulta: string | null;
  antecedentes_alergias: string | null;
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

export interface MedicalRecordAttachment {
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
  url: string; // URL para acceso temporal
}

export interface MedicalRecordWithPatient extends MedicalRecord {
  customer_name: string | null;
  customer_phone: string | null;
  customer_dni: string | null;
  customer_alergias: string | null;
}

export type MedicalTreatmentStatus = 'EN_CURSO' | 'COMPLETADO' | 'PAUSADO' | 'CANCELADO';

export interface MedicalTreatment {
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

export interface MedicalTreatmentWithPatient extends MedicalTreatment {
  customer_name: string | null;
  customer_phone: string | null;
  customer_dni: string | null;
}

export interface TreatmentPayload {
  nombre?: string;
  especialidad?: string | null;
  profesional?: string | null;
  diagnostico_base?: string | null;
  plan_detalle?: string | null;
  sesiones_totales?: number;
  sesiones_realizadas?: number;
  costo_total?: number;
  monto_abonado?: number;
  estado?: MedicalTreatmentStatus;
  fecha_inicio?: string;
  fecha_fin_estimada?: string | null;
  notas?: string | null;
}

export interface SavedBackupInfo {
  filename: string;
  sizeBytes: number;
  createdAt: string;
  kind: 'GLOBAL' | 'EMPRESA';
  slug?: string | null;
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
  modo_negocio?: BusinessMode;
  reservas?: ReservationSettings;
  /** Teléfonos WhatsApp del odontólogo/secretaria/encargado para recibir avisos directos */
  notificar_telefonos?: string[];
  contacto_email?: string;
  contacto_telefono?: string;
  onboarding_completed?: boolean;
  catalogo_pdf?: CatalogPdfConfig;
  reglas_descuento?: VolumeDiscountRule[];
  politica_precios?: SalesPricingPolicy;
}

export type PriceTierType = 'minoreo' | 'mayoreo' | 'fijo';
export type ColumnDataType = 'texto' | 'entero' | 'decimal' | 'porcentaje' | 'precio';

export interface PriceColumnMeta {
  label?: string;
  tier: PriceTierType;
}

export interface SalesPricingPolicy {
  preguntar_tipo_cliente?: boolean;
  mayoreo_min_modelos?: number;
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

export interface CustomerRecord {
  id: string;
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
  created_at?: string;
  reservations_count: number;
  proformas_count: number;
  ventas_count?: number;
  total_comprado: number;
  total_vendido?: number;
}

export interface PanelNotification {
  id: string;
  kind: 'reserva' | 'pedido' | 'pago' | 'asesor' | 'demanda' | 'whatsapp' | string;
  title: string;
  body: string;
  is_read: number;
  created_at: string;
}

export interface ProductDemandItem {
  label_key: string;
  label: string;
  reason: 'sin_modelo' | 'agotado' | 'stock_insuficiente';
  sku: string | null;
  requests: number;
  total_qty: number;
  customers: string[];
  last_at: string;
  status: 'pendiente' | 'por_comprar' | 'guardado' | 'descartado';
}

export interface ColumnMapping {
  sku?: string;
  nombre?: string;
  categoria?: string;
  stock?: string;
  precios: Record<string, string>;
  precios_meta?: Record<string, PriceColumnMeta>;
  column_types?: Record<string, ColumnDataType>;
  atributos: Record<string, string>;
}

export interface CatalogItem {
  sku: string;
  nombre: string;
  categoria: string;
  stock: number | null;
  precios: Record<string, number>;
  atributos: Record<string, string>;
}

export interface ProformaItem {
  sku: string;
  nombre: string;
  cantidad: number;
  precio_unitario: number;
  precio_key: string;
}

export type ProformaPaymentStatus = 'PENDIENTE' | 'EN_VERIFICACION' | 'PAGADO' | 'AUN_NO_LLEGA';
export type ProformaDispatchStatus = 'SIN_DESPACHO' | 'PARA_ENVIAR' | 'ENVIADO';

export interface Proforma {
  id: string;
  numero: string;
  customer_name: string | null;
  customer_phone: string | null;
  customer_dni?: string | null;
  customer_ruc?: string | null;
  delivery_address?: string | null;
  sold_at?: string | null;
  items: ProformaItem[];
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
}

export interface Conversation {
  id: string;
  chat_id: string;
  state: 'bot' | 'handoff';
  turns_today: number;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  customer_name: string | null;
  customer_wa_id?: string;
  last_message_body?: string | null;
}

export interface ChatMessage {
  id: string;
  direction: 'in' | 'out' | 'system';
  kind: string;
  body: string | null;
  payload?: string | null;
  created_at: string;
}

export type AiProvider = 'openrouter' | 'gemini' | 'openai' | 'anthropic';
export type TenantAiProvider = 'anthropic' | 'gemini' | 'openai' | 'openrouter';
export type TenantAiMode = 'platform' | 'own';

export interface PublicAiProviderConfig {
  hasApiKey: boolean;
  maskedKey: string;
  modelPrimary: string;
  modelFallback: string;
  status?: 'ready' | 'exhausted' | 'unconfigured';
  lastError?: string;
}

export interface PublicAiSettings {
  activeProvider: AiProvider;
  maxTurnsPerDay: number;
  providers: Record<AiProvider, PublicAiProviderConfig>;
}

export interface PublicTenantAiConfig {
  mode: TenantAiMode;
  provider: AiProvider;
  priorityOrder: TenantAiProvider[];
  configuredCount: number;
  allExhausted: boolean;
  providers: Record<AiProvider, PublicAiProviderConfig>;
  effective: {
    source: 'empresa' | 'plataforma' | 'ninguna';
    provider: AiProvider;
    providerLabel: string;
    configured: boolean;
    modelPrimary: string;
    configuredCount?: number;
    activeHealthyCount?: number;
    allExhausted?: boolean;
  };
  simulator_enabled: boolean;
  ai_test_enabled: boolean;
  ai_test_expires_at: string | null;
}

export interface SuperAdminReportCompany {
  id: string;
  name: string;
  slug: string;
  email: string | null;
  phone: string | null;
  ruc: string | null;
  status: TenantSummary['status'];
  plan: TenantSummary['plan'];
  billing_cycle: TenantSummary['billing_cycle'];
  valid_from: string | null;
  valid_until: string | null;
  days_left: number | null;
  rubro: string | null;
  modo_negocio: BusinessMode;
  whatsapp: {
    online: boolean;
    state: string;
    phone: string | null;
  };
  ai: {
    configuredCount: number;
    activeProviders: TenantAiProvider[];
    exhaustedProviders: TenantAiProvider[];
    allExhausted: boolean;
    effectiveLabel: string;
    requests30d: number;
    promptTokens30d: number;
    completionTokens30d: number;
    totalTokens30d: number;
  };
  usage: {
    catalogItems: number;
    conversations: number;
    messagesIn: number;
    messagesOut: number;
    proformasCount: number;
    proformasTotal: number;
    reservationsCount: number;
    reservationsActive: number;
    customersCount: number;
    lastActivityAt: string | null;
  };
}

export interface PanelReportResponse {
  period: { days: number | 'all'; from: string; to: string };
  mode: BusinessMode;
  vertical: string;
  currency: string;
  overview: {
    customersTotal: number;
    customersNewPeriod: number;
    conversationsTotal: number;
    conversationsPeriod: number;
    messagesInPeriod: number;
    messagesOutPeriod: number;
    aiRequestsPeriod: number;
    aiTokensPeriod: number;
  };
  sales: {
    proformasCount: number;
    proformasAccepted: number;
    proformasPending: number;
    proformasRejected: number;
    revenueConfirmed: number;
    revenueQuoted: number;
    conversionRate: number;
    catalogCount: number;
    lowStockCount: number;
    outOfStockCount: number;
    pendingDemandCount: number;
    topProducts: Array<{ label: string; qty: number; amount: number }>;
    dailySeries: Array<{ date: string; count: number; amount: number }>;
  };
  reservations: {
    total: number;
    confirmed: number;
    completed: number;
    pending: number;
    cancelled: number;
    noShow: number;
    attendanceRate: number;
    revenueEstimated: number;
    revenuePaid: number;
    topServices: Array<{ label: string; count: number; amount: number }>;
    dailySeries: Array<{ date: string; count: number; amount: number }>;
    medical: {
      recordsPeriod: number;
      activeTreatments: number;
      completedTreatments: number;
      treatmentTotalBilled: number;
      treatmentTotalPaid: number;
    };
  };
  topCustomers: Array<{ key: string; name: string; phone: string; count: number; amount: number }>;
}

export interface SuperAdminReportsResponse {
  generatedAt: string;
  totals: {
    totalTenants: number;
    activeTenants: number;
    whatsappConnected: number;
    totalConversations: number;
    totalMessages: number;
    totalProformas: number;
    totalReservations: number;
    totalCustomers: number;
    aiRequests30d: number;
    aiTokens30d: number;
    tenantsWithOwnAi: number;
    tenantsAiExhausted: number;
  };
  companies: SuperAdminReportCompany[];
}

export interface AiUsageRow {
  day: string;
  model: string;
  requests: number;
  prompt_tokens: number;
  completion_tokens: number;
}

export interface SystemStatusReport {
  timestamp: string;
  api: {
    ok: boolean;
    sqliteEngine: string;
    fts5: boolean;
    env: string;
    devMode: boolean;
    port: number;
  };
  openwa: {
    mode: 'openwa' | 'mock';
    baseUrl: string;
    reachable: boolean;
    statusText: string;
    engine: string;
    webhookUrl: string;
    webhookSecretValid: boolean;
  };
  pdf: {
    provider: string;
    gotenbergUrl: string;
    gotenbergReachable: boolean;
    localFallbackReady: boolean;
  };
  ai: {
    provider: AiProvider;
    providerLabel: string;
    configured: boolean;
    modelFree: string;
    modelPaid: string;
    maxTurnsPerDay: number;
  };
  kiri: {
    recommendedPorts: { app: number; openwa: number; gotenberg: number };
    localDomainsHint: string;
  };
}

export interface SimulateTurnResult {
  accepted: boolean;
  reason?: string;
  message?: string;
  reply?: string;
  conversationId?: string;
  messages?: ChatMessage[];
}

const SA_TOKEN_KEY = 'sa_token';
const PANEL_TOKEN_KEY = 'panel_token';

export function getToken(scope: 'super' | 'panel'): string | null {
  return localStorage.getItem(scope === 'super' ? SA_TOKEN_KEY : PANEL_TOKEN_KEY);
}

export function setToken(scope: 'super' | 'panel', token: string | null): void {
  const key = scope === 'super' ? SA_TOKEN_KEY : PANEL_TOKEN_KEY;
  if (token) localStorage.setItem(key, token);
  else localStorage.removeItem(key);
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function sanitizeUploadFilename(name: string, extOverride?: string): string {
  const dot = name.lastIndexOf('.');
  const rawBase = (dot > 0 ? name.slice(0, dot) : name)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'archivo';
  const rawExt = extOverride ?? (dot > 0 ? name.slice(dot).toLowerCase().replace(/[^a-z0-9.]/g, '') : '.bin');
  return `${rawBase}${rawExt.startsWith('.') ? rawExt : `.${rawExt}`}`;
}

function canvasToBlob(canvas: HTMLCanvasElement, mime: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b), mime, quality);
  });
}

async function compressImageFile(
  file: File,
  opts: { maxDim: number; quality: number; maxBytes?: number; isLogo?: boolean },
): Promise<File> {
  const cleanName = sanitizeUploadFilename(file.name);
  const type = (file.type || '').toLowerCase();
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(type)) {
    return new File([file], cleanName, { type: file.type || 'application/octet-stream' });
  }
  try {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
      reader.readAsDataURL(file);
    });
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Imagen no válida'));
      el.src = dataUrl;
    });
    const scale = Math.min(1, opts.maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round((img.width || opts.maxDim) * scale));
    const height = Math.max(1, Math.round((img.height || opts.maxDim) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return new File([file], cleanName, { type: file.type });

    const preferPng = opts.isLogo && type === 'image/png';
    if (preferPng) {
      ctx.drawImage(img, 0, 0, width, height);
      const pngBlob = await canvasToBlob(canvas, 'image/png');
      if (pngBlob && (!opts.maxBytes || pngBlob.size <= opts.maxBytes)) {
        return new File([pngBlob], sanitizeUploadFilename(file.name, '.png'), { type: 'image/png' });
      }
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);
    const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', opts.quality);
    if (jpegBlob && (jpegBlob.size < file.size || (opts.maxBytes && file.size > opts.maxBytes))) {
      return new File([jpegBlob], sanitizeUploadFilename(file.name, '.jpg'), { type: 'image/jpeg' });
    }
  } catch {
    /* continuar con archivo original sanitizado */
  }
  return new File([file], cleanName, { type: file.type || 'application/octet-stream' });
}

class HttpRequestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function uploadImageWithFallback<T>(
  scope: 'super' | 'panel',
  endpoint: string,
  rawFile: File,
  opts: { maxDim: number; quality: number; maxBytes?: number; isLogo?: boolean },
): Promise<T> {
  const file = await compressImageFile(rawFile, opts);

  const sendBinary = async (): Promise<T> => {
    const token = getToken(scope);
    const sep = endpoint.includes('?') ? '&' : '?';
    const binUrl = `${endpoint}${sep}filename=${encodeURIComponent(file.name)}`;
    const headers = new Headers();
    if (token) headers.set('Authorization', `Bearer ${token}`);
    headers.set('Content-Type', file.type || 'application/octet-stream');
    const res = await fetch(binUrl, { method: 'POST', cache: 'no-store', headers, body: file }).catch(() => {
      throw new Error('No se pudo conectar con el servidor API al subir la imagen.');
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        (data as { error?: string }).error ||
        (res.status === 418
          ? 'El servidor bloqueó la imagen por filtro de seguridad (HTTP 418). Prueba con otra imagen más pequeña.'
          : `Error HTTP ${res.status}`);
      throw new HttpRequestError(msg, res.status);
    }
    return data as T;
  };

  if (file.size <= 55 * 1024) {
    try {
      const base64 = await fileToBase64(file);
      return await request<T>(scope, endpoint, {
        method: 'POST',
        body: JSON.stringify({
          filename: file.name,
          mimetype: file.type || 'image/jpeg',
          base64,
        }),
      });
    } catch (err) {
      if (err instanceof HttpRequestError && (err.status === 418 || err.status === 413 || err.status === 400)) {
        return sendBinary();
      }
      throw err;
    }
  }

  return sendBinary();
}

async function request<T>(scope: 'super' | 'panel' | 'public', url: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (scope !== 'public') {
    const token = getToken(scope);
    if (token) headers.set('Authorization', `Bearer ${token}`);
  }
  if (!(init.body instanceof FormData) && !(init.body instanceof Blob) && init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { cache: 'no-store', ...init, headers }).catch(() => {
    throw new Error('No se pudo conectar con el servidor API. Verifica que el backend esté en ejecución.');
  });
  if (res.status === 401 && scope !== 'public') {
    setToken(scope, null);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const fallbackMsg =
      res.status === 418
        ? 'El servidor bloqueó la solicitud por tamaño o filtro de seguridad (HTTP 418). Intenta con una imagen más liviana.'
        : `Error HTTP ${res.status}`;
    throw new HttpRequestError((data as { error?: string }).error || fallbackMsg, res.status);
  }
  return data as T;
}

export const api = {
  getHealth: () => request<{ ok: boolean; version: string; devMode: boolean; env: string }>('public', '/api/health'),

  // Auth
  superLogin: (email: string, password: string) =>
    request<{ token: string }>('public', '/api/auth/super-admin/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),
  panelLogin: (email: string, password: string) =>
    request<{ token: string; tenant: { id: string; name: string; slug: string }; firstSession?: boolean }>('public', '/api/auth/panel/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  // Super Admin
  listTenants: () => request<TenantSummary[]>('super', '/api/super-admin/tenants'),
  createTenant: (payload: Record<string, unknown>) =>
    request<{ tenant: TenantSummary; panelPassword: string }>('super', '/api/super-admin/tenants', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateTenant: (id: string, payload: Record<string, unknown>) =>
    request<TenantSummary>('super', `/api/super-admin/tenants/${id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  deleteTenant: (id: string) => request<{ ok: boolean }>('super', `/api/super-admin/tenants/${id}`, { method: 'DELETE' }),
  renewTenant: (id: string, body: { days?: number; until?: string; fromToday?: boolean }) =>
    request<TenantSummary>('super', `/api/super-admin/tenants/${id}/renew`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  suspendTenant: (id: string) => request<TenantSummary>('super', `/api/super-admin/tenants/${id}/suspend`, { method: 'POST' }),
  activateTenant: (id: string) => request<TenantSummary>('super', `/api/super-admin/tenants/${id}/activate`, { method: 'POST' }),
  clearTenantData: (id: string) =>
    request<{ ok: boolean; safetyBackup?: string; cleared?: Record<string, number>; message?: string }>(
      'super',
      `/api/super-admin/tenants/${id}/clear-data`,
      { method: 'POST' },
    ),
  resetTenantPassword: (id: string) => request<{ password: string }>('super', `/api/super-admin/tenants/${id}/reset-password`, { method: 'POST' }),
  sendTenantCredentials: (
    id: string,
    payload: { via?: ('whatsapp' | 'email' | 'both')[]; password?: string; custom_message?: string; origin?: string },
  ) =>
    request<{ ok: boolean; whatsappSent: boolean; emailSent: boolean; directUrl?: string; message: string }>(
      'super',
      `/api/super-admin/tenants/${id}/send-credentials`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  getTenantUsage: (id: string) => request<AiUsageRow[]>('super', `/api/super-admin/tenants/${id}/usage`),
  runLicenseSweep: () => request<{ changed: number }>('super', '/api/super-admin/license-sweep', { method: 'POST' }),
  getSuperSystemStatus: () => request<SystemStatusReport>('super', '/api/super-admin/system-status'),
  getAiSettings: () => request<PublicAiSettings>('super', '/api/super-admin/ai-settings'),
  saveAiSettings: (payload: {
    activeProvider?: AiProvider;
    maxTurnsPerDay?: number;
    providers?: Partial<Record<AiProvider, { apiKey?: string; clearApiKey?: boolean; modelPrimary?: string; modelFallback?: string }>>;
  }) =>
    request<PublicAiSettings>('super', '/api/super-admin/ai-settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testAiConnection: (provider?: AiProvider) =>
    request<{ ok: boolean; configured: boolean; provider?: AiProvider; model?: string; latencyMs?: number; reply?: string; error?: string }>(
      'super',
      '/api/super-admin/test-ai',
      { method: 'POST', body: JSON.stringify(provider ? { provider } : {}) },
    ),
  simulateForTenant: (id: string, payload: { from?: string; name?: string; text?: string; hasMedia?: boolean }) =>
    request<SimulateTurnResult>('super', `/api/super-admin/tenants/${id}/simulate`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getTenantAiSettings: (id: string) => request<PublicTenantAiConfig>('super', `/api/super-admin/tenants/${id}/ai-settings`),
  saveTenantAiSettings: (
    id: string,
    payload: {
      mode?: TenantAiMode;
      provider?: AiProvider;
      providers?: Partial<Record<AiProvider, { apiKey?: string; clearApiKey?: boolean; modelPrimary?: string; modelFallback?: string }>>;
    },
  ) =>
    request<PublicTenantAiConfig>('super', `/api/super-admin/tenants/${id}/ai-settings`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testTenantAi: (id: string) =>
    request<{
      ok: boolean;
      configured: boolean;
      source: 'empresa' | 'plataforma' | 'ninguna';
      provider: AiProvider;
      model?: string;
      latencyMs?: number;
      reply?: string;
      error?: string;
    }>('super', `/api/super-admin/tenants/${id}/test-ai`, { method: 'POST' }),
  setTenantAiTest: (id: string, enabled: boolean, expiresInDays?: number) =>
    request<{ ok: boolean; enabled: boolean; expiresAt: string | null }>('super', `/api/super-admin/tenants/${id}/ai-test`, {
      method: 'PUT',
      body: JSON.stringify({ enabled, expiresInDays }),
    }),
  setTenantSimulator: (id: string, enabled: boolean) =>
    request<{ ok: boolean; enabled: boolean }>('super', `/api/super-admin/tenants/${id}/simulator`, {
      method: 'PUT',
      body: JSON.stringify({ enabled }),
    }),
  getSuperAdminReports: () => request<SuperAdminReportsResponse>('super', '/api/super-admin/reports'),
  suggestCredentials: (name: string) =>
    request<{ email: string; password: string; slug: string }>('super', `/api/super-admin/suggest-credentials?name=${encodeURIComponent(name)}`),

  // Panel Empresa
  panelMe: () => request<TenantSummary>('panel', '/api/panel/me'),
  updatePanelMe: (payload: Record<string, unknown>) =>
    request<{ ok: boolean }>('panel', '/api/panel/me', { method: 'PUT', body: JSON.stringify(payload) }),
  getOnboardingStatus: () =>
    request<{ completed: boolean; modo: BusinessMode }>('panel', '/api/panel/onboarding/status'),
  completeOnboarding: (payload: {
    tipo: 'hotel' | 'medica' | 'reunion' | 'barber' | 'restaurante' | 'ventas';
    nombre_negocio?: string;
    rubro?: string;
    medico_subtipo?: 'consultorio' | 'odontologia' | 'psicologia';
    ruc?: string;
    telefono_dueno?: string;
    contacto_email?: string;
    direccion?: string;
  }) =>
    request<{ ok: boolean; tipo_reserva?: ReservationVertical }>('panel', '/api/panel/onboarding/complete', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadLogo: async (file: File) =>
    uploadImageWithFallback<{ ok: boolean; logo_url: string }>('panel', '/api/panel/logo', file, {
      maxDim: 320,
      quality: 0.85,
      maxBytes: 45 * 1024,
      isLogo: true,
    }),
  getSessionStatus: () =>
    request<{
      configured: boolean;
      sessionId?: string;
      online?: boolean;
      state?: string;
      phone?: string;
      pushName?: string;
      connectedAt?: string;
      qrDataUri?: string;
      error?: string;
      mockMode?: boolean;
      disconnectedRecently?: boolean;
    }>('panel', `/api/panel/session?_t=${Date.now()}`),
  startSession: () =>
    request<{
      ok: boolean;
      uuid?: string;
      status?: string;
      qrDataUri?: string;
      error?: string;
      mockMode?: boolean;
      message?: string;
      session?: {
        configured: boolean;
        sessionId?: string;
        online?: boolean;
        state?: string;
        phone?: string;
        pushName?: string;
        connectedAt?: string;
        qrDataUri?: string;
        error?: string;
        mockMode?: boolean;
      };
    }>('panel', '/api/panel/session/start', { method: 'POST' }),

  getDatasource: () =>
    request<{
      type: DataSourceType | null;
      config: Record<string, unknown> | null;
      plan: 'BASE' | 'PREMIUM';
      allowedTypes: DataSourceType[];
      accessSupportedOnPlatform: boolean;
      maxColumns?: number | null;
      configuredColumns?: number;
    }>('panel', '/api/panel/datasource'),
  saveDatasource: (type: DataSourceType, config: Record<string, unknown>) =>
    request<{ ok: boolean }>('panel', '/api/panel/datasource', {
      method: 'PUT',
      body: JSON.stringify({ type, config }),
    }),
  testDatasource: (type: DataSourceType, config: Record<string, unknown>) =>
    request<{ ok: boolean; error?: string }>('panel', '/api/panel/datasource/test', {
      method: 'POST',
      body: JSON.stringify({ type, config }),
    }),
  inspectDatasource: (type: DataSourceType, config: Record<string, unknown>) =>
    request<{
      ok: boolean;
      headers: string[];
      preview: Record<string, unknown>[];
      detectedMapping: ColumnMapping | null;
      suggestedVisibility: Record<string, 'public' | 'internal'>;
      maxColumns?: number | null;
      truncatedColumns?: string[];
    }>('panel', '/api/panel/datasource/inspect', {
      method: 'POST',
      body: JSON.stringify({ type, config }),
    }),
  uploadDatasourceFile: async (file: File, opts?: { defaultCategoria?: string; autoSync?: boolean }) => {
    const base64 = await fileToBase64(file);
    return request<{
      ok: boolean;
      storedPath: string;
      kind: 'excel' | 'access';
      headerRow?: number;
      headers: string[];
      preview: Record<string, unknown>[];
      detectedMapping: ColumnMapping | null;
      defaultCategoria?: string;
      suggestedVisibility: Record<string, 'public' | 'internal'>;
      autoSynced?: boolean;
      syncedItems?: number;
      syncError?: string;
      maxColumns?: number | null;
      truncatedColumns?: string[];
    }>('panel', '/api/panel/datasource/upload', {
      method: 'POST',
      body: JSON.stringify({
        filename: file.name,
        mimetype: file.type || 'application/octet-stream',
        base64,
        ...(opts?.defaultCategoria ? { defaultCategoria: opts.defaultCategoria } : {}),
        autoSync: opts?.autoSync ?? true,
      }),
    });
  },
  syncCatalog: () =>
    request<{ ok: boolean; items: number; error?: string; newPriceKeys: string[] }>('panel', '/api/panel/datasource/sync', {
      method: 'POST',
    }),
  getCatalog: (params: { q?: string; categoria?: string; page?: number }) => {
    const sp = new URLSearchParams();
    if (params.q) sp.set('q', params.q);
    if (params.categoria) sp.set('categoria', params.categoria);
    if (params.page) sp.set('page', String(params.page));
    return request<{
      items: CatalogItem[];
      total: number;
      page: number;
      categorias: { categoria: string; count: number }[];
      meta: { last_sync_at: string | null; items_count: number; price_visibility: Record<string, 'public' | 'internal'>; sync_error: string | null };
      priceMeta?: Record<string, PriceColumnMeta>;
    }>('panel', `/api/panel/catalog?${sp.toString()}`);
  },
  setPriceVisibility: (visibility: Record<string, 'public' | 'internal'>) =>
    request<{ ok: boolean }>('panel', '/api/panel/visibility', { method: 'PUT', body: JSON.stringify({ visibility }) }),
  saveCatalogItem: (payload: {
    sku?: string;
    nombre: string;
    categoria?: string;
    stock?: number | null;
    precio_venta?: number;
    precios?: Record<string, number>;
    atributos?: Record<string, string>;
  }) =>
    request<{ ok: boolean; item: CatalogItem }>('panel', '/api/panel/catalog/item', { method: 'POST', body: JSON.stringify(payload) }),
  deleteCatalogItem: (sku: string) =>
    request<{ ok: boolean }>('panel', `/api/panel/catalog/item/${encodeURIComponent(sku)}`, { method: 'DELETE' }),
  updateCatalogStock: (sku: string, stock: number | null) =>
    request<{ ok: boolean; item: CatalogItem }>('panel', `/api/panel/catalog/${encodeURIComponent(sku)}/stock`, {
      method: 'PATCH',
      body: JSON.stringify({ stock }),
    }),
  listProformas: () => request<Proforma[]>('panel', '/api/panel/proformas'),
  createManualProforma: (payload: {
    customer_name: string;
    customer_dni: string;
    customer_ruc?: string | null;
    customer_phone?: string | null;
    status?: 'ENVIADA' | 'CERRADA';
    lines: { sku: string; cantidad: number }[];
  }) =>
    request<{ ok: boolean; proforma?: Proforma; error?: string }>('panel', '/api/panel/proformas', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateProformaStatus: (id: string, status: Proforma['status']) =>
    request<Proforma>('panel', `/api/panel/proformas/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  sendProforma: (id: string) =>
    request<{ ok: boolean; numero: string; sent_to?: string }>('panel', `/api/panel/proformas/${id}/send`, { method: 'POST' }),
  confirmProformaPayment: (id: string, action: 'confirm' | 'not_yet' | 'shipped', note?: string) =>
    request<{
      ok: boolean;
      proforma: Proforma;
      replyText?: string;
      remindedNow?: boolean;
      needsAddress?: boolean;
    }>('panel', `/api/panel/proformas/${id}/confirm-payment`, {
      method: 'POST',
      body: JSON.stringify({ action, note }),
    }),
  uploadProformaVoucher: async (id: string, file: File, ref?: string) => {
    const qs = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    return uploadImageWithFallback<{ ok?: boolean; proforma?: Proforma; error?: string }>(
      'panel',
      `/api/panel/proformas/${id}/voucher${qs}`,
      file,
      { maxDim: 1280, quality: 0.78, maxBytes: 50 * 1024 },
    );
  },
  openProformaVoucher: async (id: string, numero: string) => {
    const token = getToken('panel');
    const res = await fetch(`/api/panel/proformas/${id}/voucher`, {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('No se pudo abrir el voucher de la proforma');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const w = window.open(url, '_blank');
    if (!w) {
      const a = document.createElement('a');
      a.href = url;
      a.download = `${numero}-voucher`;
      a.click();
    }
    setTimeout(() => URL.revokeObjectURL(url), 15_000);
  },
  openProformaPdf: async (id: string, numero: string) => {
    const token = getToken('panel');
    const res = await fetch(`/api/panel/proformas/${id}/pdf`, {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('No se pudo descargar el PDF de la proforma');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.download = `${numero}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  openCatalogPdf: async (slug?: string) => {
    const token = getToken('panel');
    const res = await fetch('/api/panel/catalog/pdf', {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('No se pudo generar el PDF del catálogo');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.download = `Catalogo-${slug || 'productos'}.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  listConversations: () => request<Conversation[]>('panel', '/api/panel/conversations'),
  getMessages: (id: string) => request<ChatMessage[]>('panel', `/api/panel/conversations/${id}/messages`),
  setConversationState: (id: string, state: 'bot' | 'handoff') =>
    request<{ ok: boolean }>('panel', `/api/panel/conversations/${id}`, { method: 'PATCH', body: JSON.stringify({ state }) }),
  setAllConversationsState: (state: 'bot' | 'handoff') =>
    request<{ ok: boolean; updated: number }>('panel', '/api/panel/conversations/bulk-state', {
      method: 'POST',
      body: JSON.stringify({ state }),
    }),
  simulatePanelChat: (payload: {
    from?: string;
    name?: string;
    text?: string;
    hasMedia?: boolean;
    mediaBase64?: string;
    mediaMimeType?: string;
  }) =>
    request<SimulateTurnResult>('panel', '/api/panel/conversations/simulate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  syncOpenWaChats: () =>
    request<{
      ok: boolean;
      scannedChats?: number;
      totalConversations?: number;
      importedChats: number;
      importedMessages: number;
      error?: string;
    }>('panel', '/api/panel/conversations/sync-openwa', {
      method: 'POST',
    }),
  getPanelSystemStatus: () => request<SystemStatusReport>('panel', '/api/panel/system-status'),
  getPanelAiSettings: () => request<PublicTenantAiConfig>('panel', '/api/panel/ai-settings'),
  savePanelAiSettings: (payload: {
    mode?: TenantAiMode;
    provider?: AiProvider;
    priorityOrder?: TenantAiProvider[];
    providers?: Partial<Record<AiProvider, { apiKey?: string; clearApiKey?: boolean; modelPrimary?: string; modelFallback?: string }>>;
  }) =>
    request<PublicTenantAiConfig>('panel', '/api/panel/ai-settings', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  testPanelAi: () =>
    request<{
      ok: boolean;
      configured: boolean;
      source: 'empresa' | 'plataforma' | 'ninguna';
      provider: AiProvider;
      model?: string;
      latencyMs?: number;
      reply?: string;
      error?: string;
    }>('panel', '/api/panel/test-ai', { method: 'POST' }),
  listReservations: (params?: { from?: string; to?: string; status?: string }) => {
    const sp = new URLSearchParams();
    if (params?.from) sp.set('from', params.from);
    if (params?.to) sp.set('to', params.to);
    if (params?.status) sp.set('status', params.status);
    const qs = sp.toString();
    return request<{
      items: Reservation[];
      stats: { hoy: number; proximas: number; pendientes: number };
      settings: Required<ReservationSettings>;
      mode: BusinessMode;
    }>('panel', `/api/panel/reservations${qs ? `?${qs}` : ''}`);
  },
  getReservationSlots: (fecha: string) =>
    request<{ fecha: string; slots: string[] }>('panel', `/api/panel/reservations/slots?fecha=${encodeURIComponent(fecha)}`),
  suggestReservationSlots: (params: { date?: string; inDays?: number }) => {
    const qs = new URLSearchParams();
    if (params.date) qs.set('date', params.date);
    if (params.inDays !== undefined) qs.set('inDays', String(params.inDays));
    return request<{
      targetDate: string;
      targetDateLabel: string;
      slots: string[];
      nearestDays: Array<{ fecha: string; label: string; slots: string[] }>;
      recommendation: string;
    }>('panel', `/api/panel/reservations/suggest-slots?${qs.toString()}`);
  },
  createReservation: (payload: {
    fecha: string;
    hora: string;
    customer_name?: string | null;
    customer_phone?: string | null;
    customer_dni?: string | null;
    customer_address?: string | null;
    servicio?: string | null;
    promocion?: string | null;
    personas?: number | null;
    noches?: number | null;
    habitacion_unidad?: string | null;
    motivo_consulta?: string | null;
    notas?: string | null;
    status?: Reservation['status'];
    force?: boolean;
  }) =>
    request<{ ok: boolean; reservation?: Reservation; error?: string }>('panel', '/api/panel/reservations', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  previewReservationPlan: (payload: {
    startDate: string;
    horaPreferida: string;
    frequency: 'dos_veces_mes' | 'quincenal' | 'mensual' | 'semanal';
    daysOfMonth?: [number, number];
    dayOfMonth?: number;
    sessionsCount: number;
  }) =>
    request<{
      proposals: Array<{
        sessionNumber: number;
        requestedDate: string;
        fecha: string;
        hora: string;
        status: 'libre' | 'ajustado' | 'sin_cupo';
        note?: string;
        availableSlots: string[];
      }>;
    }>('panel', '/api/panel/reservations/plan-preview', { method: 'POST', body: JSON.stringify(payload) }),
  createReservationPlan: (payload: {
    customer_name: string;
    customer_phone?: string | null;
    customer_dni: string;
    customer_address?: string | null;
    servicio: string;
    notas?: string | null;
    sendWhatsAppSummary?: boolean;
    items: Array<{ fecha: string; hora: string }>;
  }) =>
    request<{ ok: boolean; created: Reservation[]; errors: string[]; summarySent: boolean }>('panel', '/api/panel/reservations/plan-create', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  remindReservation: (id: string) =>
    request<{ ok: boolean; sentViaWhatsApp: boolean; waMeUrl: string | null; message: string; error?: string }>(
      'panel',
      `/api/panel/reservations/${id}/remind`,
      { method: 'POST' },
    ),
  sendHotelPackageWhatsApp: (payload: {
    phone: string;
    promoName?: string;
    roomTypeName?: string;
    customerName?: string;
    fecha?: string;
    noches?: number;
  }) =>
    request<{ ok: boolean; sentViaWhatsApp: boolean; waMeUrl: string | null; message: string; error?: string }>(
      'panel',
      '/api/panel/reservations/send-package',
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  confirmReservationPayment: (
    id: string,
    payload: { amount?: number; payment_ref?: string; notify_customer?: boolean } = {},
  ) =>
    request<{ ok: boolean; reservation?: Reservation; whatsappSent: boolean; message?: string }>(
      'panel',
      `/api/panel/reservations/${id}/confirm-payment`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  rejectReservationPayment: (id: string, note?: string) =>
    request<{ ok: boolean; reservation?: Reservation; whatsappSent?: boolean; message?: string }>(
      'panel',
      `/api/panel/reservations/${id}/reject-payment`,
      { method: 'POST', body: JSON.stringify({ note }) },
    ),
  updateReservationExtras: (id: string, extras: ReservationExtraLine[], recalculate_amount = true) =>
    request<{ ok: boolean; reservation?: Reservation }>(
      'panel',
      `/api/panel/reservations/${id}/extras`,
      { method: 'PUT', body: JSON.stringify({ extras, recalculate_amount }) },
    ),
  updateReservation: (
    id: string,
    payload: {
      status?: Reservation['status'];
      fecha?: string;
      hora?: string;
      customer_name?: string | null;
      customer_phone?: string | null;
      servicio?: string | null;
      personas?: number | null;
      noches?: number | null;
      fecha_salida?: string | null;
      payment_status?: ReservationPaymentStatus;
      payment_amount?: number | null;
      payment_ref?: string | null;
      motivo_consulta?: string | null;
      notas?: string | null;
      force?: boolean;
    },
  ) =>
    request<{ ok: boolean; reservation?: Reservation; error?: string }>('panel', `/api/panel/reservations/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  listCustomers: (q?: string) =>
    request<{ items: CustomerRecord[] }>('panel', `/api/panel/customers${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  saveCustomer: (payload: {
    name: string;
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
  }) =>
    request<{ ok: boolean; customer: CustomerRecord }>('panel', '/api/panel/customers', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateCustomer: (
    id: string,
    payload: {
      name?: string | null;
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
    },
  ) =>
    request<{ ok: boolean; customer: CustomerRecord }>('panel', `/api/panel/customers/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteCustomer: (id: string) => request<{ ok: boolean }>('panel', `/api/panel/customers/${id}`, { method: 'DELETE' }),
  customerMedicalHistory: (customerId: string) =>
    request<{ customer: CustomerRecord; records: MedicalRecord[]; treatments: MedicalTreatment[]; reservations: Reservation[] }>(
      'panel',
      `/api/panel/customers/${customerId}/medical-history`,
    ),
  createMedicalRecord: (
    customerId: string,
    payload: {
      reservation_id?: string | null;
      fecha?: string;
      especialidad?: string | null;
      motivo_consulta?: string | null;
      antecedentes_alergias?: string | null;
      diagnostico?: string | null;
      tratamiento?: string | null;
      receta_medica?: string | null;
      indicaciones?: string | null;
      proxima_cita?: string | null;
      profesional?: string | null;
      chart_data?: string | null;
    },
  ) =>
    request<{ ok: boolean; record: MedicalRecord }>('panel', `/api/panel/customers/${customerId}/medical-records`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  updateMedicalRecord: (
    recordId: string,
    payload: {
      fecha?: string;
      especialidad?: string | null;
      motivo_consulta?: string | null;
      antecedentes_alergias?: string | null;
      diagnostico?: string | null;
      tratamiento?: string | null;
      receta_medica?: string | null;
      indicaciones?: string | null;
      proxima_cita?: string | null;
      profesional?: string | null;
      chart_data?: string | null;
    },
  ) =>
    request<{ ok: boolean; record: MedicalRecord }>('panel', `/api/panel/medical-records/${recordId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  deleteMedicalRecord: (recordId: string) =>
    request<{ ok: boolean }>('panel', `/api/panel/medical-records/${recordId}`, { method: 'DELETE' }),
  scheduleMedicalFollowUp: (
    recordId: string,
    payload: {
      fecha: string;
      hora: string;
      servicio?: string | null;
      notas?: string | null;
      receta_medica?: string | null;
      indicaciones?: string | null;
      notify?: boolean;
    },
  ) =>
    request<{
      ok: boolean;
      reservation: Reservation;
      record: MedicalRecord;
      whatsappSent: boolean;
      whatsappMessage?: string;
      waMeUrl?: string | null;
    }>('panel', `/api/panel/medical-records/${recordId}/follow-up`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  scheduleMedicalTreatmentSessions: (
    treatmentId: string,
    payload: {
      startDate: string;
      horaPreferida: string;
      frequency: 'dos_veces_mes' | 'quincenal' | 'mensual' | 'semanal';
      daysOfMonth?: [number, number];
      sesiones?: number;
      notify?: boolean;
    },
  ) =>
    request<{
      ok: boolean;
      created: number;
      errors: string[];
      proposals: Array<{
        sessionNumber: number;
        fecha: string;
        hora: string;
        status: 'libre' | 'ajustado' | 'sin_cupo';
        note?: string;
      }>;
      summarySent: boolean;
    }>('panel', `/api/panel/medical-treatments/${treatmentId}/schedule`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  uploadMedicalRecordAttachment: (recordId: string, file: File, description?: string) => {
    const formData = new FormData();
    formData.append('file', file);
    if (description) formData.append('description', description);
    return request<{ ok: boolean; attachment: MedicalRecordAttachment }>('panel', `/api/panel/medical-records/${recordId}/attachments`, {
      method: 'POST',
      body: formData,
    });
  },
  listMedicalRecordAttachments: (recordId: string) =>
    request<{ items: MedicalRecordAttachment[] }>('panel', `/api/panel/medical-records/${recordId}/attachments`),
  openMedicalAttachment: async (attachmentId: string) => {
    const token = getToken('panel');
    const res = await fetch(`/api/panel/medical-attachments/${attachmentId}`, {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Adjunto no encontrado');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  },
  deleteMedicalAttachment: (attachmentId: string) =>
    request<{ ok: boolean }>('panel', `/api/panel/medical-attachments/${attachmentId}`, { method: 'DELETE' }),
  listAllMedicalRecords: (q?: string) =>
    request<{ items: MedicalRecordWithPatient[] }>(
      'panel',
      `/api/panel/medical-records${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  listAllMedicalTreatments: (q?: string) =>
    request<{ items: MedicalTreatmentWithPatient[] }>(
      'panel',
      `/api/panel/medical-treatments${q ? `?q=${encodeURIComponent(q)}` : ''}`,
    ),
  createMedicalTreatment: (customerId: string, payload: TreatmentPayload) =>
    request<{ ok: boolean; treatment: MedicalTreatment }>(
      'panel',
      `/api/panel/customers/${customerId}/medical-treatments`,
      { method: 'POST', body: JSON.stringify(payload) },
    ),
  updateMedicalTreatment: (treatmentId: string, payload: TreatmentPayload) =>
    request<{ ok: boolean; treatment: MedicalTreatment }>(
      'panel',
      `/api/panel/medical-treatments/${treatmentId}`,
      { method: 'PATCH', body: JSON.stringify(payload) },
    ),
  advanceMedicalTreatmentSession: (treatmentId: string) =>
    request<{ ok: boolean; treatment: MedicalTreatment }>(
      'panel',
      `/api/panel/medical-treatments/${treatmentId}/session`,
      { method: 'POST' },
    ),
  addMedicalTreatmentPayment: (treatmentId: string, amount: number) =>
    request<{ ok: boolean; treatment: MedicalTreatment }>(
      'panel',
      `/api/panel/medical-treatments/${treatmentId}/payment`,
      { method: 'POST', body: JSON.stringify({ amount }) },
    ),
  deleteMedicalTreatment: (treatmentId: string) =>
    request<{ ok: boolean }>('panel', `/api/panel/medical-treatments/${treatmentId}`, { method: 'DELETE' }),
  openReservationTicketPdf: async (id: string, codigo: string) => {
    const token = getToken('panel');
    const res = await fetch(`/api/panel/reservations/${id}/ticket`, {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('No se pudo generar el ticket PDF');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.target = '_blank';
    a.download = `${codigo}-ticket.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  uploadReservationVoucher: async (id: string, file: File, ref?: string) => {
    const qs = ref ? `?ref=${encodeURIComponent(ref)}` : '';
    return uploadImageWithFallback<{ ok?: boolean; reservation?: Reservation; error?: string }>(
      'panel',
      `/api/panel/reservations/${id}/voucher${qs}`,
      file,
      { maxDim: 1280, quality: 0.78, maxBytes: 50 * 1024 },
    );
  },
  openReservationVoucher: async (id: string, codigo: string) => {
    const token = getToken('panel');
    const res = await fetch(`/api/panel/reservations/${id}/voucher`, {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Voucher no disponible');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    window.open(url, '_blank', 'noopener,noreferrer');
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
    void codigo;
  },
  downloadTenantBackup: async (slug: string) => {
    const token = getToken('panel');
    const res = await fetch('/api/panel/backup', {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('No se pudo descargar el backup');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-${slug}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  listTenantSavedBackups: () =>
    request<{ counts: Record<string, number> | null; items: SavedBackupInfo[] }>('panel', '/api/panel/backups'),
  createTenantSavedBackup: () =>
    request<{ ok: boolean; backup: SavedBackupInfo }>('panel', '/api/panel/backups', { method: 'POST' }),
  downloadTenantSavedBackup: async (filename: string) => {
    const token = getToken('panel');
    const res = await fetch(`/api/panel/backups/${encodeURIComponent(filename)}/download`, {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('No se pudo descargar el backup');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  deleteTenantSavedBackup: (filename: string) =>
    request<{ ok: boolean }>('panel', `/api/panel/backups/${encodeURIComponent(filename)}`, { method: 'DELETE' }),
  restoreTenantBackup: async (file: File) => {
    const base64 = await fileToBase64(file);
    return request<{ ok?: boolean; restored?: Record<string, number>; error?: string }>('panel', '/api/panel/backup/restore', {
      method: 'POST',
      body: JSON.stringify({ filename: file.name, mimetype: file.type || 'application/octet-stream', base64 }),
    });
  },
  downloadSuperPlatformBackup: async () => {
    const token = getToken('super');
    const res = await fetch('/api/super-admin/backup', {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('No se pudo generar el backup global');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `arm-scroll-backup-${new Date().toISOString().slice(0, 10)}.db`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  restoreSuperPlatformBackup: async (file: File, mode: 'merge' | 'replace' = 'merge') => {
    const endpoint = `/api/super-admin/backup/restore?mode=${encodeURIComponent(mode)}`;
    if (file.size > 10 * 1024 * 1024) {
      const token = getToken('super');
      const form = new FormData();
      form.append('file', file, file.name);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        mode?: 'merge' | 'replace';
        message?: string;
        format?: string;
        tenantsCount?: number;
        addedTenants?: number;
        preservedTenants?: number;
        preRestoreBackup?: string | null;
        restoredFiles?: number;
        error?: string;
      };
      if (!res.ok || data.ok === false) {
        throw new Error(data.error || `Error ${res.status} al restaurar el respaldo global`);
      }
      return data;
    }
    const base64 = await fileToBase64(file);
    return request<{
      ok?: boolean;
      mode?: 'merge' | 'replace';
      message?: string;
      format?: string;
      tenantsCount?: number;
      addedTenants?: number;
      preservedTenants?: number;
      preRestoreBackup?: string | null;
      restoredFiles?: number;
      error?: string;
    }>('super', endpoint, {
      method: 'POST',
      body: JSON.stringify({ filename: file.name, mimetype: file.type || 'application/octet-stream', base64 }),
    });
  },
  restoreSuperSavedBackup: (filename: string, mode: 'merge' | 'replace' = 'merge') =>
    request<{
      ok: boolean;
      mode?: 'merge' | 'replace';
      message?: string;
      format?: string;
      tenantsCount?: number;
      addedTenants?: number;
      preservedTenants?: number;
      preRestoreBackup?: string | null;
      restoredFiles?: number;
      error?: string;
    }>('super', `/api/super-admin/backups/${encodeURIComponent(filename)}/restore?mode=${encodeURIComponent(mode)}`, {
      method: 'POST',
    }),
  downloadSuperTenantBackup: async (tenantId: string, slug: string) => {
    const token = getToken('super');
    const res = await fetch(`/api/super-admin/tenants/${tenantId}/backup`, {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('No se pudo descargar el backup de la empresa');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `backup-${slug}-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  listSuperSavedBackups: () =>
    request<{ items: SavedBackupInfo[] }>('super', '/api/super-admin/backups'),
  createSuperGlobalBackup: () =>
    request<{ ok: boolean; backup: SavedBackupInfo }>('super', '/api/super-admin/backups', { method: 'POST' }),
  createSuperTenantBackup: (tenantId: string) =>
    request<{ ok: boolean; backup: SavedBackupInfo }>('super', `/api/super-admin/backups/tenant/${tenantId}`, { method: 'POST' }),
  downloadSuperSavedBackup: async (filename: string) => {
    const token = getToken('super');
    const res = await fetch(`/api/super-admin/backups/${encodeURIComponent(filename)}/download`, {
      cache: 'no-store',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('No se pudo descargar el backup');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  },
  deleteSuperSavedBackup: (filename: string) =>
    request<{ ok: boolean }>('super', `/api/super-admin/backups/${encodeURIComponent(filename)}`, { method: 'DELETE' }),
  getSuperAccount: () => request<{ email: string }>('super', '/api/super-admin/account'),
  updateSuperAccount: (payload: { current_password: string; new_email: string; new_password: string }) =>
    request<{ ok: boolean; email: string; updatedAt: string }>('super', '/api/super-admin/account', {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),
  listNotifications: () =>
    request<{
      unread: number;
      items: PanelNotification[];
      pending_vouchers?: Proforma[];
      pending_reservation_vouchers?: Reservation[];
    }>('panel', '/api/panel/notifications'),
  markNotificationsRead: () => request<{ ok: boolean }>('panel', '/api/panel/notifications/read', { method: 'POST' }),
  listProductDemand: (status = 'abiertos') =>
    request<{ items: ProductDemandItem[]; pending: number }>('panel', `/api/panel/demand?status=${encodeURIComponent(status)}`),
  setProductDemandStatus: (label_key: string, status: ProductDemandItem['status']) =>
    request<{ ok: boolean }>('panel', '/api/panel/demand', {
      method: 'PATCH',
      body: JSON.stringify({ label_key, status }),
    }),
  getPanelReports: (days: '7' | '30' | '90' | '365' | 'all' = '30') =>
    request<PanelReportResponse>('panel', `/api/panel/reports?days=${encodeURIComponent(days)}`),
};
