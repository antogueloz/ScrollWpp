import { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import {
  api,
  type PublicTenantAiConfig,
  type TenantAiProvider,
  type TenantSummary,
} from '../../api/client';

const TENANT_PROVIDERS: TenantAiProvider[] = ['openai', 'gemini', 'anthropic'];

const PROVIDER_META: Record<
  TenantAiProvider,
  {
    label: string;
    short: string;
    hint: string;
    placeholder: string;
    presets: { tag: string; primary: string; fallback: string }[];
  }
> = {
  openai: {
    label: 'OpenAI',
    short: 'OpenAI',
    hint: 'Cuenta oficial de OpenAI (GPT-4o mini, GPT-4.1 mini, etc.).',
    placeholder: 'sk-proj-...',
    presets: [
      { tag: 'GPT-4o Mini', primary: 'gpt-4o-mini', fallback: 'gpt-4.1-mini' },
      { tag: 'GPT-4.1 Mini', primary: 'gpt-4.1-mini', fallback: 'gpt-4o-mini' },
    ],
  },
  gemini: {
    label: 'Google Gemini',
    short: 'Gemini',
    hint: 'API Key oficial de Google AI Studio.',
    placeholder: 'AIzaSy...',
    presets: [
      { tag: 'Gemini 2.5 Flash', primary: 'gemini-2.5-flash', fallback: 'gemini-2.0-flash' },
      { tag: 'Gemini 2.0 Flash', primary: 'gemini-2.0-flash', fallback: 'gemini-1.5-flash' },
    ],
  },
  anthropic: {
    label: 'Anthropic Claude',
    short: 'Claude',
    hint: 'Cuenta oficial de Anthropic Claude.',
    placeholder: 'sk-ant-api03-...',
    presets: [
      { tag: 'Claude 3.5 Haiku', primary: 'claude-3-5-haiku-latest', fallback: 'claude-3-7-sonnet-latest' },
      { tag: 'Claude Sonnet 4', primary: 'claude-sonnet-4-20250514', fallback: 'claude-3-5-haiku-latest' },
    ],
  },
  openrouter: {
    label: 'OpenRouter (Modo Test / Free)',
    short: 'OpenRouter',
    hint: 'Ideal para probar el sistema usando claves y modelos gratuitos (:free) de OpenRouter.',
    placeholder: 'sk-or-v1-...',
    presets: [
      { tag: 'Auto Free (Recomendado)', primary: 'openrouter/free', fallback: 'google/gemma-4-26b-a4b-it:free' },
      { tag: 'Nemotron Free', primary: 'nvidia/nemotron-3.5-lightning:free', fallback: 'openrouter/free' },
      { tag: 'GPT-4o Mini (con saldo)', primary: 'openai/gpt-4o-mini', fallback: 'openrouter/free' },
    ],
  },
};

export function PanelAiSettings() {
  const { tenant, refreshTenant } = useOutletContext<{ tenant: TenantSummary; refreshTenant: () => Promise<void> }>();
  const [cfg, setCfg] = useState<PublicTenantAiConfig | null>(null);
  const [keyInputs, setKeyInputs] = useState<Record<TenantAiProvider, string>>({
    openai: '',
    gemini: '',
    anthropic: '',
    openrouter: '',
  });
  const [showKeyFor, setShowKeyFor] = useState<Record<TenantAiProvider, boolean>>({
    openai: false,
    gemini: false,
    anthropic: false,
    openrouter: false,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [testVerified, setTestVerified] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setCfg(await api.getPanelAiSettings());
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function movePriority(provider: TenantAiProvider, dir: -1 | 1) {
    if (!cfg) return;
    const order = [...cfg.priorityOrder];
    const idx = order.indexOf(provider);
    if (idx === -1) return;
    const target = idx + dir;
    if (target < 0 || target >= order.length) return;
    [order[idx], order[target]] = [order[target], order[idx]];
    setCfg({ ...cfg, priorityOrder: order, provider: order[0] });
    setTestVerified(false);
  }

  async function handleSave(andTest: boolean) {
    if (!cfg) return;
    setSaving(true);
    setFeedback(null);
    setTestVerified(false);
    try {
      const providersPayload: Record<string, { apiKey?: string; modelPrimary: string; modelFallback: string }> = {};
      TENANT_PROVIDERS.forEach((p) => {
        providersPayload[p] = {
          modelPrimary: cfg.providers[p].modelPrimary,
          modelFallback: cfg.providers[p].modelFallback,
          ...(keyInputs[p].trim() ? { apiKey: keyInputs[p].trim() } : {}),
        };
      });
      const updated = await api.savePanelAiSettings({
        provider: cfg.priorityOrder[0],
        priorityOrder: cfg.priorityOrder,
        providers: providersPayload,
      });
      setCfg(updated);
      setKeyInputs({ openai: '', gemini: '', anthropic: '', openrouter: '' });
      await refreshTenant();

      if (andTest) {
        const res = await api.testPanelAi();
        const label = PROVIDER_META[(res.provider as TenantAiProvider) ?? 'openai']?.label ?? res.provider;
        setTestVerified(Boolean(res.ok));
        setFeedback({
          ok: res.ok,
          text: res.ok
            ? `Conectado con ${label} (${res.model}) en ${res.latencyMs}ms. Respuesta: "${res.reply}"`
            : `Configuración guardada, pero falló la prueba: ${res.error}`,
        });
      } else {
        setFeedback({
          ok: true,
          text:
            updated.configuredCount > 0
              ? `Configuración guardada. Tienes ${updated.configuredCount} clave(s) propia(s) activa(s) con respaldo automático.`
              : 'Configuración guardada. No tienes claves propias registradas; el sistema usará el motor de prueba global si está disponible.',
        });
      }
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function handleTestCurrent() {
    setSaving(true);
    setFeedback(null);
    setTestVerified(false);
    try {
      const res = await api.testPanelAi();
      const label = PROVIDER_META[(res.provider as TenantAiProvider) ?? 'openai']?.label ?? res.provider;
      setTestVerified(Boolean(res.ok));
      setFeedback({
        ok: res.ok,
        text: res.ok
          ? `Conexión verificada con ${label} (${res.model}) en ${res.latencyMs}ms. Respuesta: "${res.reply}"`
          : `Falló la prueba de conexión: ${res.error}`,
      });
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  async function handleClearKey(provider: TenantAiProvider) {
    setSaving(true);
    setFeedback(null);
    setTestVerified(false);
    try {
      const updated = await api.savePanelAiSettings({ providers: { [provider]: { clearApiKey: true } } });
      setCfg(updated);
      setKeyInputs((prev) => ({ ...prev, [provider]: '' }));
      await refreshTenant();
      setFeedback({ ok: true, text: `API Key de ${PROVIDER_META[provider].label} eliminada.` });
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setSaving(false);
    }
  }

  if (loading || !cfg) {
    return <div className="py-10 text-center text-sm text-slate-500">Cargando configuración de IA...</div>;
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold text-slate-900">Mis Motores de Inteligencia Artificial</h1>
        <p className="mt-1 text-sm text-slate-600">
          Configura 1, 2 o las 3 IAs oficiales para {tenant.name} (OpenAI, Google Gemini y Anthropic Claude). Si los tokens o créditos de una IA se agotan, el sistema pasará automáticamente a la siguiente sin detener la atención. Solo recibirás aviso de corte si se agotan todas las que hayas registrado.
        </p>
      </div>

      {/* Alerta crítica si TODAS las IAs configuradas se quedaron sin tokens */}
      {cfg.allExhausted && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
          <Icon icon="lucide:alert-triangle" className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div>
            <div className="font-semibold">Tus motores de IA configurados se quedaron sin tokens o cuota</div>
            <p className="mt-1 text-rose-800">
              Mientras recargas saldo en tu proveedor o agregas otra de las 3 IAs disponibles, el asistente responderá con reglas básicas para no dejar sin atención a tus clientes.
            </p>
          </div>
        </div>
      )}

      {/* Resumen de estado y failover */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-violet-50 text-violet-700">
              <Icon icon="lucide:sparkles" className="h-5 w-5" />
            </div>
            <div>
              <div className="text-xs font-medium text-slate-500">Motor activo en este momento</div>
              <div className="text-sm font-semibold text-slate-900">
                {cfg.effective.configured
                  ? `${cfg.effective.providerLabel} (${cfg.effective.modelPrimary})`
                  : 'Sin API Key activa (modo reglas locales)'}
              </div>
              {cfg.effective.configured && cfg.effective.source === 'plataforma' && cfg.configuredCount === 0 && (
                <div className="mt-0.5 text-[11px] text-violet-700">
                  Motor global de prueba asignado por el sistema. Si agregas una clave propia abajo, tendrá prioridad automática.
                </div>
              )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
              {cfg.configuredCount > 0
                ? `${cfg.configuredCount} clave(s) propia(s) activa(s)`
                : cfg.effective.configured
                  ? '0 claves propias · Usando IA de prueba'
                  : '0 claves propias'}
            </span>
            {cfg.configuredCount >= 2 && !cfg.allExhausted && (
              <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 ring-1 ring-emerald-600/20">
                <Icon icon="lucide:shield-check" className="h-3.5 w-3.5" />
                Respaldo automático activo
              </span>
            )}
          </div>
        </div>
      </section>

      {/* Tarjetas en orden de prioridad */}
      <div className="space-y-4">
        {cfg.priorityOrder.map((p, index) => {
          const provCfg = cfg.providers[p];
          const meta = PROVIDER_META[p];
          const isExhausted = provCfg.status === 'exhausted';
          const isReady = provCfg.status === 'ready';

          return (
            <section
              key={p}
              className={`rounded-xl border bg-white p-5 shadow-xs transition ${
                isExhausted
                  ? 'border-rose-300 bg-rose-50/20'
                  : isReady
                    ? 'border-emerald-200'
                    : 'border-slate-200'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-900 text-xs font-bold text-white">
                    #{index + 1}
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm font-semibold text-slate-900">{meta.label}</h2>
                      {isReady && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-medium text-emerald-800">
                          Activa · {provCfg.maskedKey}
                        </span>
                      )}
                      {isExhausted && (
                        <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-medium text-rose-800">
                          Sin tokens / cuota — en respaldo
                        </span>
                      )}
                      {!provCfg.hasApiKey && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">
                          No configurada
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{meta.hint}</p>
                    {isExhausted && provCfg.lastError && (
                      <p className="mt-1 text-[11px] text-rose-700">Último error: {provCfg.lastError}</p>
                    )}
                  </div>
                </div>

                {/* Controles de prioridad */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    disabled={index === 0}
                    onClick={() => movePriority(p, -1)}
                    title="Subir prioridad"
                    className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <Icon icon="lucide:arrow-up" className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={index === cfg.priorityOrder.length - 1}
                    onClick={() => movePriority(p, 1)}
                    title="Bajar prioridad"
                    className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40"
                  >
                    <Icon icon="lucide:arrow-down" className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-4 space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-700">
                    {provCfg.hasApiKey ? 'Nueva API Key (dejar vacío para mantener la actual)' : `API Key de ${meta.short}`}
                  </label>
                  <div className="flex gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showKeyFor[p] ? 'text' : 'password'}
                        value={keyInputs[p]}
                        onChange={(e) => {
                          setKeyInputs({ ...keyInputs, [p]: e.target.value });
                          setTestVerified(false);
                        }}
                        placeholder={provCfg.hasApiKey ? '•••••••••••••••••••• (guardada)' : meta.placeholder}
                        className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-9 pl-3 text-sm"
                      />
                      <button
                        type="button"
                        onClick={() => setShowKeyFor({ ...showKeyFor, [p]: !showKeyFor[p] })}
                        aria-label={showKeyFor[p] ? 'Ocultar clave' : 'Mostrar clave'}
                        className="absolute top-2 right-2.5 text-slate-400 hover:text-slate-700"
                      >
                        <Icon icon={showKeyFor[p] ? 'lucide:eye-off' : 'lucide:eye'} className="h-4 w-4" />
                      </button>
                    </div>
                    {provCfg.hasApiKey && (
                      <button
                        type="button"
                        onClick={() => handleClearKey(p)}
                        disabled={saving}
                        className="rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Modelo principal</label>
                    <input
                      type="text"
                      value={provCfg.modelPrimary}
                      onChange={(e) => {
                        setCfg({
                          ...cfg,
                          providers: {
                            ...cfg.providers,
                            [p]: { ...provCfg, modelPrimary: e.target.value },
                          },
                        });
                        setTestVerified(false);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-700">Modelo de respaldo</label>
                    <input
                      type="text"
                      value={provCfg.modelFallback}
                      onChange={(e) => {
                        setCfg({
                          ...cfg,
                          providers: {
                            ...cfg.providers,
                            [p]: { ...provCfg, modelFallback: e.target.value },
                          },
                        });
                        setTestVerified(false);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-500">Sugeridos:</span>
                  {meta.presets.map((preset) => (
                    <button
                      key={preset.tag}
                      type="button"
                      onClick={() => {
                        setCfg({
                          ...cfg,
                          providers: {
                            ...cfg.providers,
                            [p]: { ...provCfg, modelPrimary: preset.primary, modelFallback: preset.fallback },
                          },
                        });
                        setTestVerified(false);
                      }}
                      className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] text-slate-700 hover:border-violet-400 hover:bg-violet-50"
                    >
                      {preset.tag}
                    </button>
                  ))}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {feedback && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            feedback.ok ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-rose-300 bg-rose-50 text-rose-800'
          }`}
        >
          <Icon
            icon={feedback.ok ? 'lucide:check-circle-2' : 'lucide:alert-circle'}
            className={`h-4 w-4 shrink-0 ${feedback.ok ? 'text-emerald-600' : 'text-rose-600'}`}
          />
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          onClick={handleTestCurrent}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-lg border border-violet-200 bg-violet-50 px-4 py-2 text-xs font-medium text-violet-800 hover:bg-violet-100 disabled:opacity-60"
        >
          <Icon icon="lucide:zap" className="h-3.5 w-3.5" />
          Probar conexión actual
        </button>
        <button
          type="button"
          onClick={() => handleSave(false)}
          disabled={saving}
          className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-60"
        >
          {saving ? 'Guardando...' : 'Guardar configuración'}
        </button>
        <button
          type="button"
          onClick={() => handleSave(true)}
          disabled={saving}
          className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium text-white disabled:opacity-60 ${
            testVerified && !saving ? 'bg-emerald-600 hover:bg-emerald-500' : 'bg-violet-600 hover:bg-violet-500'
          }`}
        >
          <Icon icon={testVerified && !saving ? 'lucide:check' : 'lucide:sparkles'} className="h-3.5 w-3.5" />
          {saving ? 'Probando...' : testVerified ? 'Conectado · Listo' : 'Guardar y Probar IA'}
        </button>
      </div>
    </div>
  );
}
