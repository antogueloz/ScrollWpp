import { config } from '../config.js';
import { logger } from '../lib/logger.js';
import { getDb } from '../db/connection.js';
import { decryptJson, encryptJson, randomId } from '../lib/crypto.js';

export type AiProvider = 'openrouter' | 'gemini' | 'openai' | 'anthropic';
// Las empresas solo usan las 3 IAs oficiales; OpenRouter queda reservado al Super Admin (modo testeo).
export type TenantAiProvider = 'anthropic' | 'gemini' | 'openai';

export const TENANT_AI_PROVIDERS: TenantAiProvider[] = ['anthropic', 'gemini', 'openai'];

export const AI_PROVIDER_LABELS: Record<AiProvider, string> = {
  openrouter: 'OpenRouter',
  gemini: 'Google Gemini',
  openai: 'OpenAI',
  anthropic: 'Anthropic Claude',
};

export interface AiProviderConfig {
  apiKey: string;
  modelPrimary: string;
  modelFallback: string;
}

export interface AiSettings {
  activeProvider: AiProvider;
  maxTurnsPerDay: number;
  providers: Record<AiProvider, AiProviderConfig>;
}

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

export interface SaveAiSettingsPatch {
  activeProvider?: AiProvider;
  maxTurnsPerDay?: number;
  providers?: Partial<
    Record<
      AiProvider,
      {
        apiKey?: string;
        clearApiKey?: boolean;
        modelPrimary?: string;
        modelFallback?: string;
      }
    >
  >;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatResult {
  content: string;
  model: string;
  provider?: AiProvider;
  promptTokens: number;
  completionTokens: number;
}

export class AiUnavailableError extends Error {
  constructor(message: string, public cause?: unknown) {
    super(message);
    this.name = 'AiUnavailableError';
  }
}

export class AiAllExhaustedError extends AiUnavailableError {
  constructor(
    message: string,
    public quotaExhausted: boolean,
    public failedProviders: TenantAiProvider[],
  ) {
    super(message);
    this.name = 'AiAllExhaustedError';
  }
}

const TIMEOUT_MS = 45_000;
const SETTINGS_KEY = 'ai_config';
const PROVIDERS: AiProvider[] = ['openrouter', 'gemini', 'openai', 'anthropic'];

const DEPRECATED_OPENROUTER_FREE_SLUGS = new Set([
  'meta-llama/llama-3.3-70b-instruct:free',
  'deepseek/deepseek-chat-v3-0324:free',
]);

/** Reemplaza slugs gratuitos dados de baja en OpenRouter por el auto-router gratuito vigente. */
export function sanitizeOpenRouterModel(model: string | undefined, fallbackDefault: string): string {
  const clean = (model ?? '').trim();
  if (!clean) return fallbackDefault;
  return DEPRECATED_OPENROUTER_FREE_SLUGS.has(clean) ? 'openrouter/free' : clean;
}

/** Elimina emojis Unicode accidentales en respuestas de modelos externos para cumplir política sin emojis. */
export function stripEmojis(text: string): string {
  return text
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function defaultAiSettings(): AiSettings {
  return {
    activeProvider: config.ai.provider,
    maxTurnsPerDay: config.ai.maxTurnsPerDay,
    providers: {
      openrouter: { ...config.ai.providers.openrouter },
      gemini: { ...config.ai.providers.gemini },
      openai: { ...config.ai.providers.openai },
      anthropic: { ...config.ai.providers.anthropic },
    },
  };
}

export function maskApiKey(key: string): string {
  const clean = key.trim();
  if (!clean) return '';
  if (clean.length <= 10) return '****';
  return `${clean.slice(0, 6)}...${clean.slice(-4)}`;
}

export function getAiSettings(): AiSettings {
  const defaults = defaultAiSettings();
  try {
    const row = getDb()
      .prepare('SELECT value_enc FROM platform_settings WHERE key = ?')
      .get(SETTINGS_KEY) as { value_enc: string } | undefined;
    if (!row?.value_enc) return defaults;
    const saved = decryptJson<Partial<AiSettings>>(row.value_enc);
    const merged: AiSettings = {
      activeProvider: PROVIDERS.includes(saved.activeProvider as AiProvider)
        ? (saved.activeProvider as AiProvider)
        : defaults.activeProvider,
      maxTurnsPerDay:
        typeof saved.maxTurnsPerDay === 'number' && saved.maxTurnsPerDay > 0
          ? saved.maxTurnsPerDay
          : defaults.maxTurnsPerDay,
      providers: {
        openrouter: {
          apiKey: saved.providers?.openrouter?.apiKey ?? defaults.providers.openrouter.apiKey,
          modelPrimary: sanitizeOpenRouterModel(saved.providers?.openrouter?.modelPrimary, defaults.providers.openrouter.modelPrimary),
          modelFallback: sanitizeOpenRouterModel(saved.providers?.openrouter?.modelFallback, defaults.providers.openrouter.modelFallback),
        },
        gemini: {
          apiKey: saved.providers?.gemini?.apiKey ?? defaults.providers.gemini.apiKey,
          modelPrimary: saved.providers?.gemini?.modelPrimary || defaults.providers.gemini.modelPrimary,
          modelFallback: saved.providers?.gemini?.modelFallback ?? defaults.providers.gemini.modelFallback,
        },
        openai: {
          apiKey: saved.providers?.openai?.apiKey ?? defaults.providers.openai.apiKey,
          modelPrimary: saved.providers?.openai?.modelPrimary || defaults.providers.openai.modelPrimary,
          modelFallback: saved.providers?.openai?.modelFallback ?? defaults.providers.openai.modelFallback,
        },
        anthropic: {
          apiKey: saved.providers?.anthropic?.apiKey ?? defaults.providers.anthropic.apiKey,
          modelPrimary: saved.providers?.anthropic?.modelPrimary || defaults.providers.anthropic.modelPrimary,
          modelFallback: saved.providers?.anthropic?.modelFallback ?? defaults.providers.anthropic.modelFallback,
        },
      },
    };
    return merged;
  } catch {
    return defaults;
  }
}

export function getPublicAiSettings(): PublicAiSettings {
  const s = getAiSettings();
  return {
    activeProvider: s.activeProvider,
    maxTurnsPerDay: s.maxTurnsPerDay,
    providers: {
      openrouter: {
        hasApiKey: Boolean(s.providers.openrouter.apiKey.trim()),
        maskedKey: maskApiKey(s.providers.openrouter.apiKey),
        modelPrimary: s.providers.openrouter.modelPrimary,
        modelFallback: s.providers.openrouter.modelFallback,
      },
      gemini: {
        hasApiKey: Boolean(s.providers.gemini.apiKey.trim()),
        maskedKey: maskApiKey(s.providers.gemini.apiKey),
        modelPrimary: s.providers.gemini.modelPrimary,
        modelFallback: s.providers.gemini.modelFallback,
      },
      openai: {
        hasApiKey: Boolean(s.providers.openai.apiKey.trim()),
        maskedKey: maskApiKey(s.providers.openai.apiKey),
        modelPrimary: s.providers.openai.modelPrimary,
        modelFallback: s.providers.openai.modelFallback,
      },
      anthropic: {
        hasApiKey: Boolean(s.providers.anthropic.apiKey.trim()),
        maskedKey: maskApiKey(s.providers.anthropic.apiKey),
        modelPrimary: s.providers.anthropic.modelPrimary,
        modelFallback: s.providers.anthropic.modelFallback,
      },
    },
  };
}

export function getActiveAiSummary(): {
  provider: AiProvider;
  providerLabel: string;
  configured: boolean;
  modelPrimary: string;
  modelFallback: string;
  maxTurnsPerDay: number;
} {
  const s = getAiSettings();
  const active = s.providers[s.activeProvider];
  return {
    provider: s.activeProvider,
    providerLabel: AI_PROVIDER_LABELS[s.activeProvider],
    configured: Boolean(active.apiKey.trim()),
    modelPrimary: active.modelPrimary,
    modelFallback: active.modelFallback,
    maxTurnsPerDay: s.maxTurnsPerDay,
  };
}

export function saveAiSettings(patch: SaveAiSettingsPatch): PublicAiSettings {
  const current = getAiSettings();
  const next: AiSettings = {
    activeProvider:
      patch.activeProvider && PROVIDERS.includes(patch.activeProvider)
        ? patch.activeProvider
        : current.activeProvider,
    maxTurnsPerDay:
      typeof patch.maxTurnsPerDay === 'number' && patch.maxTurnsPerDay >= 1 && patch.maxTurnsPerDay <= 500
        ? Math.round(patch.maxTurnsPerDay)
        : current.maxTurnsPerDay,
    providers: {
      openrouter: { ...current.providers.openrouter },
      gemini: { ...current.providers.gemini },
      openai: { ...current.providers.openai },
      anthropic: { ...current.providers.anthropic },
    },
  };

  if (patch.providers) {
    for (const p of PROVIDERS) {
      const incoming = patch.providers[p];
      if (!incoming) continue;
      if (incoming.clearApiKey) {
        next.providers[p].apiKey = '';
      } else if (typeof incoming.apiKey === 'string') {
        const trimmed = incoming.apiKey.trim();
        if (trimmed && trimmed !== '***') {
          next.providers[p].apiKey = trimmed;
        }
      }
      if (typeof incoming.modelPrimary === 'string' && incoming.modelPrimary.trim()) {
        next.providers[p].modelPrimary = incoming.modelPrimary.trim();
      }
      if (typeof incoming.modelFallback === 'string') {
        next.providers[p].modelFallback = incoming.modelFallback.trim();
      }
    }
  }

  const enc = encryptJson(next);
  getDb()
    .prepare(
      `INSERT INTO platform_settings (key, value_enc, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_enc = excluded.value_enc, updated_at = excluded.updated_at`,
    )
    .run(SETTINGS_KEY, enc, new Date().toISOString());

  logger.info({ activeProvider: next.activeProvider }, 'Configuración de IA actualizada');
  return getPublicAiSettings();
}

// ── IA propia por empresa (hasta 3 motores oficiales: Claude, Gemini y OpenAI) ──
export type TenantAiMode = 'platform' | 'own';

export interface TenantAiConfig {
  mode: TenantAiMode;
  provider: AiProvider;
  priorityOrder: TenantAiProvider[];
  providers: Record<AiProvider, AiProviderConfig>;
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
    configuredCount: number;
    activeHealthyCount: number;
    allExhausted: boolean;
  };
  simulator_enabled: boolean;
  ai_test_enabled: boolean;
  ai_test_expires_at: string | null;
}

export interface SaveTenantAiPatch {
  mode?: TenantAiMode;
  provider?: AiProvider;
  priorityOrder?: TenantAiProvider[];
  providers?: SaveAiSettingsPatch['providers'];
}

interface ProviderRuntimeHealth {
  failedAt: number;
  quotaExhausted: boolean;
  lastError: string;
}

const DEFAULT_PRIORITY_ORDER: TenantAiProvider[] = ['openai', 'gemini', 'anthropic'];
const QUOTA_COOLDOWN_MS = 10 * 60_000;
const providerHealth = new Map<string, ProviderRuntimeHealth>();

function healthKey(tenantId: string, provider: AiProvider): string {
  return `${tenantId}:${provider}`;
}

export function resetTenantProviderHealth(tenantId?: string, provider?: TenantAiProvider): void {
  if (!tenantId) {
    providerHealth.clear();
    return;
  }
  if (provider) {
    providerHealth.delete(healthKey(tenantId, provider));
    return;
  }
  for (const key of providerHealth.keys()) {
    if (key.startsWith(`${tenantId}:`)) providerHealth.delete(key);
  }
}

export function isQuotaOrTokenError(msg: string): boolean {
  return /\b(402|429)\b|insufficient_quota|credit balance|quota|resource_exhausted|billing|rate_limit|limit_reached|tokens?\s+exhausted|saldo|sin\s+cr[eé]dito/i.test(
    msg,
  );
}

function getActiveProviderHealth(tenantId: string, provider: TenantAiProvider): ProviderRuntimeHealth | null {
  const entry = providerHealth.get(healthKey(tenantId, provider));
  if (!entry) return null;
  if (Date.now() - entry.failedAt > QUOTA_COOLDOWN_MS) {
    providerHealth.delete(healthKey(tenantId, provider));
    return null;
  }
  return entry;
}

function normalizePriorityOrder(order?: unknown, preferred?: AiProvider): TenantAiProvider[] {
  const out: TenantAiProvider[] = [];
  if (preferred && TENANT_AI_PROVIDERS.includes(preferred as TenantAiProvider) && !Array.isArray(order)) {
    out.push(preferred as TenantAiProvider);
  }
  if (Array.isArray(order)) {
    for (const item of order) {
      if (TENANT_AI_PROVIDERS.includes(item as TenantAiProvider) && !out.includes(item as TenantAiProvider)) {
        out.push(item as TenantAiProvider);
      }
    }
  }
  for (const p of DEFAULT_PRIORITY_ORDER) {
    if (!out.includes(p)) out.push(p);
  }
  return out;
}

function defaultTenantAiConfig(): TenantAiConfig {
  const g = defaultAiSettings();
  return {
    mode: 'platform',
    provider: 'openai',
    priorityOrder: [...DEFAULT_PRIORITY_ORDER],
    providers: {
      openrouter: { apiKey: '', modelPrimary: g.providers.openrouter.modelPrimary, modelFallback: g.providers.openrouter.modelFallback },
      gemini: { apiKey: '', modelPrimary: g.providers.gemini.modelPrimary, modelFallback: g.providers.gemini.modelFallback },
      openai: { apiKey: '', modelPrimary: g.providers.openai.modelPrimary, modelFallback: g.providers.openai.modelFallback },
      anthropic: { apiKey: '', modelPrimary: g.providers.anthropic.modelPrimary, modelFallback: g.providers.anthropic.modelFallback },
    },
  };
}

export function getTenantAiConfig(tenantId: string): TenantAiConfig {
  const defaults = defaultTenantAiConfig();
  let raw: string | null | undefined;
  try {
    raw = (getDb().prepare('SELECT ai_config_enc FROM tenants WHERE id = ?').get(tenantId) as { ai_config_enc?: string | null } | undefined)
      ?.ai_config_enc;
  } catch {
    return defaults;
  }
  if (!raw) return defaults;
  try {
    const saved = decryptJson<Partial<TenantAiConfig>>(raw);
    // Solo las 3 IAs oficiales son válidas como proveedor preferido de la empresa.
    const provider: AiProvider = TENANT_AI_PROVIDERS.includes(saved.provider as TenantAiProvider)
      ? (saved.provider as TenantAiProvider)
      : defaults.provider;
    const out: TenantAiConfig = {
      mode: saved.mode === 'own' ? 'own' : 'platform',
      provider,
      priorityOrder: normalizePriorityOrder(saved.priorityOrder, provider),
      providers: { ...defaults.providers },
    };
    for (const p of PROVIDERS) {
      const s = saved.providers?.[p];
      out.providers[p] = {
        // OpenRouter ya no es un motor de la empresa: se ignora cualquier clave guardada a nivel tenant.
        apiKey: p === 'openrouter' ? '' : (s?.apiKey ?? ''),
        modelPrimary:
          p === 'openrouter'
            ? sanitizeOpenRouterModel(s?.modelPrimary, defaults.providers.openrouter.modelPrimary)
            : s?.modelPrimary || defaults.providers[p].modelPrimary,
        modelFallback:
          p === 'openrouter'
            ? sanitizeOpenRouterModel(s?.modelFallback, defaults.providers.openrouter.modelFallback)
            : s?.modelFallback ?? defaults.providers[p].modelFallback,
      };
    }
    return out;
  } catch {
    return defaults;
  }
}

export interface ResolvedAi {
  source: 'empresa' | 'plataforma' | 'ninguna';
  provider: AiProvider;
  config: AiProviderConfig;
}

export interface ResolvedAiChain {
  source: 'empresa' | 'test_openrouter' | 'ninguna';
  configuredOwnCount: number;
  chain: Array<{ provider: AiProvider; config: AiProviderConfig }>;
}

/** Resuelve la cadena ordenada de IAs disponibles para la empresa (hasta 3 propias o OpenRouter de testeo). */
export function resolveTenantAiChain(tenantId: string): ResolvedAiChain {
  const tenantCfg = getTenantAiConfig(tenantId);
  
  // Leer flags de control de Super Admin
  const tenantFlags = getDb().prepare('SELECT ai_test_enabled, ai_test_expires_at, simulator_enabled FROM tenants WHERE id = ?').get(tenantId) as
    | { ai_test_enabled?: number | null; ai_test_expires_at?: string | null; simulator_enabled?: number | null }
    | undefined;

  const aiTestEnabled = tenantFlags?.ai_test_enabled ?? 1;
  const aiTestExpiresAt = tenantFlags?.ai_test_expires_at ? new Date(tenantFlags.ai_test_expires_at).getTime() : null;
  const isAiTestExpired = aiTestExpiresAt && Date.now() > aiTestExpiresAt;
  const canUsePlatformAi = aiTestEnabled === 1 && !isAiTestExpired;

  const configuredOwn = tenantCfg.priorityOrder
    .map((p) => ({ provider: p, config: tenantCfg.providers[p] }))
    .filter((item) => Boolean(item.config.apiKey.trim()));

  if (configuredOwn.length > 0) {
    const healthy = configuredOwn.filter((item) => !getActiveProviderHealth(tenantId, item.provider as TenantAiProvider));
    const inCooldown = configuredOwn.filter((item) => Boolean(getActiveProviderHealth(tenantId, item.provider as TenantAiProvider)));
    return {
      source: 'empresa',
      configuredOwnCount: configuredOwn.length,
      chain: [...healthy, ...inCooldown],
    };
  }

  // Solo usar IA de plataforma (OpenRouter test) si el Super Admin lo habilitó y no expiró
  const global = getAiSettings();
  const plat = global.providers[global.activeProvider];
  if (canUsePlatformAi && plat.apiKey.trim()) {
    return {
      source: 'test_openrouter',
      configuredOwnCount: 0,
      chain: [{ provider: global.activeProvider, config: plat }],
    };
  }

  return {
    source: 'ninguna',
    configuredOwnCount: 0,
    chain: [],
  };
}

/** Decide qué IA usa una empresa: la suya (modo "own") o la de la plataforma. */
export function resolveAiForTenant(tenantId: string): ResolvedAi {
  const chainRes = resolveTenantAiChain(tenantId);
  if (chainRes.source === 'empresa' && chainRes.chain[0]) {
    return {
      source: 'empresa',
      provider: chainRes.chain[0].provider,
      config: chainRes.chain[0].config,
    };
  }
  if (chainRes.source === 'test_openrouter' && chainRes.chain[0]) {
    return {
      source: 'plataforma',
      provider: chainRes.chain[0].provider,
      config: chainRes.chain[0].config,
    };
  }
  const tenantCfg = getTenantAiConfig(tenantId);
  const fallbackProv = tenantCfg.priorityOrder[0] ?? 'openai';
  return {
    source: 'ninguna',
    provider: fallbackProv,
    config: tenantCfg.providers[fallbackProv],
  };
}

function toPublicProviders(
  providers: Record<AiProvider, AiProviderConfig>,
  tenantId?: string,
): Record<AiProvider, PublicAiProviderConfig> {
  const out = {} as Record<AiProvider, PublicAiProviderConfig>;
  for (const p of PROVIDERS) {
    const hasKey = Boolean(providers[p].apiKey.trim());
    const health =
      tenantId && hasKey && TENANT_AI_PROVIDERS.includes(p as TenantAiProvider)
        ? getActiveProviderHealth(tenantId, p as TenantAiProvider)
        : null;
    out[p] = {
      hasApiKey: hasKey,
      maskedKey: maskApiKey(providers[p].apiKey),
      modelPrimary: providers[p].modelPrimary,
      modelFallback: providers[p].modelFallback,
      status: !hasKey ? 'unconfigured' : health ? 'exhausted' : 'ready',
      ...(health?.lastError ? { lastError: health.lastError } : {}),
    };
  }
  return out;
}

export function getPublicTenantAiConfig(tenantId: string): PublicTenantAiConfig {
  const cfg = getTenantAiConfig(tenantId);
  const resolved = resolveAiForTenant(tenantId);
  const pubProviders = toPublicProviders(cfg.providers, tenantId);
  const configuredProviders = cfg.priorityOrder.filter((p) => pubProviders[p].hasApiKey);
  const configuredCount = configuredProviders.length;
  const activeHealthyCount = configuredProviders.filter((p) => pubProviders[p].status === 'ready').length;
  const allExhausted = configuredCount > 0 && activeHealthyCount === 0;

  // Leer flags de control de Super Admin
  const tenantFlags = getDb().prepare('SELECT ai_test_enabled, ai_test_expires_at, simulator_enabled FROM tenants WHERE id = ?').get(tenantId) as
    | { ai_test_enabled?: number | null; ai_test_expires_at?: string | null; simulator_enabled?: number | null }
    | undefined;

  const aiTestEnabled = tenantFlags?.ai_test_enabled ?? 1;
  const simulatorEnabled = tenantFlags?.simulator_enabled ?? 1;

  return {
    mode: configuredCount > 0 ? 'own' : 'platform',
    provider: cfg.provider,
    priorityOrder: cfg.priorityOrder,
    configuredCount,
    allExhausted,
    providers: pubProviders,
    effective: {
      source: resolved.source,
      provider: resolved.provider,
      providerLabel: AI_PROVIDER_LABELS[resolved.provider],
      configured: resolved.source !== 'ninguna',
      modelPrimary: resolved.config.modelPrimary,
      configuredCount,
      activeHealthyCount,
      allExhausted,
    },
    simulator_enabled: simulatorEnabled === 1,
    ai_test_enabled: aiTestEnabled === 1,
    ai_test_expires_at: tenantFlags?.ai_test_expires_at ?? null,
  };
}

export function saveTenantAiConfig(tenantId: string, patch: SaveTenantAiPatch): PublicTenantAiConfig {
  const current = getTenantAiConfig(tenantId);
  const nextProvider =
    patch.provider && TENANT_AI_PROVIDERS.includes(patch.provider as TenantAiProvider)
      ? (patch.provider as TenantAiProvider)
      : (current.provider as TenantAiProvider);
  const nextOrder = patch.priorityOrder
    ? normalizePriorityOrder(patch.priorityOrder)
    : patch.provider && TENANT_AI_PROVIDERS.includes(patch.provider as TenantAiProvider)
      ? normalizePriorityOrder([patch.provider as TenantAiProvider, ...current.priorityOrder])
      : current.priorityOrder;

  const next: TenantAiConfig = {
    mode: current.mode,
    provider: nextProvider,
    priorityOrder: nextOrder,
    providers: {
      openrouter: { ...current.providers.openrouter, apiKey: '' },
      gemini: { ...current.providers.gemini },
      openai: { ...current.providers.openai },
      anthropic: { ...current.providers.anthropic },
    },
  };
  if (patch.providers) {
    // Solo se aceptan cambios sobre las 3 IAs oficiales de la empresa (no OpenRouter).
    for (const p of TENANT_AI_PROVIDERS) {
      const incoming = patch.providers[p];
      if (!incoming) continue;
      if (incoming.clearApiKey) next.providers[p].apiKey = '';
      else if (typeof incoming.apiKey === 'string') {
        const trimmed = incoming.apiKey.trim();
        if (trimmed && trimmed !== '***') next.providers[p].apiKey = trimmed;
      }
      if (typeof incoming.modelPrimary === 'string' && incoming.modelPrimary.trim()) {
        next.providers[p].modelPrimary = incoming.modelPrimary.trim();
      }
      if (typeof incoming.modelFallback === 'string') next.providers[p].modelFallback = incoming.modelFallback.trim();
    }
  }

  const firstConfigured = next.priorityOrder.find((p) => Boolean(next.providers[p].apiKey.trim()));
  next.mode = firstConfigured ? 'own' : 'platform';
  if (firstConfigured && !next.providers[next.provider]?.apiKey.trim()) {
    next.provider = firstConfigured;
  }

  getDb()
    .prepare('UPDATE tenants SET ai_config_enc = ?, updated_at = ? WHERE id = ?')
    .run(encryptJson(next), new Date().toISOString(), tenantId);
  resetTenantProviderHealth(tenantId);
  logger.info({ tenantId, mode: next.mode, priorityOrder: next.priorityOrder }, 'Configuración de IA de la empresa actualizada');
  return getPublicTenantAiConfig(tenantId);
}

// ── Llamadas HTTP nativas por proveedor ────────────────────────────────────
interface OpenAiLikeResponse {
  choices?: { message?: { content?: string | null } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string };
}

async function callOpenAiCompatible(
  endpoint: string,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  temperature: number,
  extraHeaders: Record<string, string> = {},
  providerName = 'OpenAI',
): Promise<ChatResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...extraHeaders,
      },
      body: JSON.stringify({ model, messages, temperature }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new AiUnavailableError(`${providerName} HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
    const data = (await res.json()) as OpenAiLikeResponse;
    if (data.error) throw new AiUnavailableError(`${providerName} error: ${data.error.message}`);
    const rawContent = data.choices?.[0]?.message?.content ?? '';
    const content = stripAiThinking(rawContent);
    if (!content) throw new AiUnavailableError(`${providerName} devolvió una respuesta vacía`);
    return {
      content,
      model,
      promptTokens: data.usage?.prompt_tokens ?? 0,
      completionTokens: data.usage?.completion_tokens ?? 0,
    };
  } finally {
    clearTimeout(timer);
  }
}

interface GeminiResponse {
  candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number };
  error?: { message?: string };
}

async function callGemini(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  temperature: number,
): Promise<ChatResult> {
  const cleanModel = model.replace(/^models\//, '');
  const systemText = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n')
    .trim();
  const contents = messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }],
    }));

  const body: Record<string, unknown> = {
    contents: contents.length > 0 ? contents : [{ role: 'user', parts: [{ text: 'Hola' }] }],
    generationConfig: { temperature },
  };
  if (systemText) {
    body.systemInstruction = { parts: [{ text: systemText }] };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`,
      {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(body),
      },
    );
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new AiUnavailableError(`Gemini HTTP ${res.status}: ${txt.slice(0, 300)}`);
    }
    const data = (await res.json()) as GeminiResponse;
    if (data.error) throw new AiUnavailableError(`Gemini error: ${data.error.message}`);
    const rawContent = (data.candidates?.[0]?.content?.parts ?? [])
      .filter((p) => !p.thought)
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    const content = stripAiThinking(rawContent);
    if (!content) throw new AiUnavailableError('Gemini devolvió una respuesta vacía');
    return {
      content,
      model: cleanModel,
      promptTokens: data.usageMetadata?.promptTokenCount ?? 0,
      completionTokens: data.usageMetadata?.candidatesTokenCount ?? 0,
    };
  } finally {
    clearTimeout(timer);
  }
}

