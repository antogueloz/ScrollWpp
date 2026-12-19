import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import { api, setToken } from '../../api/client';

export function SuperAdminLogin() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { token } = await api.superLogin(email, password);
      setToken('super', token);
      navigate('/super-admin', { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 flex h-[100dvh] w-full flex-col items-center justify-center overflow-y-auto overflow-x-hidden bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 px-4 py-6 overscroll-none">
      <div className="w-full max-w-sm sm:max-w-md rounded-2xl border border-slate-800 bg-slate-900/95 p-6 sm:p-8 text-slate-100 shadow-2xl">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 h-16 w-16 sm:h-20 sm:w-20 overflow-hidden rounded-2xl border border-slate-700 bg-slate-800 shadow-md">
            <img
              src="/logo-scroll.jpeg"
              alt="ARM Scroll"
              className="h-full w-full object-cover"
            />
          </div>
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-white">ARM Scroll</h1>
          <p className="mt-1 inline-flex items-center gap-1.5 text-xs text-slate-400">
            <Icon icon="lucide:shield-check" className="h-3.5 w-3.5 text-blue-400" />
            Super Admin · Acceso restringido
          </p>
        </div>

        <form onSubmit={handleSubmit} autoComplete="off" className="space-y-4">
          <div>
            <label htmlFor="sa-email" className="mb-1.5 block text-xs font-medium text-slate-300">
              Correo autorizado
            </label>
            <input
              id="sa-email"
              type="email"
              required
              autoComplete="off"
              autoCapitalize="none"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Ingresa tu correo"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-base sm:text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
            />
          </div>

          <div>
            <label htmlFor="sa-pass" className="mb-1.5 block text-xs font-medium text-slate-300">
              Contraseña
            </label>
            <div className="relative">
              <input
                id="sa-pass"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={4}
                autoComplete="off"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Ingresa tu contraseña"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 py-2.5 pr-11 pl-3.5 text-base sm:text-sm text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/25"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                className="absolute top-1/2 right-1.5 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              >
                <Icon icon={showPassword ? 'lucide:eye-off' : 'lucide:eye'} className="h-4 w-4" />
              </button>
            </div>
          </div>

          {error && (
            <div className="flex items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2.5 text-xs text-rose-200">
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
            {loading ? 'Verificando...' : 'Ingresar'}
          </button>
        </form>
      </div>
    </div>
  );
}
