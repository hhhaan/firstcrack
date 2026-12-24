import { create } from 'zustand';

export type Theme = 'light' | 'dark' | 'system';

function applyThemeToDOM(resolved: 'light' | 'dark') {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
}

interface ThemeState {
    theme: Theme | null;
    resolvedTheme: 'light' | 'dark';
    setTheme: (theme: Theme) => void;
    initTheme: () => void;
}

export const useThemeStore = create<ThemeState>((set) => ({
    theme: 'light',
    resolvedTheme: 'light',

    initTheme: () => {
        applyThemeToDOM('light');
        set({ theme: 'light', resolvedTheme: 'light' });
    },

    setTheme: (_theme: Theme) => {
        applyThemeToDOM('light');
        set({ theme: 'light', resolvedTheme: 'light' });
    },
}));
