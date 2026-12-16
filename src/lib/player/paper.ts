// The notation's colours and lettering. alphaTab draws its own, so it is
// given the theme's: the `--tab-*` tokens of src/app.css, read from the
// notation's container (`readPaperColours`) and read again when the theme
// changes, and the app's text font for every word and number. Print is
// always in the light theme's colours.

import * as alphaTab from '@coderline/alphatab';

/** alphaTab's colour settings and the tokens they come from. */
const RESOURCE_TOKENS = {
	mainGlyphColor: '--tab-ink',
	scoreInfoColor: '--tab-ink',
	secondaryGlyphColor: '--tab-ink-secondary',
	staffLineColor: '--tab-line',
	barSeparatorColor: '--tab-bar',
	barNumberColor: '--tab-number'
} as const;

/** alphaTab's colours, as `#rrggbb` or `#rrggbbaa` strings. */
export type PaperColours = Record<keyof typeof RESOURCE_TOKENS, string>;

/** The notation colours an element has (its own theme or an ancestor's). */
export function readPaperColours(element: Element): PaperColours {
	const style = getComputedStyle(element);
	const colours = {} as PaperColours;
	for (const [name, token] of Object.entries(RESOURCE_TOKENS)) {
		colours[name as keyof PaperColours] = style.getPropertyValue(token).trim();
	}
	return colours;
}

/** The light theme's colours, which print uses whatever theme is shown. */
export function lightPaperColours(): PaperColours {
	const probe = document.createElement('div');
	probe.dataset.theme = 'light';
	probe.hidden = true;
	document.body.append(probe);
	try {
		return readPaperColours(probe);
	} finally {
		probe.remove();
	}
}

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

/** The text font of an element, as CSS writes a family list (`--font` of src/app.css). */
export function readFontFamily(element: Element): string {
	return getComputedStyle(element).getPropertyValue('--font').trim() || 'sans-serif';
}

/**
 * Resolves once the notation's text font is ready to measure. alphaTab lays
 * text out by widths it measures when it starts: measured before the font has
 * loaded, they would be another font's. A font that fails to load is not
 * waited for: the next family of the list is drawn.
 */
export async function fontReady(family: string): Promise<void> {
	try {
		await document.fonts.load(`12px ${family}`);
	} catch {
		// The fallback family is drawn.
	}
}

const { NotationElement } = alphaTab;

/** The sizes in pixels at 100% zoom of the lettering that is not alphaTab's default size. */
const SIZES: [alphaTab.NotationElement, number, boolean][] = [
	[NotationElement.BarNumber, 10, false],
	[NotationElement.EffectMarker, 13, true],
	[NotationElement.EffectChordNames, 12, true],
	[NotationElement.EffectTempo, 12, true]
];

/**
 * Every word and number of the notation in the given font family, upright,
 * and the fret numbers bold, as Songsterr letters a tab. For the settings an
 * AlphaTabApi is made with: alphaTab checks its fonts once, as it starts.
 */
export function applyLettering(resources: alphaTab.RenderingResources, family: string): void {
	const font = (size: number, bold = false) =>
		alphaTab.model.Font.fromJson(`${bold ? 'bold ' : ''}${size}px ${family}`)!;
	for (const [element, current] of resources.elementFonts) {
		resources.elementFonts.set(element, font(Math.min(current.size, 12)));
	}
	for (const [element, size, bold] of SIZES) resources.elementFonts.set(element, font(size, bold));
	resources.tablatureFont = font(13, true);
	resources.graceFont = font(10, true);
}

/** What alphaTab does not draw: the page names the tab and the track, and draws the words itself. */
export const HIDDEN_ELEMENTS: readonly alphaTab.NotationElement[] = [
	NotationElement.ScoreTitle,
	NotationElement.ScoreSubTitle,
	NotationElement.ScoreArtist,
	NotationElement.ScoreAlbum,
	NotationElement.ScoreWords,
	NotationElement.ScoreMusic,
	NotationElement.ScoreWordsAndMusic,
	NotationElement.ScoreCopyright,
	NotationElement.TrackNames,
	NotationElement.EffectLyrics
];
