'use client';

import { createContext, useContext, useEffect, useState } from 'react';

type Theme = 'light' | 'dark' | 'system';

interface ThemeContextValue {
  theme: Theme;
  resolved: 'light' | 'dark';
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function getSystemTheme(): 'light' | 'dark' {
  if (typeof window === 'undefined') return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  // Light by default, like the paper the maths is written on. A saved choice wins;
  // the script in the root layout applies it before first paint.
  const [theme, setThemeState] = useState<Theme>('light');
  const [resolved, setResolved] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const stored = localStorage.getItem('asf-theme') as Theme | null;
    const initial = stored ?? 'light';
    setThemeState(initial);
    setResolved(initial === 'system' ? getSystemTheme() : initial);
  }, []);

  const setTheme = (next: Theme) => {
    const nextResolved = next === 'system' ? getSystemTheme() : next;
    setThemeState(next);
    setResolved(nextResolved);
    document.documentElement.classList.toggle('dark', nextResolved === 'dark');
    localStorage.setItem('asf-theme', next);
  };

  return (
    <ThemeContext.Provider value={{ theme, resolved, setTheme }}>{children}</ThemeContext.Provider>
  );
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme must be used within ThemeProvider');
  return ctx;
}
