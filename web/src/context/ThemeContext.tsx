import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

type Theme = 'light' | 'dark';

interface ThemeContextType {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType | undefined>(undefined);

/** Solo el panel de super administrador tiene diseño oscuro propio. */
function themeScopeAllowsDark(pathname: string) {
  return pathname.startsWith('/super-admin');
}

// Helper to apply theme to DOM immediately
function applyThemeToDOM(theme: Theme, pathname: string) {
  if (typeof window === 'undefined') return;
  const root = document.documentElement;
  const effective: Theme = themeScopeAllowsDark(pathname) ? theme : 'light';
  root.classList.remove('light', 'dark');
  root.classList.add(effective);
  root.style.colorScheme = effective;
  localStorage.setItem('superadmin-theme', theme);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [theme, setThemeState] = useState<Theme>(() => {
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('superadmin-theme') as Theme | null;
      if (stored) return stored;
      return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    return 'light';
  });

  // Apply theme to document root on mount, on change and on route change
  useEffect(() => {
    applyThemeToDOM(theme, location.pathname);
    const root = document.documentElement;
    root.style.setProperty('--theme-transition', 'background-color 0.2s ease, color 0.2s ease');
  }, [theme, location.pathname]);

  const toggleTheme = () => {
    setThemeState((prev) => {
      const next = prev === 'light' ? 'dark' : 'light';
      // Apply to DOM immediately (synchronously) before React re-renders
      applyThemeToDOM(next, location.pathname);
      return next;
    });
  };

  const setTheme = (t: Theme) => {
    applyThemeToDOM(t, location.pathname);
    setThemeState(t);
  };

  return (
    <ThemeContext.Provider value={{ theme, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('useTheme must be used within ThemeProvider');
  return context;
}
