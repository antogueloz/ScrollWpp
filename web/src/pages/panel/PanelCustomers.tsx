import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Icon } from '@iconify/react';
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
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">Banco / Cartera de Clientes</h1>
          <p className="text-sm text-slate-500">
            Registro automático de pacientes y compradores de {tenant.name} con su historial de reservas y proformas
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500"
        >
          <Icon icon="lucide:user-plus" className="h-4 w-4" />
          Registrar cliente
        </button>
      </div>

      {notice && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">{notice}</div>}
      {error && <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-800">{error}</div>}

      <section className="rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
          <div className="relative min-w-56 flex-1 sm:max-w-xs">
            <Icon icon="lucide:search" className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-400" />
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Buscar por nombre, teléfono o DNI/RUC..."
              className="w-full rounded-lg border border-slate-200 py-1.5 pr-3 pl-9 text-sm"
            />
          </div>
          <span className="text-xs text-slate-500">{items.length} cliente(s) en cartera</span>
        </div>

        <div className="divide-y divide-slate-100 md:hidden">
          {loading ? (
            <div className="p-6 text-center text-sm text-slate-500">Cargando cartera...</div>
          ) : items.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">Aún no hay clientes registrados.</div>
          ) : (
            items.map((c) => (
              <div key={c.id} className="space-y-2 p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900">{c.name || 'Sin nombre'}</div>
                    <div className="text-xs text-slate-500">
                      {c.phone || c.wa_id} {c.dni_ruc ? `· Doc: ${c.dni_ruc}` : ''}
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <button type="button" onClick={() => openEdit(c)} className="rounded border border-slate-200 px-2 py-1 text-xs">
                      Editar
                    </button>
                    <button type="button" onClick={() => handleDelete(c)} className="rounded border border-rose-200 px-2 py-1 text-xs text-rose-600">
                      Quitar
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-3 text-xs text-slate-600">
                  {armFlags.reservas && <span>Reservas: {c.reservations_count}</span>}
                  {armFlags.ventas && <span>Proformas: {c.proformas_count}</span>}
                  {armFlags.ventas && <span>Total: {tenant.currency_symbol} {Number(c.total_comprado || 0).toFixed(2)}</span>}
                </div>
              </div>
            ))
          )}
        </div>

        <div tabIndex={0} role="region" aria-label="Tabla de cartera de clientes" className="table-wrapper hidden md:block">
          <table className="w-full border-collapse text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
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
            <tbody className="divide-y divide-slate-100">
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
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-900">{c.name || 'Sin nombre'}</div>
                      {c.address && <div className="text-[11px] text-slate-500">Dir: {c.address}</div>}
                      {c.alergias && (
                        <div className="mt-0.5 inline-flex items-center gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-medium text-rose-700">
                          <Icon icon="lucide:alert-triangle" className="h-3 w-3" />
                          Alergias: {c.alergias}
                        </div>
                      )}
                      {c.notes && <div className="text-xs text-slate-500">{c.notes}</div>}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-700">{c.phone || c.wa_id}</td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      <div>{c.dni_ruc ? `DNI ${c.dni_ruc}` : '-'}</div>
                      {c.ruc && <div className="text-[11px] text-slate-400">RUC {c.ruc}</div>}
                    </td>
                    {armFlags.reservas && <td className="px-4 py-3 text-right text-xs tabular-nums">{c.reservations_count}</td>}
                    {armFlags.ventas && <td className="px-4 py-3 text-right text-xs tabular-nums">{c.proformas_count}</td>}
                    {armFlags.ventas && (
                      <td className="px-4 py-3 text-right text-xs font-medium text-slate-800 tabular-nums">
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
                            className="inline-flex items-center gap-1 rounded border border-violet-200 bg-violet-50 px-2 py-1 text-[11px] font-medium text-violet-700 hover:bg-violet-100"
                          >
                            <Icon icon="lucide:stethoscope" className="h-3.5 w-3.5" />
                            Historial
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openEdit(c)}
                          title="Editar cliente"
                          className="rounded p-1.5 text-slate-600 hover:bg-slate-100"
                        >
                          <Icon icon="lucide:pencil" className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(c)}
                          title="Eliminar cliente"
                          className="rounded p-1.5 text-rose-600 hover:bg-rose-50"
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
        onClose={() => setMedOpen(false)}
        customerId={medCustomerId}
        onSaved={load}
      />
    </div>
  );
}
