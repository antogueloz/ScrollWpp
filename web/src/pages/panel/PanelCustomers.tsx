import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import { api, modeToArmFlags, type CustomerRecord, type TenantSummary } from '../../api/client';
import { ClinicalHistoryModal } from '../../components/ClinicalHistoryModal';
import { ModalDialog } from '../../components/ModalDialog';

export function PanelCustomers() {
  const { tenant } = useOutletContext<{ tenant: TenantSummary }>();
  const armFlags = modeToArmFlags(tenant.business_profile?.modo_negocio);
  const [items, setItems] = useState<CustomerRecord[]>([]);
  const [q, setQ] = useState('');
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [dniRuc, setDniRuc] = useState('');
  const [ruc, setRuc] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [medCustomerId, setMedCustomerId] = useState<string | null>(null);
  const [medOpen, setMedOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listCustomers(q.trim() || undefined);
      setItems(res.items);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setEditId(null);
    setName('');
    setPhone('');
    setDniRuc('');
    setRuc('');
    setAddress('');
    setEmail('');
    setNotes('');
    setModalOpen(true);
  }

  function openEdit(c: CustomerRecord) {
    setEditId(c.id);
    setName(c.name ?? '');
    setPhone(c.phone ?? c.wa_id);
    setDniRuc(c.dni_ruc ?? '');
    setRuc(c.ruc ?? '');
    setAddress(c.address ?? '');
    setEmail(c.email ?? '');
    setNotes(c.notes ?? '');
    setModalOpen(true);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim() || null,
        dni_ruc: dniRuc.trim() || null,
        ruc: ruc.trim() || null,
        address: address.trim() || null,
        email: email.trim() || null,
        notes: notes.trim() || null,
      };
      if (editId) {
        await api.updateCustomer(editId, payload);
        setNotice('Ficha de cliente actualizada.');
      } else {
        await api.saveCustomer(payload);
        setNotice('Cliente registrado en la cartera de la empresa.');
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(c: CustomerRecord) {
    try {
      await api.deleteCustomer(c.id);
      setNotice('Cliente eliminado de la cartera.');
      await load();
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="section-responsive">
      <div className="page-header">
        <div>
          <h1 className="text-responsive-xl font-semibold text-slate-900">Banco / Cartera de Clientes</h1>
          <p className="text-sm text-slate-500">
            Registro automático de pacientes y compradores de {tenant.name} con su historial de reservas y proformas
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="btn btn-primary btn-sm touch-target"
        >
          <Icon icon="lucide:user-plus" className="h-4 w-4" />
          Registrar cliente
        </button>
      </div>

      {notice && <div className="alert alert-success">{notice}</div>}
      {error && <div className="alert alert-warning">{error}</div>}

      <section className="card">
        <div className="action-bar border-b border-slate-200 pb-4">
          <div className="search-input">
            <Icon icon="lucide:search" className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar por nombre, teléfono o DNI/RUC..."
              className="search-input-field"
            />
          </div>
          <span className="text-xs text-slate-500 self-center sm:self-auto">{items.length} cliente(s) en cartera</span>
        </div>

        <div className="table-responsive">
          {/* Mobile Cards View */}
          <div className="table-cards md:hidden space-y-3">
            {loading ? (
              <div className="card animate-pulse">
                <div className="flex items-center gap-3">
                  <div className="skeleton h-10 w-10 rounded-lg" />
                  <div className="flex-1 space-y-2">
                    <div className="skeleton h-4 w-1/3 rounded" />
                    <div className="skeleton h-3 w-1/2 rounded" />
                  </div>
                </div>
              </div>
            ) : items.length === 0 ? (
              <div className="empty-state">
                <Icon icon="lucide:users" className="h-14 w-14" />
                <div className="empty-state-title">Aún no hay clientes registrados</div>
                <div className="empty-state-description">Los clientes se registran automáticamente desde WhatsApp o manualmente</div>
              </div>
            ) : (
              items.map((c) => (
                <article key={c.id} className="table-card">
                  <header className="table-card-header">
                    <div className="min-w-0">
                      <div className="table-card-title truncate">{c.name || 'Sin nombre'}</div>
                      <div className="table-card-subtitle truncate">
                        {c.phone || c.wa_id} {c.dni_ruc ? `· Doc: ${c.dni_ruc}` : ''}
                      </div>
                    </div>
                  </header>
                  <div className="table-card-body">
                    {armFlags.reservas && (
                      <div className="table-card-row">
                        <span className="table-card-label">Reservas</span>
                        <span className="table-card-value">{c.reservations_count}</span>
                      </div>
                    )}
                    {armFlags.ventas && (
                      <>
                        <div className="table-card-row">
                          <span className="table-card-label">Proformas</span>
                          <span className="table-card-value">{c.proformas_count}</span>
                        </div>
                        <div className="table-card-row">
                          <span className="table-card-label">Total cotizado</span>
                          <span className="table-card-value font-mono">{tenant.currency_symbol} {Number(c.total_comprado || 0).toFixed(2)}</span>
                        </div>
                      </>
                    )}
                    {c.alergias && (
                      <div className="table-card-row">
                        <span className="table-card-label">Alergias</span>
                        <span className="table-card-value">
                          <span className="badge bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400">
                            <Icon icon="lucide:alert-triangle" className="h-3 w-3" />
                            {c.alergias}
                          </span>
                        </span>
                      </div>
                    )}
                    {c.address && (
                      <div className="table-card-row">
                        <span className="table-card-label">Dirección</span>
                        <span className="table-card-value truncate max-w-[60%]">{c.address}</span>
                      </div>
                    )}
                  </div>
                  <footer className="table-card-actions">
                    {armFlags.reservas && (
                      <button
                        type="button"
                        onClick={() => {
                          setMedCustomerId(c.id);
                          setMedOpen(true);
                        }}
                        className="btn btn-secondary btn-sm touch-target flex-1 border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100"
                      >
                        <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                        Historial
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      className="btn btn-secondary btn-sm touch-target flex-1"
                    >
                      <Icon icon="lucide:pencil" className="h-3.5 w-3.5" />
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(c)}
                      className="btn btn-danger btn-sm touch-target flex-1"
                    >
                      <Icon icon="lucide:trash-2" className="h-3.5 w-3.5" />
                      Quitar
                    </button>
                  </footer>
                </article>
              ))
            )}
          </div>

          {/* Desktop Table View */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs dark:border-slate-700 dark:bg-slate-800">
            <table className="w-full border-collapse text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:bg-slate-800/50 dark:text-slate-400">
                <tr>
                  <th className="border-b border-slate-200 px-4 py-3">Cliente / Paciente</th>
                  <th className="border-b border-slate-200 px-4 py-3">WhatsApp / Teléfono</th>
                  <th className="border-b border-slate-200 px-4 py-3">DNI / RUC</th>
                  {armFlags.reservas && <th className="border-b border-slate-200 px-4 py-3 text-right">Reservas</th>}
                  {armFlags.ventas && <th className="border-b border-slate-200 px-4 py-3 text-right">Proformas</th>}
                  {armFlags.ventas && <th className="border-b border-slate-200 px-4 py-3 text-right">Total cotizado</th>}
                  <th className="border-b border-slate-200 px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-700">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Cargando cartera...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                      Aún no hay clientes registrados.
                    </td>
                  </tr>
                ) : (
                  items.map((c) => (
                    <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50">
                      <td className="px-4 py-3">
                        <div className="font-medium text-slate-900 dark:text-white">{c.name || 'Sin nombre'}</div>
                        {c.address && <div className="text-[11px] text-slate-500 dark:text-slate-400">Dir: {c.address}</div>}
                        {c.alergias && (
                          <div className="mt-0.5 inline-flex items-center gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:bg-rose-900/30 dark:text-rose-400">
                            <Icon icon="lucide:alert-triangle" className="h-3 w-3" />
                            Alergias: {c.alergias}
                          </div>
                        )}
                        {c.notes && <div className="text-xs text-slate-500 dark:text-slate-400">{c.notes}</div>}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700 dark:text-slate-300">{c.phone || c.wa_id}</td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                        <div>{c.dni_ruc ? `DNI ${c.dni_ruc}` : '-'}</div>
                        {c.ruc && <div className="text-[11px] text-slate-400">RUC {c.ruc}</div>}
                      </td>
                      {armFlags.reservas && <td className="px-4 py-3 text-right text-xs tabular-nums">{c.reservations_count}</td>}
                      {armFlags.ventas && <td className="px-4 py-3 text-right text-xs tabular-nums">{c.proformas_count}</td>}
                      {armFlags.ventas && (
                        <td className="px-4 py-3 text-right text-xs font-medium text-slate-800 tabular-nums dark:text-slate-200">
                          {tenant.currency_symbol} {Number(c.total_comprado || 0).toFixed(2)}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1">
                          {armFlags.reservas && (
                            <button
                              type="button"
                              onClick={() => {
                                setMedCustomerId(c.id);
                                setMedOpen(true);
                              }}
                              title="Ficha e historial clínico"
                              className="icon-btn border-violet-200 bg-violet-50 text-violet-700 hover:bg-violet-100"
                            >
                              <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(c)}
                            title="Editar cliente"
                            className="icon-btn"
                          >
                            <Icon icon="lucide:pencil" className="h-4 w-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(c)}
                            title="Eliminar cliente"
                            className="icon-btn text-rose-600 hover:bg-rose-50"
                          >
                            <Icon icon="lucide:trash-2" className="h-4 w-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <ModalDialog open={modalOpen} onClose={() => setModalOpen(false)} title={editId ? 'Editar cliente' : 'Registrar cliente en cartera'} maxWidthClass="max-w-md">
        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Nombre completo *</label>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Teléfono / WhatsApp</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">DNI (8 dígitos)</label>
              <input
                type="text"
                value={dniRuc}
                onChange={(e) => setDniRuc(e.target.value.replace(/\D/g, '').slice(0, 8))}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">RUC (si requiere)</label>
              <input
                type="text"
                value={ruc}
                onChange={(e) => setRuc(e.target.value.replace(/\D/g, '').slice(0, 11))}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">Dirección</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Correo electrónico</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Notas / Antecedentes</label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
          </div>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-slate-200 px-4 py-1.5 text-xs font-medium text-slate-700">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="rounded-lg bg-blue-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-blue-500">
              {saving ? 'Guardando...' : 'Guardar'}
            </button>
          </div>
        </form>
      </ModalDialog>

      <ClinicalHistoryModal
        open={medOpen}
        tenantRubro={tenant.business_profile?.rubro}
        onClose={() => setMedOpen(false)}
        customerId={medCustomerId}
        onSaved={load}
      />
    </div>
  );
}
