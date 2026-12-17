import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import { api, modeToArmFlags, type PaymentAccount, type SavedBackupInfo, type TenantSummary } from '../../api/client';
import {
  BUSINESS_RUBRO_PRESETS,
  findBusinessRubroPreset,
  isKnownDropdownRubro,
} from '../../constants/businessRubros';
import { StatusBadge } from '../../components/StatusBadge';

export function PanelBusiness() {
  const { tenant, refreshTenant } = useOutletContext<{ tenant: TenantSummary; refreshTenant: () => Promise<void> }>();
  const bp = tenant.business_profile ?? {};
  const armFlags = modeToArmFlags(bp.modo_negocio);

  const [phone, setPhone] = useState(tenant.phone ?? '');
  const [email, setEmail] = useState(tenant.email ?? '');
  const [currency, setCurrency] = useState(tenant.currency_symbol || 'S/');
  const [groupId, setGroupId] = useState(tenant.admin_whatsapp_group_id ?? '');
  const [notificarTelefonos, setNotificarTelefonos] = useState((bp.notificar_telefonos ?? []).join(', '));
  const [igvEnabled, setIgvEnabled] = useState(tenant.igv_enabled);
  const [igvRate, setIgvRate] = useState(String(tenant.igv_rate ?? 0.18));

  const [rubro, setRubro] = useState(() => findBusinessRubroPreset(bp.rubro)?.rubro ?? bp.rubro ?? '');
  const [tono, setTono] = useState(bp.tono ?? '');
  const [horarios, setHorarios] = useState(bp.horarios ?? '');
  const [direccion, setDireccion] = useState(bp.direccion ?? '');
  const [politicasEnvio, setPoliticasEnvio] = useState(bp.politicas_envio ?? '');
  const [notas, setNotas] = useState(bp.notas_adicionales ?? '');
  const [vigenciaDias, setVigenciaDias] = useState(String(bp.vigencia_proforma_dias ?? 7));

  const [cuentas, setCuentas] = useState<PaymentAccount[]>(bp.cuentas_pago ?? []);
  const [enviarComprobante, setEnviarComprobante] = useState(Boolean(tenant.enabled_tools?.enviar_comprobante_pago));

  const [saving, setSaving] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [savedBackups, setSavedBackups] = useState<SavedBackupInfo[]>([]);
  const [backupCounts, setBackupCounts] = useState<Record<string, number> | null>(null);

  const loadSavedBackups = useCallback(async () => {
    try {
      const res = await api.listTenantSavedBackups();
      setSavedBackups(res.items ?? []);
      setBackupCounts(res.counts ?? null);
    } catch {
      setSavedBackups([]);
    }
  }, []);

  useEffect(() => {
    void loadSavedBackups();
  }, [loadSavedBackups]);

  async function handleSaveBackupOnServer() {
    setBackingUp(true);
    setError('');
    setNotice('');
    try {
      const res = await api.createTenantSavedBackup();
      setNotice(`Copia guardada en el servidor: ${res.backup.filename}.`);
      await loadSavedBackups();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBackingUp(false);
    }
  }

  async function handleDownloadSavedBackup(filename: string) {
    setError('');
    try {
      await api.downloadTenantSavedBackup(filename);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDeleteSavedBackup(filename: string) {
    if (!window.confirm('¿Eliminar esta copia de seguridad del servidor?')) return;
    setError('');
    try {
      await api.deleteTenantSavedBackup(filename);
      await loadSavedBackups();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function handleDownloadBackup() {
    setBackingUp(true);
    setError('');
    setNotice('');
    try {
      await api.downloadTenantBackup(tenant.slug || 'empresa');
      setNotice('Backup descargado correctamente.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBackingUp(false);
    }
  }

  async function handleRestoreBackup(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!window.confirm('¿Restaurar los datos de tu empresa desde este backup? Se reemplazarán los registros actuales de tu empresa.')) {
      return;
    }
    setBackingUp(true);
    setError('');
    setNotice('');
    try {
      const res = await api.restoreTenantBackup(file);
      await refreshTenant();
      setNotice(`Backup restaurado correctamente (clientes: ${res.restored?.customers ?? 0}, reservas: ${res.restored?.reservations ?? 0}, proformas: ${res.restored?.proformas ?? 0}).`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBackingUp(false);
    }
  }

  async function handleLogoChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setNotice('');
    try {
      await api.uploadLogo(file);
      await refreshTenant();
      setNotice('Logo actualizado correctamente.');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  function addCuenta(modalidad: 'yape_plin' | 'transferencia_bancaria' | 'interbancaria_cci' = 'yape_plin') {
    const defaults: Record<typeof modalidad, PaymentAccount> = {
      yape_plin: { modalidad: 'yape_plin', tipo: 'Yape / Plin', titular: tenant.name, numero: '' },
      transferencia_bancaria: {
        modalidad: 'transferencia_bancaria',
        tipo: 'Transferencia Bancaria',
        banco: 'BCP',
        titular: tenant.name,
        numero: '',
        cci: '',
      },
      interbancaria_cci: {
        modalidad: 'interbancaria_cci',
        tipo: 'Transferencia Interbancaria',
        banco: 'Interbank',
        titular: tenant.name,
        numero: '',
        cci: '',
      },
    };
    setCuentas([...cuentas, defaults[modalidad]]);
  }

  function updateCuenta(index: number, patch: Partial<PaymentAccount>) {
    setCuentas(cuentas.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  }

  function removeCuenta(index: number) {
    setCuentas(cuentas.filter((_, i) => i !== index));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setNotice('');
    setError('');
    try {
      await api.updatePanelMe({
        phone: phone.trim() || null,
        email: email.trim() || null,
        currency_symbol: currency.trim() || 'S/',
        admin_whatsapp_group_id: groupId.trim() || null,
        igv_enabled: igvEnabled,
        igv_rate: Number(igvRate) || 0.18,
        enabled_tools: { ...tenant.enabled_tools, enviar_comprobante_pago: enviarComprobante },
        business_profile: {
          ...bp,
          notificar_telefonos: notificarTelefonos
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean),
          rubro: rubro.trim() || undefined,
          tono: tono.trim() || undefined,
          horarios: horarios.trim() || undefined,
          direccion: direccion.trim() || undefined,
          politicas_envio: politicasEnvio.trim() || undefined,
          notas_adicionales: notas.trim() || undefined,
          vigencia_proforma_dias: Number(vigenciaDias) || 7,
          cuentas_pago: cuentas.filter((c) => c.tipo.trim() && c.numero.trim()),
        },
      });
      await refreshTenant();
      setNotice('Configuración guardada correctamente.');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="section-responsive">
      <div className="page-header-title">
        <h1 className="text-responsive-xl font-semibold text-slate-900">Perfil de negocio y formas de pago</h1>
        <p className="text-sm text-slate-500">Esta información alimenta el tono de la IA y las proformas PDF de {tenant.name}</p>
      </div>

      {notice && <div className="alert alert-success">{notice}</div>}
      {error && <div className="alert alert-warning">{error}</div>}

      <section className="card">
        <h2 className="text-sm font-semibold text-slate-900">Logo de la empresa (para Proformas PDF)</h2>
        <div className="mt-3 flex flex-wrap items-center gap-4">
          {tenant.logo_url ? (
            <img src={tenant.logo_url} alt="Logo empresa" className="h-16 max-w-44 rounded border border-slate-200 bg-white object-contain p-1.5" />
          ) : (
            <div className="flex h-16 w-36 items-center justify-center rounded border border-dashed border-slate-300 text-xs text-slate-400">
              Sin logo
            </div>
          )}
          <label className="btn btn-secondary btn-sm touch-target">
            <Icon icon="lucide:upload" className="h-4 w-4" />
            Subir PNG / JPG / SVG / WEBP
            <input type="file" accept=".png,.jpg,.jpeg,.svg,.webp" onChange={handleLogoChange} className="hidden" />
          </label>
        </div>
      </section>

      <form onSubmit={handleSubmit} className="section-responsive">
        <section className="card">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Categoría asignada a tu empresa</h2>
              <p className="mt-1 text-xs text-slate-600">
                {armFlags.ventas && armFlags.reservas
                  ? 'ARM Ventas + ARM Reservas — Catálogo, proformas PDF, agenda de citas, cartera de clientes y recordatorios.'
                  : armFlags.reservas
                    ? 'ARM Reservas — Agenda de citas, consulta de horarios disponibles, cartera de clientes y recordatorios.'
                    : 'ARM Ventas — Catálogo de productos, cálculo de cuentas y emisión de proformas PDF.'}
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              {armFlags.ventas && <StatusBadge value="VENTAS" />}
              {armFlags.reservas && <StatusBadge value="RESERVAS" />}
            </div>
          </div>
        </section>

        <section className="card">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Datos generales y notificaciones</h2>
          <div className="form-grid">
            <div className="form-field">
              <label className="form-label">Teléfono de contacto</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="form-input"
              />
            </div>
            <div className="form-field">
              <label className="form-label">Correo electrónico</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="form-input"
              />
            </div>
            <div className="form-field">
              <label className="form-label">ID Grupo WhatsApp del dueño (cierres)</label>
              <input
                type="text"
                value={groupId}
                onChange={(e) => setGroupId(e.target.value)}
                placeholder="1203630xxxx@g.us"
                className="form-input"
              />
            </div>
            <div className="form-field">
              <label className="form-label">
                {armFlags.reservas
                  ? 'Teléfonos WhatsApp de aviso (recepción / especialista / encargado)'
                  : 'Teléfonos WhatsApp de aviso (encargado / área de ventas)'}
              </label>
              <input
                type="text"
                value={notificarTelefonos}
                onChange={(e) => setNotificarTelefonos(e.target.value)}
                placeholder="51987654321, 51944555666"
                className="form-input"
              />
            </div>
            <div className="form-field sm:col-span-2">
              <label className="form-label">Moneda</label>
              <input
                type="text"
                value={currency}
                onChange={(e) => setCurrency(e.target.value)}
                className="form-input"
              />
            </div>
            {armFlags.ventas && (
              <div className="form-field">
                <label className="form-label">Validez proforma (días)</label>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={vigenciaDias}
                  onChange={(e) => setVigenciaDias(e.target.value)}
                  className="form-input"
                />
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-6 border-t border-slate-100 pt-4">
            {armFlags.ventas && (
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 touch-target">
                <input type="checkbox" checked={igvEnabled} onChange={(e) => setIgvEnabled(e.target.checked)} className="h-4 w-4" />
                Desglosar IGV en proformas
              </label>
            )}
            {armFlags.ventas && igvEnabled && (
              <div className="flex items-center gap-2">
                <label className="text-xs text-slate-600">Tasa IGV:</label>
                <input
                  type="number"
                  step="0.01"
                  value={igvRate}
                  onChange={(e) => setIgvRate(e.target.value)}
                  className="form-input w-20 text-xs"
                />
              </div>
            )}
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700 touch-target">
              <input type="checkbox" checked={enviarComprobante} onChange={(e) => setEnviarComprobante(e.target.checked)} className="h-4 w-4" />
              Herramienta: recibir comprobantes de pago por WhatsApp
            </label>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <h2 className="mb-4 text-sm font-semibold text-slate-900">Contexto para la IA</h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Rubro del negocio</label>
              {armFlags.reservas ? (
                <select
                  value={rubro}
                  onChange={(e) => setRubro(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
                >
                  <option value="">-- Selecciona una categoría (opcional) --</option>
                  {rubro && !isKnownDropdownRubro(rubro) && (
                    <option value={rubro}>{rubro} (actual)</option>
                  )}
                  {BUSINESS_RUBRO_PRESETS.map((p) => (
                    <option key={p.id} value={p.rubro}>
                      {p.label}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  value={rubro}
                  onChange={(e) => setRubro(e.target.value)}
                  placeholder="Ej. Ferretería, Importadora de repuestos, Tienda..."
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                />
              )}
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Tono de voz</label>
              <input
                type="text"
                value={tono}
                onChange={(e) => setTono(e.target.value)}
                placeholder="Cercano, técnico, directo..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Horarios de atención</label>
              <input
                type="text"
                value={horarios}
                onChange={(e) => setHorarios(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Dirección física</label>
              <input
                type="text"
                value={direccion}
                onChange={(e) => setDireccion(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            {armFlags.ventas && (
              <>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">Políticas de envío / delivery</label>
                  <textarea
                    rows={2}
                    value={politicasEnvio}
                    onChange={(e) => setPoliticasEnvio(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-medium text-slate-700">Notas al pie de la proforma PDF</label>
                  <input
                    type="text"
                    value={notas}
                    onChange={(e) => setNotas(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
                  />
                </div>
              </>
            )}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Cuentas de pago (Yape/Plin, Bancaria e Interbancaria)</h2>
              <p className="text-xs text-slate-500">Estas cuentas aparecen en las proformas PDF y cuando el cliente confirma su compra.</p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => addCuenta('yape_plin')}
                className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs font-medium text-violet-700 hover:bg-violet-100"
              >
                <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                Yape / Plin
              </button>
              <button
                type="button"
                onClick={() => addCuenta('transferencia_bancaria')}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-medium text-blue-700 hover:bg-blue-100"
              >
                <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                Transferencia Bancaria
              </button>
              <button
                type="button"
                onClick={() => addCuenta('interbancaria_cci')}
                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
              >
                <Icon icon="lucide:plus" className="h-3.5 w-3.5" />
                Interbancaria (CCI)
              </button>
            </div>
          </div>
          <div className="space-y-2.5">
            {cuentas.length === 0 ? (
              <p className="text-xs text-slate-500">No hay cuentas configuradas.</p>
            ) : (
              cuentas.map((c, idx) => {
                const mod =
                  c.modalidad ??
                  (/yape|plin/i.test(c.tipo)
                    ? 'yape_plin'
                    : /interbanc|cci/i.test(c.tipo)
                      ? 'interbancaria_cci'
                      : 'transferencia_bancaria');
                return (
                  <div key={idx} className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50/50 p-3 sm:grid-cols-2 lg:grid-cols-6">
                    <select
                      value={mod}
                      aria-label={`Modalidad cuenta ${idx + 1}`}
                      onChange={(e) => {
                        const nextMod = e.target.value as 'yape_plin' | 'transferencia_bancaria' | 'interbancaria_cci';
                        const defaultTipo =
                          nextMod === 'yape_plin'
                            ? 'Yape / Plin'
                            : nextMod === 'interbancaria_cci'
                              ? 'Transferencia Interbancaria'
                              : 'Transferencia Bancaria';
                        updateCuenta(idx, { modalidad: nextMod, tipo: defaultTipo });
                      }}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="yape_plin">Yape / Plin</option>
                      <option value="transferencia_bancaria">Transf. Bancaria</option>
                      <option value="interbancaria_cci">Interbancaria (CCI)</option>
                    </select>
                    <input
                      type="text"
                      value={c.tipo}
                      onChange={(e) => updateCuenta(idx, { tipo: e.target.value })}
                      placeholder={mod === 'yape_plin' ? 'Yape o Plin' : 'BCP / BBVA / Interbank...'}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    {mod !== 'yape_plin' ? (
                      <input
                        type="text"
                        value={c.banco ?? ''}
                        onChange={(e) => updateCuenta(idx, { banco: e.target.value })}
                        placeholder="Banco (ej. BCP)"
                        className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    ) : (
                      <div className="hidden sm:block" />
                    )}
                    <input
                      type="text"
                      value={c.titular}
                      onChange={(e) => updateCuenta(idx, { titular: e.target.value })}
                      placeholder="Titular"
                      className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    />
                    <div className="space-y-1">
                      <input
                        type="text"
                        value={c.numero}
                        onChange={(e) => updateCuenta(idx, { numero: e.target.value })}
                        placeholder={mod === 'yape_plin' ? 'Celular (9 digitos)' : 'N° Cuenta'}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      {mod !== 'yape_plin' && (
                        <input
                          type="text"
                          value={c.cci ?? ''}
                          onChange={(e) => updateCuenta(idx, { cci: e.target.value })}
                          placeholder="CCI (20 digitos)"
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => removeCuenta(idx)}
                      className="inline-flex items-center justify-center gap-1 rounded border border-rose-200 bg-white px-2.5 py-1.5 text-xs text-rose-600 hover:bg-rose-50"
                    >
                      <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                      Quitar
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-60"
          >
            <Icon icon="lucide:save" className="h-4 w-4" />
            {saving ? 'Guardando...' : 'Guardar perfil de negocio'}
          </button>
        </div>
      </form>

      <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="inline-flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Icon icon="lucide:hard-drive-download" className="h-4 w-4 text-blue-600" />
              Copia de Seguridad de tu Empresa (Backup)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Respaldo completo en ZIP con tus clientes, inventario, proformas, reservas con tickets y vouchers, historiales médicos, tratamientos y conversaciones. Solo puedes ver y gestionar los backups de tu propia empresa.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={backingUp}
              onClick={handleSaveBackupOnServer}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-60"
            >
              <Icon icon="lucide:database-backup" className="h-3.5 w-3.5" />
              {backingUp ? 'Procesando...' : 'Crear copia en el servidor'}
            </button>
            <button
              type="button"
              disabled={backingUp}
              onClick={handleDownloadBackup}
              className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-xs font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-60"
            >
              <Icon icon="lucide:download" className="h-3.5 w-3.5" />
              Descargar backup ahora (.zip)
            </button>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50">
              <Icon icon="lucide:upload" className="h-3.5 w-3.5" />
              Restaurar desde backup
              <input type="file" accept=".zip,.json,application/json,application/zip" className="hidden" onChange={handleRestoreBackup} />
            </label>
          </div>
        </div>

        {backupCounts && (
          <div className="flex flex-wrap gap-2 text-[11px]">
            {[
              ['Clientes', backupCounts.customers],
              ['Inventario', backupCounts.catalog_items],
              ['Ventas', backupCounts.proformas],
              ['Reservas', backupCounts.reservations],
              ['Tickets hotel', backupCounts.tickets_hotel],
              ['Historiales', backupCounts.medical_records],
              ['Tratamientos', backupCounts.medical_treatments],
              ['Conversaciones', backupCounts.conversations],
            ]
              .filter(([, v]) => Number(v) > 0)
              .map(([label, v]) => (
                <span key={String(label)} className="rounded-full bg-slate-100 px-2.5 py-1 font-medium text-slate-600">
                  {label}: {String(v)}
                </span>
              ))}
          </div>
        )}

        {savedBackups.length > 0 && (
          <div className="overflow-hidden rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">Copia guardada</th>
                  <th className="px-3 py-2">Fecha</th>
                  <th className="px-3 py-2">Tamaño</th>
                  <th className="px-3 py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {savedBackups.map((b) => (
                  <tr key={b.filename}>
                    <td className="px-3 py-2 font-medium text-slate-700">{b.filename}</td>
                    <td className="px-3 py-2 text-slate-500">{new Date(b.createdAt).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-500">{(b.sizeBytes / 1024).toFixed(0)} KB</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => handleDownloadSavedBackup(b.filename)}
                        className="mr-2 inline-flex items-center gap-1 text-blue-600 hover:text-blue-800"
                      >
                        <Icon icon="lucide:download" className="h-3.5 w-3.5" />
                        Descargar
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSavedBackup(b.filename)}
                        className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-800"
                      >
                        <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                        Eliminar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
