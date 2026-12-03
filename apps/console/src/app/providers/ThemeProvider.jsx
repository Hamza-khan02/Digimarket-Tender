import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../shared/api/api.js';

export const THEMES = [
  { id: 'navy', label: 'Navy', swatch: ['#14213d', '#2563eb'] },
  { id: 'ocean', label: 'Ocean', swatch: ['#0b2e43', '#0369a1'] },
  { id: 'emerald', label: 'Emerald', swatch: ['#062b23', '#047857'] },
  { id: 'violet', label: 'Violet', swatch: ['#24104f', '#6d28d9'] },
  { id: 'crimson', label: 'Crimson', swatch: ['#3a0b18', '#be123c'] },
  { id: 'amber', label: 'Amber', swatch: ['#2f1d05', '#b45309'] },
  { id: 'contrast', label: 'High contrast', swatch: ['#000000', '#1d4ed8'] },
];

const STORAGE_KEY = 'prism.appearance';
const DEFAULTS = { mode: 'system', theme: 'navy', density: 'comfortable', textSize: 'M' };
const ThemeContext = createContext(null);

function load() {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') };
  } catch {
    return DEFAULTS;
  }
}

function apply({ mode, theme, density, textSize }) {
  const root = document.documentElement;
  const dark = mode === 'dark' || (mode === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  root.dataset.theme = theme;
  root.dataset.density = density;
  root.dataset.text = textSize;
  return dark;
}

export function ThemeProvider({ children }) {
  const [appearance, setAppearance] = useState(load);
  const [isDark, setIsDark] = useState(() => apply(load()));
  const syncToServer = useRef(false);
  const saveTimer = useRef(null);

  useEffect(() => {
    setIsDark(apply(appearance));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appearance));
    if (syncToServer.current) {
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => api.workspace.savePreferences(appearance).catch(() => {}), 600);
    }
  }, [appearance]);

  useEffect(() => {
    if (appearance.mode !== 'system') return undefined;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setIsDark(apply(appearance));
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [appearance]);

  const update = useCallback((patch) => setAppearance((a) => ({ ...a, ...patch })), []);

  /** After sign-in: adopt the server-side preferences, then keep them in sync. */
  const adoptServerPreferences = useCallback((prefs) => {
    if (prefs) {
      setAppearance((a) => ({ ...a, mode: prefs.mode ?? a.mode, theme: prefs.theme ?? a.theme, density: prefs.density ?? a.density, textSize: prefs.textSize ?? a.textSize }));
    }
    syncToServer.current = true;
  }, []);
  const stopSync = useCallback(() => { syncToServer.current = false; }, []);

  const value = useMemo(() => ({ ...appearance, isDark, update, adoptServerPreferences, stopSync }), [appearance, isDark, update, adoptServerPreferences, stopSync]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export const useTheme = () => useContext(ThemeContext);
