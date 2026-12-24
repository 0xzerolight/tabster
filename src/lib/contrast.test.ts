import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// WCAG AA: 4.5:1 between text and what is behind it, for the colours of
// src/app.css in both themes and with every highlight colour.

const css = readFileSync(new URL('../app.css', import.meta.url), 'utf8');

type Colour = [number, number, number];

/** The colour tokens of a theme's block. */
function tokens(theme: 'light' | 'dark'): Record<string, Colour> {
	const start = css.indexOf(`[data-theme='${theme}'] {`);
	const block = css.slice(start, css.indexOf('\n}', start));
	return Object.fromEntries(
		[...block.matchAll(/--([\w-]+): #([0-9a-f]{6});/g)].map(([, name, hex]) => [
			name,
			[0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16)) as Colour
		])
	);
}

/** A tint: `share` of a colour over another (color-mix with transparent). */
const over = (colour: Colour, back: Colour, share: number) =>
	colour.map((value, at) => value * share + back[at] * (1 - share)) as Colour;

function luminance(colour: Colour): number {
	const [r, g, b] = colour.map((value) => {
		const part = value / 255;
		return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(one: Colour, other: Colour): number {
	const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
	return (light + 0.05) / (dark + 0.05);
}

describe.each(['light', 'dark'] as const)('the %s theme', (theme) => {
	const colours = tokens(theme);
	const { bg, surface, 'surface-2': surface2 } = colours;

	it.each(['text-2', 'text-3'])('--%s is readable on the page, a card and a table head', (name) => {
		for (const back of [bg, surface, surface2]) {
			expect(contrast(colours[name], back)).toBeGreaterThanOrEqual(4.5);
		}
	});

	it.each(['blue', 'green', 'rust'])('%s is readable, and so is the text on it', (name) => {
		const accent = colours[name];
		const hover = colours[`${name}-hover`];
		// --accent-soft: a lit button, a badge, the chosen row; stronger while pointed at.
		const soft = over(accent, surface, 0.14);
		const pointed = over(accent, surface, 0.22);
		for (const back of [bg, surface, surface2, soft]) {
			expect(contrast(accent, back)).toBeGreaterThanOrEqual(4.5);
		}
		expect(contrast(hover, pointed)).toBeGreaterThanOrEqual(4.5);
		expect(contrast(colours['text-3'], soft)).toBeGreaterThanOrEqual(4.5);
		expect(contrast(colours[`${name}-text`], accent)).toBeGreaterThanOrEqual(4.5);
		expect(contrast(colours[`${name}-text`], hover)).toBeGreaterThanOrEqual(4.5);
	});
});
