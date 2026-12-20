import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '../../components/AppIcon';
import { api, setToken } from '../../api/client';

export function PanelLogin() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const initialUser = (searchParams.get('u') || searchParams.get('user') || searchParams.get('email') || '').trim();

  const [identifier, setIdentifier] = useState(initialUser);
  const [editingUser, setEditingUser] = useState(!initialUser);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [pasteHint, setPasteHint] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const passwordInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (initialUser && !editingUser) {
      const id = window.setTimeout(() => passwordInputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [initialUser, editingUser]);

  async function handlePastePassword() {
    setPasteHint('');
    try {
      if (navigator.clipboard?.readText) {
        const text = (await navigator.clipboard.readText()).trim();
        if (text) {
          setPassword(text);
          setPasteHint('Contraseña pegada');
          window.setTimeout(() => setPasteHint(''), 2200);
          passwordInputRef.current?.focus();
          return;
        }
      }
    } catch {
      // Fallback cuando el navegador restringe la lectura del portapapeles
    }
    passwordInputRef.current?.focus();
    setPasteHint('Mantén presionado el campo y toca Pegar');
    window.setTimeout(() => setPasteHint(''), 3500);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const { token, tenant, firstSession } = await api.panelLogin(identifier.trim(), password.trim());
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
          {!editingUser && identifier ? (
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-blue-700">Cuenta lista para ingresar</div>
                  <div className="truncate font-mono text-sm font-semibold text-slate-900">{identifier}</div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingUser(true)}
                  className="shrink-0 rounded-lg border border-blue-200 bg-white px-2.5 py-1 text-[11px] font-medium text-blue-700 hover:bg-blue-50"
                >
                  Cambiar
                </button>
              </div>
            </div>
          ) : (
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
          )}

          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="panel-pass" className="block text-xs font-medium text-slate-700">
                Contraseña
              </label>
              {pasteHint && (
                <span className="text-[11px] font-medium text-emerald-700">{pasteHint}</span>
              )}
            </div>
            <div className="relative flex items-center">
              <input
                ref={passwordInputRef}
                id="panel-pass"
                type={showPassword ? 'text' : 'password'}
                required
                minLength={4}
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Pega o escribe tu contraseña"
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-28 pl-3.5 text-base sm:text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
              />
              <div className="absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-0.5">
                <button
                  type="button"
                  onClick={handlePastePassword}
                  title="Pegar contraseña"
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-slate-100 px-2 text-[11px] font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700"
                >
                  <Icon icon="lucide:clipboard-paste" className="h-3.5 w-3.5" />
                  <span>Pegar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                >
                  <Icon icon={showPassword ? 'lucide:eye-off' : 'lucide:eye'} className="h-4 w-4" />
                </button>
              </div>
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