interface AnthropicResponse {
  content?: { type?: string; text?: string }[];
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string };
}

async function callAnthropic(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  temperature: number,
): Promise<ChatResult> {
  const systemText = messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n')
    .trim();

  // Claude exige alternancia estricta user/assistant
  const consolidated: { role: 'user' | 'assistant'; content: string }[] = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const last = consolidated[consolidated.length - 1];
    if (last && last.role === role) {
      last.content = `${last.content}\n${m.content}`;
    } else {
      consolidated.push({ role, content: m.content });
    }
  }
  if (consolidated.length === 0) consolidated.push({ role: 'user', content: 'Hola' });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        max_tokens: 1024,
        temperature,
        ...(systemText ? { system: systemText } : {}),
        messages: consolidated,
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new AiUnavailableError(`Anthropic HTTP ${res.status}: ${txt.slice(0, 300)}`);
    }
    const data = (await res.json()) as AnthropicResponse;
    if (data.error) throw new AiUnavailableError(`Anthropic error: ${data.error.message}`);
    const rawContent = (data.content ?? [])
      .filter((c) => c.type === 'text')
      .map((c) => c.text ?? '')
      .join('')
      .trim();
    const content = stripAiThinking(rawContent);
    if (!content) throw new AiUnavailableError('Anthropic devolvió una respuesta vacía');
    return {
      content,
      model,
      promptTokens: data.usage?.input_tokens ?? 0,
      completionTokens: data.usage?.output_tokens ?? 0,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function invokeProvider(
  provider: AiProvider,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  temperature: number,
): Promise<ChatResult> {
  if (!apiKey.trim()) {
    throw new AiUnavailableError(`${AI_PROVIDER_LABELS[provider]}: API Key no configurada`);
  }
  switch (provider) {
    case 'openrouter':
      return callOpenAiCompatible(
        'https://openrouter.ai/api/v1/chat/completions',
        apiKey,
        model,
        messages,
        temperature,
        {
          'HTTP-Referer': 'https://sales-bot.local',
          'X-Title': 'Plataforma Ventas WhatsApp',
        },
        'OpenRouter',
      );
    case 'openai':
      return callOpenAiCompatible(
        'https://api.openai.com/v1/chat/completions',
        apiKey,
        model,
        messages,
        temperature,
        {},
        'OpenAI',
      );
    case 'gemini':
      return callGemini(apiKey, model, messages, temperature);
    case 'anthropic':
      return callAnthropic(apiKey, model, messages, temperature);
  }
}

/** Elimina bloques de razonamiento interno (<think>, <thinking>, <thought>) que algunos modelos emiten. */
export function stripAiThinking(text: string): string {
  if (!text) return '';
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/<thought>[\s\S]*?<\/thought>/gi, '')
    .replace(/<(?:think|thinking|thought)>[\s\S]*$/gi, '')
    .trim();
}

