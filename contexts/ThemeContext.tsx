'use client';

import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { Theme } from '@/lib/types';
import { useAuth } from './AuthContext';
import { auth } from '@/lib/firebase/config';
import { getUserPreferences, updateUserPreferences } from '@/lib/firebase/firestore';

interface ThemeContextType {
  theme: Theme;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: 'dark',
  setTheme: () => {},
});

export const useTheme = () => useContext(ThemeContext);
const valid = (value: unknown): value is Theme =>
  typeof value === 'string' && ['dark', 'light', 'purple', 'blue'].includes(value);

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const uid = useAuth().user?.uid;
  const key = uid ? 'theme:' + uid : 'theme';
  const [theme, setThemeState] = useState<Theme>('dark');
  const generation = useRef(0);

  useEffect(() => {
    const ticket = ++generation.current;
    const size=localStorage.getItem('fontSize');
    if (size && ['small','medium','large'].includes(size)) document.body.setAttribute('data-font-size',size);
    const saved = localStorage.getItem(key) || localStorage.getItem('theme');
    setThemeState(valid(saved) ? saved : 'dark');
    if (!uid || !navigator.onLine || auth.currentUser?.uid !== uid) return;
    const current = () => ticket === generation.current && auth.currentUser?.uid === uid;
    void getUserPreferences(uid).then(prefs => {
      if (current() && prefs?.fontSize && ['small','medium','large'].includes(prefs.fontSize)) {
        localStorage.setItem('fontSize',prefs.fontSize);
        document.body.setAttribute('data-font-size',prefs.fontSize);
      }
      if (current() && valid(prefs?.theme)) {
        setThemeState(prefs.theme);
        localStorage.setItem(key, prefs.theme);
      }
    }).catch(error => {
      if (current() && navigator.onLine) console.error('Error loading theme from Firestore:', error);
    });
    return () => { generation.current++; };
  }, [uid, key]);

  const setTheme = (next: Theme) => {
    generation.current++;
    setThemeState(next);
    localStorage.setItem(key, next);
    if (uid && auth.currentUser?.uid === uid) {
      void updateUserPreferences(uid, { theme: next }).catch(error => {
        if (auth.currentUser?.uid === uid) console.error('Error saving theme to Firestore:', error);
      });
    }
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  return <ThemeContext.Provider value={{ theme, setTheme }}>{children}</ThemeContext.Provider>;
};
