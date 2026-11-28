import React, { createContext, useContext, useEffect, useState } from 'react';

export type UiMode = 'simple' | 'advanced';

interface UiModeContextValue {
  mode: UiMode;
  setMode: (mode: UiMode) => void;
  toggleMode: () => void;
  isSimple: boolean;
  isAdvanced: boolean;
}

const STORAGE_KEY = 'nova_ui_mode';

const UiModeContext = createContext<UiModeContextValue | undefined>(undefined);

export function UiModeProvider({ children }: { children: React.ReactNode }) {
  const [mode, setModeState] = useState<UiMode>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === 'advanced' || saved === 'simple') {
        return saved;
      }
    } catch {
      // Ignore localStorage read errors
    }
    // Default to beginner-friendly Simple Mode
    return 'simple';
  });

  const setMode = (nextMode: UiMode) => {
    setModeState(nextMode);
    try {
      localStorage.setItem(STORAGE_KEY, nextMode);
    } catch {
      // Ignore localStorage write errors
    }
  };

  const toggleMode = () => {
    setMode(mode === 'simple' ? 'advanced' : 'simple');
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved && (saved === 'simple' || saved === 'advanced')) {
        setModeState(saved);
      }
    } catch {
      // Ignore
    }
  }, []);

  return (
    <UiModeContext.Provider
      value={{
        mode,
        setMode,
        toggleMode,
        isSimple: mode === 'simple',
        isAdvanced: mode === 'advanced',
      }}
    >
      {children}
    </UiModeContext.Provider>
  );
}

export function useUiMode(): UiModeContextValue {
  const context = useContext(UiModeContext);
  if (!context) {
    throw new Error('useUiMode must be used within a UiModeProvider');
  }
  return context;
}