export function detectPaymentMethodFromText(text: string): string {
  const t = text.toLowerCase();
  if (/\b(yape|plin|plim)\b/i.test(t)) return 'Yape / Plin';
  if (/\b(interbanc\w*|cci)\b/i.test(t)) return 'Transferencia Interbancaria (CCI)';
  if (/\b(transfer\w*|banc\w*|bcp|bbva|interbank|scotiabank|banbif|dep[oó]sito)\b/i.test(t)) return 'Transferencia Bancaria';
  return 'Voucher / Comprobante';
}

/**
 * Analiza un comprobante de pago (texto + imagen base64 opcional vía Gemini multimodal)
 * para identificar modalidad (Yape/Plin, Bancaria, Interbancaria) y N° de operación.
 */
export async function analyzeVoucherWithAi(
  tenantId: string,
  opts: { text?: string; mediaBase64?: string; mediaMimeType?: string },
): Promise<{ isVoucher: boolean; paymentMethod: string; paymentRef: string | null }> {
  const text = opts.text ?? '';
  const heuristicMethod = detectPaymentMethodFromText(text);
  const opMatch =
    text.match(/\b(?:op(?:eraci[oó]n)?|cod(?:igo)?|ref(?:erencia)?|nro\.?|constancia)\s*[:#-]?\s*([A-Z0-9-]{4,20})\b/i) ??
    text.match(/\b(\d{6,14})\b/);
  const heuristicRef = opMatch?.[1] ?? null;

  if (!opts.mediaBase64) {
    return { isVoucher: true, paymentMethod: heuristicMethod, paymentRef: heuristicRef };
  }

  const cleanBase64 = opts.mediaBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanBase64 || cleanBase64.length < 160) {
    return { isVoucher: true, paymentMethod: heuristicMethod, paymentRef: heuristicRef };
  }

  const chain = resolveTenantAiChain(tenantId);
  const geminiEntry = chain.chain.find((c) => c.provider === 'gemini' && c.config.apiKey.trim());
  if (!geminiEntry) {
    return { isVoucher: true, paymentMethod: heuristicMethod, paymentRef: heuristicRef };
  }

  const model = (geminiEntry.config.modelPrimary || 'gemini-2.5-flash').replace(/^models\//, '');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: 'POST',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': geminiEntry.config.apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text:
                    'Analiza esta imagen. Indica en JSON estricto si es un voucher/comprobante de pago (Yape, Plin, Transferencia Bancaria o Transferencia Interbancaria) y extrae el método y número de operación si aparece: ' +
                    '{"es_voucher": true, "metodo": "Yape / Plin | Transferencia Bancaria | Transferencia Interbancaria (CCI) | Otro", "operacion": "123456 o null"}',
                },
                {
                  inlineData: {
                    mimeType: opts.mediaMimeType || 'image/jpeg',
                    data: cleanBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: { temperature: 0.1 },
        }),
      },
    );
    if (res.ok) {
      const data = (await res.json()) as GeminiResponse;
      const raw = (data.candidates?.[0]?.content?.parts ?? [])
        .filter((p) => !p.thought)
        .map((p) => p.text ?? '')
        .join('');
      const parsed = extractJson<{ es_voucher?: boolean; metodo?: string; operacion?: string | null }>(raw);
      if (parsed) {
        return {
          isVoucher: parsed.es_voucher !== false,
          paymentMethod:
            parsed.metodo && parsed.metodo !== 'Otro'
              ? parsed.metodo
              : heuristicMethod !== 'Voucher / Comprobante'
                ? heuristicMethod
                : 'Voucher / Comprobante',
          paymentRef: parsed.operacion?.trim() || heuristicRef,
        };
      }
    }
  } catch {
    /* fallback heurístico silencioso */
  } finally {
    clearTimeout(timer);
  }
  return { isVoucher: true, paymentMethod: heuristicMethod, paymentRef: heuristicRef };
}

