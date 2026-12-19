import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import { api, setToken } from '../../api/client';

export function PanelLogin() {
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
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
    <div className="fixed inset-0 flex h-[100dvh] w-full flex-col items-center justify-center overflow-y-auto overflow-x-hidden bg-gradient-to-br from-slate-100 via-blue-50/40 to-slate-100 px-4 py-6 overscroll-none">
      <div className="w-full max-w-sm sm:max-w-md rounded-2xl border border-slate-200/90 bg-white p-6 sm:p-8 shadow-lg shadow-slate-200/60">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 h-16 w-16 sm:h-20 sm:w-20 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <img
              src="/logo-scroll.jpeg"
              alt="ARM Scroll"
              className="h-full w-full object-cover"
            />
          </div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">ARM Scroll</h1>
          <p className="mt-1 text-xs text-slate-500">
            Panel de Empresa · Ventas y Reservas por WhatsApp
          </p>
        </div>

        <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4">
          <div>
            <label htmlFor="panel-id" className="mb-1.5 block text-xs font-medium text-slate-700">
              Correo o identificador de empresa
            </label>
            <input
              id="panel-id"
              type="text"
              required
              autoComplete="off"
              autoCapitalize="none"
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Ingresa tu correo o identificador"
              className="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
          </div>

          <div>
            <label htmlFor="panel-pass" className="mb-1.5 block text-xs font-medium text-slate-700">
              Contraseña
            </label>
            <div className="relative">
              <input
                id="panel-pass"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={4}
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Contraseña asignada"
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-11 pl-3.5 text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                className="absolute top-1/2 right-1.5 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              >
                <Icon icon={showPassword ? 'lucide:eye-off' : 'lucide:eye'} className="h-4 w-4" />
              </button>
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs text-rose-700">
              <Icon icon="lucide:alert-circle" className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-500 active:scale-[0.99] disabled:opacity-60"
          >
            <Icon icon="lucide:log-in" className="h-4 w-4" />
            {loading ? 'Ingresando...' : 'Ingresar al Panel'}
          </button>
        </form>
      </div>
    </div>
  );
}
