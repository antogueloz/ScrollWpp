import { config } from '../config.js';
import { getEngine } from '../db/index.js';
import { dbFeatures } from '../db/schema.js';
import {
  chat,
  getActiveAiSummary,
  getAiSettings,
  resolveAiForTenant,
  AI_PROVIDER_LABELS,
  type AiProvider,
} from './ai.service.js';

/** Prueba la IA efectiva de una empresa (su propia API key o la de la plataforma). */
export async function testAiForTenant(tenantId: string): Promise<{
  ok: boolean;
  configured: boolean;
  source: 'empresa' | 'plataforma' | 'ninguna';
  provider: AiProvider;
  model?: string;
  latencyMs?: number;
  reply?: string;
  error?: string;
}> {
  const resolved = resolveAiForTenant(tenantId);
  if (resolved.source === 'ninguna') {
    return {
      ok: false,
      configured: false,
      source: resolved.source,
      provider: resolved.provider,
      error: `No hay API Key de ${AI_PROVIDER_LABELS[resolved.provider]} disponible para esta empresa. El bot usará el motor local por reglas.`,
    };
  }
  const started = Date.now();
  try {
    const res = await chat(
      tenantId,
      [
        { role: 'system', content: 'Responde únicamente: OK' },
        { role: 'user', content: 'ping' },
      ],
      { temperature: 0 },
    );
    const actualProvider = res.provider ?? resolved.provider;
    return {
      ok: true,
      configured: true,
      source: resolved.source,
      provider: actualProvider,
      model: res.model,
      latencyMs: Date.now() - started,
      reply: res.content.trim(),
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      source: resolved.source,
      provider: resolved.provider,
      latencyMs: Date.now() - started,
      error: (err as Error).message,
    };
  }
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

async function probeUrl(url: string, headers: Record<string, string> = {}): Promise<{ ok: boolean; detail: string }> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(2000) });
    return { ok: res.ok, detail: `HTTP ${res.status}` };
  } catch (err) {
    return { ok: false, detail: (err as Error).message };
  }
}

export async function getSystemStatus(): Promise<SystemStatusReport> {
  const openwaBase = config.openwa.baseUrl.replace(/\/$/, '');
  let openwaReachable = false;
  let openwaStatusText = 'Modo Mock local (sin OpenWA configurado)';

  if (openwaBase) {
    const headers: Record<string, string> = config.openwa.apiKey ? { 'X-API-Key': config.openwa.apiKey } : {};
    const probe = await probeUrl(`${openwaBase}/api/sessions`, headers);
    openwaReachable = probe.ok;
    openwaStatusText = probe.ok ? `Conectado (${probe.detail})` : `No accesible (${probe.detail})`;
  }

  const gotenbergBase = config.pdf.gotenbergUrl.replace(/\/$/, '');
  const gotenbergProbe = gotenbergBase ? await probeUrl(`${gotenbergBase}/health`) : { ok: false, detail: 'Sin URL' };

  return {
    timestamp: new Date().toISOString(),
    api: {
      ok: true,
      sqliteEngine: getEngine() || 'sqlite',
      fts5: dbFeatures().fts5,
      env: config.env,
      devMode: config.devMode,
      port: config.port,
    },
    openwa: {
      mode: openwaBase ? 'openwa' : 'mock',
      baseUrl: openwaBase || '(mock local)',
      reachable: openwaReachable,
      statusText: openwaStatusText,
      engine: config.openwa.engine,
      webhookUrl: config.openwa.webhookUrl || '(sin configurar)',
      webhookSecretValid: config.webhookSecret.length >= 16,
    },
    pdf: {
      provider: config.pdf.provider,
      gotenbergUrl: gotenbergBase || '(sin URL)',
      gotenbergReachable: gotenbergProbe.ok,
      localFallbackReady: true,
    },
    ai: (() => {
      const sum = getActiveAiSummary();
      return {
        provider: sum.provider,
        providerLabel: sum.providerLabel,
        configured: sum.configured,
        modelFree: sum.modelPrimary,
        modelPaid: sum.modelFallback,
        maxTurnsPerDay: sum.maxTurnsPerDay,
      };
    })(),
    kiri: {
      recommendedPorts: { app: 8080, openwa: 2785, gotenberg: 3000 },
      localDomainsHint: 'http://sales-bot.<proyecto>.kiri.local',
    },
  };
}

export async function testOpenRouterConnection(overrideProvider?: AiProvider): Promise<{
  ok: boolean;
  configured: boolean;
  provider?: AiProvider;
  model?: string;
  latencyMs?: number;
  reply?: string;
  error?: string;
}> {
  const settings = getAiSettings();
  const provider = overrideProvider ?? settings.activeProvider;
  const provCfg = settings.providers[provider];

  if (!provCfg.apiKey.trim()) {
    return {
      ok: false,
      configured: false,
      provider,
      error: `La API Key de ${AI_PROVIDER_LABELS[provider]} está vacía. El bot responderá usando el motor local por reglas y catálogo.`,
    };
  }
  const started = Date.now();
  try {
    const res = await chat(
      'system-test',
      [
        { role: 'system', content: 'Responde únicamente: OK' },
        { role: 'user', content: 'ping' },
      ],
      { temperature: 0, provider },
    );
    return {
      ok: true,
      configured: true,
      provider,
      model: res.model,
      latencyMs: Date.now() - started,
      reply: res.content.trim(),
    };
  } catch (err) {
    return {
      ok: false,
      configured: true,
      provider,
      latencyMs: Date.now() - started,
      error: (err as Error).message,
    };
  }
}
