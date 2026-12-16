// The notation's paper: light or dark, chosen in the player (Light, Dark or
// Follow system). The colours are the `--paper*` tokens of src/app.css: the
// light set on :root, the dark one on `.paper-dark`. The page puts that class
// on the notation's container, and alphaTab, which draws its own colours,
// gets them read from there (`readPaperColours`). Print is always light.

import * as alphaTab from '@coderline/alphatab';
import type { Paper } from './state';

/** The paper actually shown. */
export type PaperShade = 'light' | 'dark';

/** The paper for a choice, given whether the system is in dark mode. */
export function paperShade(choice: Paper, systemDark: boolean): PaperShade {
	if (choice === 'system') return systemDark ? 'dark' : 'light';
	return choice;
}

/** The class that gives an element the dark paper's tokens; null for the light paper. */
export const paperClass = (shade: PaperShade) => (shade === 'dark' ? 'paper-dark' : null);

/** alphaTab's colour settings and the tokens they come from. */
const RESOURCE_TOKENS = {
	mainGlyphColor: '--paper-ink',
	scoreInfoColor: '--paper-ink',
	secondaryGlyphColor: '--paper-ink-secondary',
	staffLineColor: '--paper-staff-line',
	barSeparatorColor: '--paper-bar-line',
	barNumberColor: '--paper-bar-number'
} as const;

/** alphaTab's colours, as `#rrggbb` or `#rrggbbaa` strings. */
export type PaperColours = Record<keyof typeof RESOURCE_TOKENS, string>;

/** The paper colours an element has (its own class or an ancestor's, else :root's). */
export function readPaperColours(element: Element): PaperColours {
	const style = getComputedStyle(element);
	const colours = {} as PaperColours;
	for (const [name, token] of Object.entries(RESOURCE_TOKENS)) {
		colours[name as keyof PaperColours] = style.getPropertyValue(token).trim();
	}
	return colours;
}

/** The light paper's colours, which print uses. */
export const lightPaperColours = () => readPaperColours(document.documentElement);

export function sameColours(a: PaperColours | null, b: PaperColours | null): boolean {
	if (!a || !b) return a === b;
	return (Object.keys(RESOURCE_TOKENS) as (keyof PaperColours)[]).every(
		(name) => a[name] === b[name]
	);
}

/** Sets alphaTab's colours; call `api.updateSettings()` and render afterwards. */
export function applyPaperColours(
	resources: alphaTab.RenderingResources,
	colours: PaperColours
): void {
	for (const name of Object.keys(RESOURCE_TOKENS) as (keyof PaperColours)[]) {
		const colour = alphaTab.model.Color.fromJson(colours[name]);
		if (colour) resources[name] = colour;
	}
}
