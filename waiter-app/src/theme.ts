import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = '@waiter_app_theme';

export interface ThemeColors {
  bg: string;
  card: string;
  inputBg: string;
  ink: string;
  muted: string;
  border: string;
  primary: string;
  primaryText: string;
  crimsonSubtle: string;
  accent: string;
  accentBg: string;
  urgent: string;
  urgentBg: string;
  urgentBorder: string;
  success: string;
  successBg: string;
  warn: string;
  warnBg: string;
  chipBg: string;
}

export const LIGHT_COLORS: ThemeColors = {
  bg: '#F6F2EB', // Warm Bone
  card: '#FFFFFF',
  inputBg: '#FFFFFF',
  ink: '#121212', // Onyx
  muted: '#6E6359',
  border: '#E5DED4',
  primary: '#C21807', // Brand Crimson
  primaryText: '#FFFFFF',
  crimsonSubtle: '#FCF1EF',
  accent: '#D4AF37', // Brand Gold
  accentBg: '#FAF5E6',
  urgent: '#A91C12',
  urgentBg: '#FBEEED',
  urgentBorder: '#F3C6C2',
  success: '#1B633E',
  successBg: '#EAF4ED',
  warn: '#855300',
  warnBg: '#FDF5E8',
  chipBg: '#EAE3D7',
};

export const DARK_COLORS: ThemeColors = {
  bg: '#090A0D', // Deep Obsidian
  card: '#121418',
  inputBg: '#161920',
  ink: '#F2F4F8',
  muted: '#9AA2AE',
  border: 'rgba(255, 255, 255, 0.10)',
  primary: '#C21807', // Brand Crimson
  primaryText: '#FFFFFF',
  crimsonSubtle: 'rgba(194, 24, 7, 0.22)',
  accent: '#D4AF37', // Brand Gold
  accentBg: 'rgba(212, 175, 55, 0.16)',
  urgent: '#F87171',
  urgentBg: 'rgba(239, 68, 68, 0.16)',
  urgentBorder: 'rgba(248, 113, 113, 0.35)',
  success: '#4ADE80',
  successBg: 'rgba(34, 197, 94, 0.14)',
  warn: '#FACC15',
  warnBg: 'rgba(234, 179, 8, 0.14)',
  chipBg: '#1F242D',
};

export function createSharedStyles(c: ThemeColors) {
  return StyleSheet.create({
    card: {
      backgroundColor: c.card,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: c.border,
      padding: 16,
    },
    input: {
      backgroundColor: c.inputBg,
      borderWidth: 1,
      borderColor: c.border,
      borderRadius: 12,
      paddingHorizontal: 14,
      paddingVertical: 12,
      fontSize: 16,
      color: c.ink,
      minHeight: 48,
    },
    primaryBtn: {
      backgroundColor: c.primary,
      borderRadius: 12,
      minHeight: 48,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 16,
    },
    primaryBtnText: {
      color: c.primaryText,
      fontSize: 16,
      fontWeight: '700',
    },
    pressed: {
      opacity: 0.78,
      transform: [{ scale: 0.98 }],
    },
    tabular: {
      fontVariant: ['tabular-nums'],
    },
  });
}

export const colors = LIGHT_COLORS;
export const shared = createSharedStyles(LIGHT_COLORS);

interface ThemeContextValue {
  mode: ThemeMode;
  isDark: boolean;
  colors: ThemeColors;
  shared: ReturnType<typeof createSharedStyles>;
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  mode: 'light',
  isDark: false,
  colors: LIGHT_COLORS,
  shared,
  toggleTheme: () => undefined,
});

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<ThemeMode>('light');

  useEffect(() => {
    void AsyncStorage.getItem(THEME_STORAGE_KEY).then((saved) => {
      if (saved === 'dark' || saved === 'light') {
        setMode(saved);
      }
    });
  }, []);

  const toggleTheme = () => {
    setMode((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      void AsyncStorage.setItem(THEME_STORAGE_KEY, next);
      return next;
    });
  };

  const value = useMemo<ThemeContextValue>(() => {
    const activeColors = mode === 'dark' ? DARK_COLORS : LIGHT_COLORS;
    return {
      mode,
      isDark: mode === 'dark',
      colors: activeColors,
      shared: createSharedStyles(activeColors),
      toggleTheme,
    };
  }, [mode]);

  return React.createElement(ThemeContext.Provider, { value }, children);
}

export function useTheme() {
  return useContext(ThemeContext);
}
