import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import { api, type ChatMessage, type Conversation, type TenantSummary } from '../../api/client';

const SALES_PROMPTS = [
  'Cuanto me sale 2 pantallas Samsung A15 y 1 cargador USB-C?',
  'Quiero 2 pantallas Samsung A15',
  'Cuales son sus formas de pago?',
];

const RESERVATION_PROMPTS = [
  'Quiero una cita con el odontologo, que fecha tienen mas libre?',
  'Si, registrame mañana a las 10:00 am, soy Juan Perez',
  'Ver mis reservas',
];

interface CatalogAttachmentMeta {
  catalogPdf: true;
  filename: string;
  totalItems?: number;
  categoriesCount?: number;
}

function parseCatalogPayload(kind: string, raw?: string | null): CatalogAttachmentMeta | null {
  if (kind !== 'file' || !raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<CatalogAttachmentMeta>;
    if (data && data.catalogPdf === true && typeof data.filename === 'string') {
      return {
        catalogPdf: true,
        filename: data.filename,
        totalItems: typeof data.totalItems === 'number' ? data.totalItems : undefined,
        categoriesCount: typeof data.categoriesCount === 'number' ? data.categoriesCount : undefined,
      };
    }
  } catch {
    /* payload no JSON */
  }
  return null;
}

interface ProformaAttachmentMeta {
  proformaId: string;
  numero: string;
  total?: number;
  currency_symbol?: string;
  items_count?: number;
  filename?: string;
}

function parseProformaPayload(kind: string, raw?: string | null): ProformaAttachmentMeta | null {
  if (!raw && kind !== 'proforma') return null;
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<ProformaAttachmentMeta>;
    if (data && typeof data.proformaId === 'string' && typeof data.numero === 'string') {
      return {
        proformaId: data.proformaId,
        numero: data.numero,
        total: typeof data.total === 'number' ? data.total : undefined,
        currency_symbol: typeof data.currency_symbol === 'string' ? data.currency_symbol : 'S/',
        items_count: typeof data.items_count === 'number' ? data.items_count : undefined,
        filename: typeof data.filename === 'string' ? data.filename : `${data.numero}.pdf`,
      };
    }
  } catch {
    /* payload no JSON */
  }
  return null;
}

