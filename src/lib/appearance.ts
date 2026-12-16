// How the app looks, saved on the server like the other preferences
// (`GET/PATCH /api/preferences/appearance`), so every browser shows the same:
// light or dark, and the highlight colour. The colours themselves are tokens
// in src/app.css, chosen by `data-theme` and `data-accent` on <html>, which
// the server writes into every page (hooks.server.ts) and the root layout
// keeps up to date.

import { oneOf, type Rules } from '#lib/player/state.js';

/** Light, dark, or as the system's light or dark mode. */
export type Theme = 'system' | 'light' | 'dark';
/** The highlight colour: buttons, the playback cursor, what is selected. */
export type Accent = 'blue' | 'green' | 'rust';
/** The theme actually shown. */
export type Shade = 'light' | 'dark';

export const THEMES: readonly Theme[] = ['system', 'light', 'dark'];
export const ACCENTS: readonly Accent[] = ['blue', 'green', 'rust'];

export const THEME_LABELS: Record<Theme, string> = {
	system: 'System',
	light: 'Light',
	dark: 'Dark'
};
export const ACCENT_LABELS: Record<Accent, string> = {
	blue: 'Blue',
	green: 'Green',
	rust: 'Rust'
};

export interface Appearance {
	theme: Theme;
	accent: Accent;
}

export const DEFAULT_APPEARANCE: Appearance = { theme: 'system', accent: 'blue' };

export const APPEARANCE_RULES: Rules<Appearance> = {
	theme: oneOf(THEMES),
	accent: oneOf(ACCENTS)
};

/** The theme shown for a choice, given whether the system is in dark mode. */
export function shadeOf(theme: Theme, systemDark: boolean): Shade {
	if (theme === 'system') return systemDark ? 'dark' : 'light';
	return theme;
}