function logUsage(tenantId: string, provider: AiProvider, result: ChatResult): void {
  const day = new Date().toISOString().slice(0, 10);
  getDb()
    .prepare(
      `INSERT INTO ai_usage (id, tenant_id, day, model, requests, prompt_tokens, completion_tokens)
       VALUES (?,?,?,?,1,?,?)
       ON CONFLICT(tenant_id, day, model) DO UPDATE SET
         requests = requests + 1,
         prompt_tokens = prompt_tokens + excluded.prompt_tokens,
         completion_tokens = completion_tokens + excluded.completion_tokens`,
    )
    .run(randomId('ai'), tenantId, day, `${provider}/${result.model}`, result.promptTokens, result.completionTokens);
}

/**
 * Llama a la IA que corresponde a la empresa:
 * - Si configuró 1, 2 o las 3 IAs oficiales (Claude, Gemini, OpenAI), intenta en orden de prioridad
 *   y cambia automáticamente a la siguiente si una falla o agota tokens/cuota.
 * - Si no configuró ninguna propia, usa OpenRouter de testeo del Super Admin si existe.
 * - `opts.provider` fuerza un proveedor de la configuración GLOBAL (pruebas del Super Admin).
 * Lanza AiAllExhaustedError si todas las IAs propias configuradas fallan/agotan tokens, o AiUnavailableError si no hay API key.
 */
