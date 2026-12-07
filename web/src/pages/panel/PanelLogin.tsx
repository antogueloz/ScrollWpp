import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '@iconify/react';
import { api, setToken } from '../../api/client';

export function PanelLogin() {
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { token, tenant, firstSession } = await api.panelLogin(identifier, password);
      setToken('panel', token);
      if (firstSession) {
        sessionStorage.setItem('arm_first_welcome_tenant', tenant.id);
        sessionStorage.removeItem('arm_welcome_dismissed');
      } else {
        sessionStorage.removeItem('arm_first_welcome_tenant');
      }
      navigate('/panel', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white">
            <Icon icon="lucide:message-square-text" className="h-6 w-6" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Panel de Empresa</h1>
            <p className="text-xs text-slate-500">Automatización de ventas por WhatsApp</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label htmlFor="panel-id" className="mb-1 block text-xs font-medium text-slate-700">
              Correo o slug de empresa
            </label>
            <input
              id="panel-id"
              type="text"
              required
              autoComplete="username"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="empresa@scroll.com o scroll"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="panel-pass" className="mb-1 block text-xs font-medium text-slate-700">
              Contraseña
            </label>
            <input
              id="panel-pass"
              type="password"
              required
              minLength={4}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Contraseña asignada"
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none"
            />
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              <Icon icon="lucide:alert-circle" className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition hover:bg-blue-500 disabled:opacity-60"
          >
            <Icon icon="lucide:log-in" className="h-4 w-4" />
            {loading ? 'Ingresando...' : 'Ingresar al Panel'}
          </button>

          <button
            type="button"
            onClick={() => {
              setIdentifier('empresa@scroll.com');
              setPassword('scroll123');
            }}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-xs text-slate-600 transition hover:bg-slate-50"
          >
            Autocompletar empresa inicial (empresa@scroll.com)
          </button>
        </form>
      </div>
    </div>
  );
}