export function PanelConversations() {
  const { tenant, refreshTenant } = useOutletContext<{ tenant: TenantSummary; refreshTenant: () => Promise<void> }>();
  const modoNegocio = tenant.business_profile?.modo_negocio ?? 'ventas';
  const QUICK_PROMPTS =
    modoNegocio === 'reservas'
      ? RESERVATION_PROMPTS
      : modoNegocio === 'mixto'
        ? [SALES_PROMPTS[0], SALES_PROMPTS[1], RESERVATION_PROMPTS[0], RESERVATION_PROMPTS[1]]
        : SALES_PROMPTS;
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileView, setMobileView] = useState<'list' | 'chat'>('list');
  const [messages, setMessages] = useState<ChatMessage[]>([]);

  const [simPhone, setSimPhone] = useState('51944555666');
  const [simText, setSimText] = useState('');
  const [sending, setSending] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [togglingAutoReply, setTogglingAutoReply] = useState(false);
  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [syncStatusMsg, setSyncStatusMsg] = useState('');
  const [simFeedback, setSimFeedback] = useState('');
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const loadConversations = useCallback(async (keepId?: string | null) => {
    const list = await api.listConversations();
    setConversations(list);
    if (keepId) setSelectedId(keepId);
    else if (list[0]) setSelectedId((prev) => prev ?? list[0].id);
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (!selectedId) return;
    api.getMessages(selectedId).then(setMessages).catch(() => {});
  }, [selectedId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, selectedId]);

  // Auto-polling cada 4s para ver mensajes entrantes reales de WhatsApp en vivo
  useEffect(() => {
    const timer = setInterval(() => {
      loadConversations().catch(() => {});
      if (selectedId) {
        api.getMessages(selectedId).then(setMessages).catch(() => {});
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [loadConversations, selectedId]);

  const selected = conversations.find((c) => c.id === selectedId) ?? null;
  const autoReplyPaused = Boolean(tenant.enabled_tools?.pausar_auto_respuesta);

  async function handleSyncOpenWa() {
    setSyncing(true);
    setSyncStatusMsg('Cargando conversaciones recientes desde WhatsApp...');
    try {
      const [res] = await Promise.all([
        api.syncOpenWaChats(),
        new Promise((r) => setTimeout(r, 650)),
      ]);
      const hora = new Date().toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      if (!res.ok) {
        setSyncStatusMsg(`No se pudieron cargar los chats (${hora}): ${res.error || 'Error al consultar OpenWA.'}`);
      } else {
        const scanned = res.scannedChats ?? 0;
        const total = res.totalConversations ?? 0;
        if (res.importedChats > 0 || res.importedMessages > 0) {
          setSyncStatusMsg(
            `Carga completada (${hora}): ${res.importedChats} chat(s) nuevos y ${res.importedMessages} mensaje(s) importados de ${scanned} revisados. Total en bandeja: ${total}.`,
          );
        } else if (scanned > 0) {
          setSyncStatusMsg(
            `Verificación completada (${hora}): se revisaron ${scanned} chats recientes y todos ya estaban cargados (${total} en bandeja).`,
          );
        } else {
          setSyncStatusMsg(`Conectado (${hora}), sin chats individuales recientes reportados por WhatsApp.`);
        }
        await loadConversations();
      }
    } catch (err) {
      setSyncStatusMsg(`No se pudieron cargar los chats: ${(err as Error).message}`);
    } finally {
      setSyncing(false);
    }
  }

  async function handleToggleAutoReply() {
    setTogglingAutoReply(true);
    try {
      await api.updatePanelMe({
        enabled_tools: {
          ...tenant.enabled_tools,
          pausar_auto_respuesta: !autoReplyPaused,
        },
      });
      await refreshTenant();
    } finally {
      setTogglingAutoReply(false);
    }
  }

  async function toggleHandoff(conv: Conversation) {
    const next = conv.state === 'bot' ? 'handoff' : 'bot';
    await api.setConversationState(conv.id, next);
    setConversations((prev) => prev.map((c) => (c.id === conv.id ? { ...c, state: next } : c)));
  }

  async function handleBulkState(state: 'bot' | 'handoff') {
    setBulkUpdating(true);
    try {
      const res = await api.setAllConversationsState(state);
      setConversations((prev) => prev.map((c) => ({ ...c, state })));
      setSyncStatusMsg(
        state === 'bot'
          ? `Bot activado en ${res.updated} conversación(es). Ahora el asistente responderá automáticamente en esos chats.`
          : `Se pasaron ${res.updated} conversación(es) a modo Asesor (bot pausado en esos chats).`,
      );
    } finally {
      setBulkUpdating(false);
    }
  }

  async function runSimulation(text: string, hasMedia = false, mediaBase64?: string, mediaMimeType?: string) {
    if (!text.trim() && !hasMedia && !mediaBase64) return;
    setSending(true);
    setSimFeedback('');
    try {
      const res = await api.simulatePanelChat({
        from: simPhone,
        name: 'Cliente Prueba',
        text,
        hasMedia: hasMedia || Boolean(mediaBase64),
        mediaBase64,
        mediaMimeType,
      });
      if (!res.accepted) {
        setSimFeedback(`Bloqueado por licencia (${res.reason}): ${res.message ?? ''}`);
        return;
      }
      setSimText('');
      if (res.conversationId) {
        await loadConversations(res.conversationId);
        setMobileView('chat');
      }
      if (res.messages) setMessages(res.messages);
    } catch (err) {
      setSimFeedback((err as Error).message);
    } finally {
      setSending(false);
    }
  }

  function handleSimSubmit(e: FormEvent) {
    e.preventDefault();
    runSimulation(simText, false);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Conversaciones y Simulador en Vivo</h1>
          <p className="text-sm text-slate-500">
            Visualiza mensajes reales de WhatsApp, sincroniza chats recientes o prueba el bot en el simulador
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleSyncOpenWa}
            disabled={syncing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 disabled:opacity-60"
          >
            <Icon icon="lucide:refresh-cw" className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            {syncing ? 'Sincronizando...' : 'Sincronizar chats de WhatsApp'}
          </button>
          <button
            type="button"
            onClick={handleToggleAutoReply}
            disabled={togglingAutoReply}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
              autoReplyPaused
                ? 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <Icon icon={autoReplyPaused ? 'lucide:pause-circle' : 'lucide:bot'} className="h-3.5 w-3.5" />
            {autoReplyPaused ? 'Auto-respuesta WhatsApp: Pausada (solo recibir)' : 'Auto-respuesta WhatsApp: Activa'}
          </button>
        </div>
      </div>

      {syncStatusMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">{syncStatusMsg}</div>
      )}

      {autoReplyPaused && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <div className="flex items-start gap-2.5">
            <Icon icon="lucide:pause-circle" className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            <div>
              <span className="font-semibold">La auto-respuesta global de WhatsApp está PAUSADA (solo recibir).</span>{' '}
              El simulador de abajo sí responderá para tus pruebas, pero en WhatsApp real el bot no contestará hasta que actives la auto-respuesta.
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleAutoReply}
            disabled={togglingAutoReply}
            className="shrink-0 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500 disabled:opacity-60"
          >
            {togglingAutoReply ? 'Activando...' : 'Activar auto-respuesta en WhatsApp'}
          </button>
        </div>
      )}

      {/* Simulador rápido - solo visible si está habilitado por Super Admin */}
      {tenant.simulator_enabled !== false && (
        <section className="rounded-xl border border-blue-200 bg-white p-4 shadow-xs">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <Icon icon="lucide:flask-conical" className="h-4 w-4 text-blue-600" />
              Simulador de mensaje entrante
            </div>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_PROMPTS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                disabled={sending}
                onClick={() => runSimulation(prompt, false)}
                className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-left text-xs text-slate-700 whitespace-normal hover:bg-slate-100 disabled:opacity-50"
              >
                {prompt}
              </button>
            ))}
            <button
              type="button"
              disabled={sending}
              onClick={() => runSimulation('', true)}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:opacity-50"
            >
              Simular comprobante
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100">
              <Icon icon="lucide:image-plus" className="h-3.5 w-3.5" />
              Subir foto voucher
              <input
                type="file"
                accept="image/*"
                className="hidden"
                disabled={sending}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => {
                    const dataUrl = typeof reader.result === 'string' ? reader.result : '';
                    if (dataUrl) {
                      runSimulation(simText.trim() || 'Envío foto de mi voucher de pago', true, dataUrl, file.type || 'image/jpeg');
                    }
                  };
                  reader.readAsDataURL(file);
                }}
              />
            </label>
          </div>
        </div>

        <form onSubmit={handleSimSubmit} className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={simPhone}
            onChange={(e) => setSimPhone(e.target.value)}
            placeholder="Teléfono cliente"
            aria-label="Teléfono del cliente simulado"
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm sm:w-40"
          />
          <input
            type="text"
            value={simText}
            onChange={(e) => setSimText(e.target.value)}
            placeholder="Escribe un mensaje de prueba como cliente..."
            aria-label="Mensaje de prueba"
            className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          />
          <button
            type="submit"
            disabled={sending || !simText.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50"
          >
            <Icon icon={sending ? 'lucide:loader-2' : 'lucide:send'} className={`h-4 w-4 ${sending ? 'animate-spin' : ''}`} />
            {sending ? 'Respondiendo...' : 'Probar'}
          </button>
        </form>
        {simFeedback && (
          <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">{simFeedback}</div>
        )}
      </section>
      )}

      <div className="grid min-h-[65dvh] md:min-h-[520px] grid-cols-1 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs md:grid-cols-3">
        <div className={`${mobileView === 'chat' ? 'hidden md:block' : 'block'} border-b border-slate-200 md:border-r md:border-b-0`}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Chats recientes ({conversations.length})
            </span>
            {conversations.length > 0 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={bulkUpdating}
                  onClick={() => handleBulkState('bot')}
                  title="Activar respuesta automática del bot en todos los chats"
                  className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                >
                  Todos a Bot
                </button>
                <button
                  type="button"
                  disabled={bulkUpdating}
                  onClick={() => handleBulkState('handoff')}
                  title="Pausar todos los chats en modo Asesor"
                  className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                >
                  Todos a Asesor
                </button>
              </div>
            )}
          </div>
          <div className="max-h-[450px] divide-y divide-slate-100 overflow-y-auto">
            {conversations.length === 0 ? (
              <p className="p-4 text-xs text-slate-500">Sin conversaciones registradas.</p>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(c.id);
                    setMobileView('chat');
                  }}
                  className={`flex w-full items-center justify-between gap-2 px-4 py-3 text-left transition ${
                    selectedId === c.id ? 'bg-blue-50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-slate-900">{c.customer_name || c.customer_wa_id || c.chat_id}</div>
                    <div className="truncate text-xs text-slate-500">{c.last_message_body || c.chat_id}</div>
                  </div>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                      c.state === 'handoff' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                    }`}
                  >
                    {c.state === 'handoff' ? 'Asesor' : 'Bot'}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>

        <div className={`${mobileView === 'list' ? 'hidden md:flex' : 'flex'} flex-col md:col-span-2`}>
          {selected ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-3 sm:px-4 py-3">
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() => setMobileView('list')}
                    aria-label="Volver a la lista de chats"
                    className="shrink-0 rounded-lg border border-slate-200 p-1.5 text-slate-600 md:hidden"
                  >
                    <Icon icon="lucide:arrow-left" className="h-4 w-4" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-slate-900">{selected.customer_name || selected.chat_id}</div>
                    <div className="text-xs text-slate-500">Turnos hoy: {selected.turns_today}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => toggleHandoff(selected)}
                  className={`shrink-0 inline-flex items-center gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-medium ${
                    selected.state === 'bot'
                      ? 'border border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  }`}
                >
                  <Icon icon={selected.state === 'bot' ? 'lucide:user-check' : 'lucide:bot'} className="h-3.5 w-3.5" />
                  {selected.state === 'bot' ? 'Pausar bot (modo asesor)' : 'Devolver al bot'}
                </button>
              </div>

              {selected.state === 'handoff' && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2 text-[11px] text-amber-900">
                  <span>
                    Este chat está en modo <strong>Asesor</strong>: en WhatsApp real el bot no responderá a este contacto hasta que pulses <strong>Devolver al bot</strong>.
                  </span>
                </div>
              )}

              <div className="max-h-[55dvh] md:max-h-[460px] flex-1 space-y-2.5 overflow-y-auto bg-slate-50 p-3 sm:p-4">
                {messages.map((m) => {
                  const proformaMeta = parseProformaPayload(m.kind, m.payload);
                  const catalogMeta = parseCatalogPayload(m.kind, m.payload);
                  return (
                    <div
                      key={m.id}
                      className={`max-w-[85%] rounded-xl px-3.5 py-2 text-xs whitespace-pre-wrap ${
                        m.direction === 'in'
                          ? 'mr-auto bg-white text-slate-800 shadow-2xs ring-1 ring-slate-200'
                          : m.direction === 'out'
                            ? 'ml-auto bg-blue-600 text-white'
                            : 'mx-auto bg-slate-200 text-slate-700'
                      }`}
                    >
                      {proformaMeta ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2.5 rounded-lg bg-white/95 p-2.5 text-slate-800 shadow-xs">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                              <Icon icon="lucide:file-text" className="h-5 w-5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold text-slate-900">
                                {proformaMeta.filename || `${proformaMeta.numero}.pdf`}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Proforma PDF
                                {typeof proformaMeta.total === 'number'
                                  ? ` · ${proformaMeta.currency_symbol || 'S/'} ${proformaMeta.total.toFixed(2)}`
                                  : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => api.openProformaPdf(proformaMeta.proformaId, proformaMeta.numero).catch(() => {})}
                              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-blue-500"
                            >
                              <Icon icon="lucide:download" className="h-3.5 w-3.5" />
                              Ver PDF
                            </button>
                          </div>
                          {m.body && !/^Documento PDF adjunto:/i.test(m.body.trim()) && (
                            <div className="pt-0.5">{m.body}</div>
                          )}
                        </div>
                      ) : catalogMeta ? (
                        <div className="space-y-2">
                          <div className="flex items-center gap-2.5 rounded-lg bg-white/95 p-2.5 text-slate-800 shadow-xs">
                            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                              <Icon icon="lucide:book-open" className="h-5 w-5" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="truncate font-semibold text-slate-900">{catalogMeta.filename}</div>
                              <div className="text-[11px] text-slate-500">
                                Catálogo PDF
                                {typeof catalogMeta.totalItems === 'number'
                                  ? ` · ${catalogMeta.totalItems} productos`
                                  : ''}
                                {typeof catalogMeta.categoriesCount === 'number'
                                  ? ` · ${catalogMeta.categoriesCount} categorías`
                                  : ''}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => api.openCatalogPdf(tenant.slug).catch(() => {})}
                              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px] font-medium text-white hover:bg-blue-500"
                            >
                              <Icon icon="lucide:download" className="h-3.5 w-3.5" />
                              Ver PDF
                            </button>
                          </div>
                          {m.body && <div className="pt-0.5">{m.body}</div>}
                        </div>
                      ) : (
                        <div>{m.body}</div>
                      )}
                      <div className={`mt-1 text-[10px] ${m.direction === 'out' ? 'text-blue-100' : 'text-slate-400'}`}>
                        {m.created_at.slice(11, 19)}
                      </div>
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center p-6 text-sm text-slate-400">
              Selecciona una conversación para ver el historial.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