export async function chat(
  tenantId: string,
  messages: ChatMessage[],
  opts: { temperature?: number; provider?: AiProvider } = {},
): Promise<ChatResult> {
  const temperature = opts.temperature ?? 0.4;

  if (opts.provider) {
    const provCfg = getAiSettings().providers[opts.provider];
    if (!provCfg.apiKey.trim()) {
      throw new AiUnavailableError(`${AI_PROVIDER_LABELS[opts.provider]}: API Key no configurada`);
    }
    const models = [...new Set([provCfg.modelPrimary, provCfg.modelFallback].map((m) => m.trim()).filter(Boolean))];
    const errors: string[] = [];
    for (const model of models) {
      try {
        const result = await invokeProvider(opts.provider, provCfg.apiKey, model, messages, temperature);
        logUsage(tenantId, opts.provider, result);
        return { ...result, provider: opts.provider };
      } catch (err) {
        errors.push(`${model}: ${(err as Error).message}`);
        logger.warn({ err, provider: opts.provider, model, tenantId }, 'Modelo falló en prueba directa');
      }
    }
    throw new AiUnavailableError(`Todos los modelos de ${AI_PROVIDER_LABELS[opts.provider]} fallaron. ${errors.join(' | ')}`);
  }

  const resolvedChain = resolveTenantAiChain(tenantId);
  if (resolvedChain.chain.length === 0) {
    throw new AiUnavailableError('No hay API Key de IA configurada para esta empresa');
  }

  const allErrors: string[] = [];
  const failedProviders: TenantAiProvider[] = [];
  let anyQuota = false;

  for (let idx = 0; idx < resolvedChain.chain.length; idx++) {
    const entry = resolvedChain.chain[idx];
    const models = [...new Set([entry.config.modelPrimary, entry.config.modelFallback].map((m) => m.trim()).filter(Boolean))];
    const provErrors: string[] = [];

    for (const model of models) {
      try {
        const result = await invokeProvider(entry.provider, entry.config.apiKey, model, messages, temperature);
        if (resolvedChain.source === 'empresa') {
          providerHealth.delete(healthKey(tenantId, entry.provider));
          if (idx > 0 && failedProviders.length > 0) {
            logger.info(
              { tenantId, failedProviders, activeProvider: entry.provider, model: result.model },
              'Failover automático de IA ejecutado con éxito',
            );
          }
        }
        logUsage(tenantId, entry.provider, result);
        return { ...result, provider: entry.provider };
      } catch (err) {
        const msg = (err as Error).message;
        provErrors.push(`${model}: ${msg}`);
        logger.warn({ err, provider: entry.provider, model, tenantId }, 'Modelo falló, probando respaldo');
      }
    }

    const joined = provErrors.join(' | ');
    allErrors.push(`${AI_PROVIDER_LABELS[entry.provider]}: ${joined}`);
    if (resolvedChain.source === 'empresa' && TENANT_AI_PROVIDERS.includes(entry.provider as TenantAiProvider)) {
      const quotaErr = isQuotaOrTokenError(joined);
      if (quotaErr) anyQuota = true;
      failedProviders.push(entry.provider as TenantAiProvider);
      providerHealth.set(healthKey(tenantId, entry.provider), {
        failedAt: Date.now(),
        quotaExhausted: quotaErr,
        lastError: joined.slice(0, 220),
      });
    }
  }

  if (resolvedChain.source === 'empresa') {
    throw new AiAllExhaustedError(
      `Todos los motores de IA configurados (${failedProviders.map((p) => AI_PROVIDER_LABELS[p]).join(', ')}) fallaron o agotaron sus tokens. ${allErrors.join(' || ')}`,
      anyQuota,
      failedProviders,
    );
  }
  throw new AiUnavailableError(`La IA de prueba falló. ${allErrors.join(' || ')}`);
}

/** Extrae el primer objeto JSON de una respuesta del modelo (tolera ```json y texto extra). */
export function extractJson<T>(content: string): T | null {
  const cleaned = content
    .replace(/```json/gi, '```')
    .split('```')
    .map((part) => part.trim())
    .filter(Boolean);
  const candidates = [content, ...cleaned];
  for (const candidate of candidates) {
    const start = candidate.indexOf('{');
    if (start === -1) continue;
    let depth = 0;
    let inString = false;
    let escape = false;
    for (let i = start; i < candidate.length; i++) {
      const ch = candidate[i];
      if (escape) {
        escape = false;
        continue;
      }
      if (ch === '\\') {
        escape = true;
        continue;
      }
      if (ch === '"') inString = !inString;
      if (inString) continue;
      if (ch === '{') depth++;
      if (ch === '}') {
        depth--;
        if (depth === 0) {
          try {
            return JSON.parse(candidate.slice(start, i + 1)) as T;
          } catch {
            break;
          }
        }
      }
    }
  }
  return null;
}
