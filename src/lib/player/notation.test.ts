import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import {
	applyDynamics,
	applyNotation,
	hasTablature,
	nextNotation,
	printCopy,
	viewFlags,
	withFileNotation
} from './notation';

const staffOf = (program: number, isPercussion: boolean, tuning: number[]) => ({
	index: 0,
	isPercussion,
	tuning,
	tuningName: '',
	showTablature: true,
	track: { playbackInfo: { program } }
});
const guitar = staffOf(25, false, [64, 59, 55, 50, 45, 40]);
const drums = staffOf(0, true, []);
const flute = staffOf(73, false, []);
// A piano staff saved by the editor: alphaTab's Guitar Pro writer gave it a guitar's tuning.
const savedPiano = staffOf(0, false, [64, 59, 55, 50, 45, 40]);

const shown = (staff: alphaTab.model.Staff) => ({
	tab: staff.showTablature,
	score: staff.showStandardNotation
});

/** Draws a score's first track as alphaTab does: the SVG, and the bars that have a place in it. */
function render(score: alphaTab.model.Score): { svg: string; bars: number[] } {
	const settings = new alphaTab.Settings();
	settings.core.engine = 'svg';
	settings.core.enableLazyLoading = false;
	const renderer = new alphaTab.rendering.ScoreRenderer(settings);
	renderer.width = 1000;
	let svg = '';
	renderer.partialRenderFinished.on((part) => void (svg += String(part.renderResult)));
	renderer.renderScore(score, [0]);
	const placed = (bar: number) => renderer.boundsLookup?.findMasterBarByIndex(bar);
	return { svg, bars: score.masterBars.map((bar) => bar.index).filter(placed) };
}

/** A tab that rests through bars 2 to 4, saved to draw them as one. */
const resting = () =>
	alphaTab.importer.ScoreLoader.loadAlphaTex(`
		\\track "Guitar" { multiBarRest } \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
		:1 3.3 | :1 r | :1 r | :1 r | :1 3.3 |
	`);

describe('viewFlags', () => {
	it('shows tablature, standard notation or both for a stringed staff', () => {
		expect(viewFlags(guitar, 'tab')).toMatchObject({
			showTablature: true,
			showStandardNotation: false
		});
		expect(viewFlags(guitar, 'score')).toMatchObject({
			showTablature: false,
			showStandardNotation: true
		});
		expect(viewFlags(guitar, 'both')).toMatchObject({
			showTablature: true,
			showStandardNotation: true
		});
	});

	it('always shows standard notation for drums and instruments without strings', () => {
		for (const staff of [drums, flute, savedPiano]) {
			for (const notation of ['tab', 'score', 'both'] as const) {
				expect(viewFlags(staff, notation)).toMatchObject({
					showTablature: false,
					showStandardNotation: true
				});
			}
		}
	});

	it('never shows slash or numbered notation', () => {
		expect(viewFlags(guitar, 'both')).toMatchObject({ showSlash: false, showNumbered: false });
	});
});

describe('applyNotation and withFileNotation', () => {
	it("switches every staff and restores the file's own flags for exports", () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy'));
		const [lead, bass, drumKit] = score.tracks.map((track) => track.staves[0]);
		// The file: lead in both, bass in tab only, drums in standard notation.
		expect([shown(lead), shown(bass), shown(drumKit)]).toEqual([
			{ tab: true, score: true },
			{ tab: true, score: false },
			{ tab: false, score: true }
		]);

		applyNotation(score, 'score');
		expect([shown(lead), shown(bass), shown(drumKit)]).toEqual([
			{ tab: false, score: true },
			{ tab: false, score: true },
			{ tab: false, score: true }
		]);

		const during = withFileNotation(score, () => [shown(lead), shown(bass)]);
		expect(during).toEqual([
			{ tab: true, score: true },
			{ tab: true, score: false }
		]);
		expect([shown(lead), shown(bass)]).toEqual([
			{ tab: false, score: true },
			{ tab: false, score: true }
		]);

		applyNotation(score, 'tab');
		expect([shown(lead), shown(bass), shown(drumKit)]).toEqual([
			{ tab: true, score: false },
			{ tab: true, score: false },
			{ tab: false, score: true }
		]);
	});

	it('goes by the file’s own flags for which staves are tablature, whatever is shown', () => {
		const song = (track: string) =>
			alphaTab.importer.ScoreLoader.loadAlphaTex(
				`\\track "One" { instrument ${track} } \\staff { tabs } \\tuning (D4 A3 F3 C3 G2 D2) :1 3.3 |`
			);
		const voice = song('voiceoohs');
		const [sung] = voice.tracks[0].staves;
		sung.showTablature = false;
		sung.showStandardNotation = true;
		const sitar = song('sitar');
		for (const notation of ['score', 'tab', 'both', 'tab'] as const) {
			applyNotation(voice, notation);
			expect(shown(sung)).toEqual({ tab: false, score: true });
			expect(hasTablature(sung)).toBe(false);
			applyNotation(sitar, notation);
			expect(hasTablature(sitar.tracks[0].staves[0])).toBe(true);
		}
		expect(shown(sitar.tracks[0].staves[0])).toEqual({ tab: true, score: false });
	});

	it('puts the view back even when the export fails', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy'));
		applyNotation(score, 'score');
		expect(() =>
			withFileNotation(score, () => {
				throw new Error('export failed');
			})
		).toThrow('export failed');
		expect(shown(score.tracks[1].staves[0])).toEqual({ tab: false, score: true });
	});
});

describe('the view’s stylesheet', () => {
	const { TuningDisplayMode, BarNumberDisplay } = alphaTab.model;

	it('shows the tuning beside the strings, a number on every bar, no TAB clef, rests or dynamics', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy'));
		applyNotation(score, 'tab');
		const sheet = score.stylesheet;
		expect(sheet.tuningDisplayMode).toBe(TuningDisplayMode.Staff);
		expect(sheet.hideDynamics).toBe(true);
		expect(sheet.tabConfig?.clef?.isVisible).toBe(false);
		expect(sheet.tabConfig?.rests?.isVisible).toBe(false);
		expect(sheet.tabConfig?.barNumber).toBe(BarNumberDisplay.AllBars);
	});

	it('is not written into an export: the file’s own stylesheet is', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy'));
		const file = {
			tuningDisplayMode: score.stylesheet.tuningDisplayMode,
			hideDynamics: score.stylesheet.hideDynamics,
			tabConfig: score.stylesheet.tabConfig
		};
		applyNotation(score, 'tab');
		applyNotation(score, 'both');
		const during = withFileNotation(score, () => ({
			tuningDisplayMode: score.stylesheet.tuningDisplayMode,
			hideDynamics: score.stylesheet.hideDynamics,
			tabConfig: score.stylesheet.tabConfig
		}));
		expect(during).toEqual(file);
		expect(during.tabConfig).toBe(file.tabConfig);
		// And the view is back afterwards.
		expect(score.stylesheet.tuningDisplayMode).toBe(TuningDisplayMode.Staff);
		expect(score.stylesheet.hideDynamics).toBe(true);
	});

	it('draws every bar of a file saved with multi-bar rests, and exports the setting', () => {
		const score = resting();
		const joined = score.stylesheet.perTrackMultiBarRest;
		expect(joined).toEqual(new Set([0]));
		score.stylesheet.multiTrackMultiBarRest = true;
		applyNotation(score, 'tab');
		// Each resting bar has its own place in the drawing.
		expect(render(score).bars).toEqual([0, 1, 2, 3, 4]);
		const during = withFileNotation(score, () => ({ ...score.stylesheet }));
		expect(during.perTrackMultiBarRest).toBe(joined);
		expect(during.multiTrackMultiBarRest).toBe(true);
		expect(score.stylesheet.perTrackMultiBarRest).toBeNull();
		expect(score.stylesheet.multiTrackMultiBarRest).toBe(false);
	});
});

describe('bar numbers', () => {
	it('count a pickup as bar 1, as the player does', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`
			\\track "Guitar" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
			\\ac :4 x.3 | :1 x.3 | :1 x.3 |
		`);
		const numbers = () =>
			[...render(score).svg.matchAll(/<text[^>]*>(\d+)<\/text>/g)].map(([, text]) => text);
		applyNotation(score, 'tab');
		expect(numbers()).toEqual(['1', '2', '3']);
		// Each time, so the bars after one put in are numbered again.
		score.masterBars[2].customBarNumberText = '2';
		applyNotation(score, 'tab');
		expect(numbers()).toEqual(['1', '2', '3']);
	});
});

describe('key signatures', () => {
	it('are not drawn on drums, whose bars keep the key of the file', () => {
		/** The flats (U+E260) drawn for F major. */
		const flats = (track: string) => {
			const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
				`\\track "One" { instrument ${track} } \\staff { score } \\ks F :1 r | :1 r |`
			);
			applyNotation(score, 'tab');
			expect(score.tracks[0].staves[0].bars[0].keySignature).toBe(-1);
			const settings = new alphaTab.Settings();
			return [score, printCopy(score, settings)].map(
				(each) => render(each).svg.match(/&#57952;/g)?.length ?? 0
			);
		};
		expect(flats('percussion')).toEqual([0, 0]);
		expect(flats('acousticgrandpiano')).toEqual([1, 1]);
	});
});

describe('printCopy', () => {
	/** The rest signs drawn: a whole bar's (U+E4E3) and a quarter's (U+E4E5). */
	const rests = (svg: string) => svg.match(/&#(58595|58597);/g)?.length ?? 0;

	it('has the rests that the page draws itself on screen, and leaves the view alone', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('saints'));
		applyNotation(score, 'tab');
		const viewed = score.stylesheet.tabConfig;
		const copy = printCopy(score, new alphaTab.Settings());
		// Bars 1 and 5 start with a quarter rest, bars 3 and 4 are rests.
		expect(rests(render(copy).svg)).toBe(4);
		expect(copy.stylesheet.tabConfig.barNumber).toBe(alphaTab.model.BarNumberDisplay.AllBars);
		expect(score.stylesheet.tabConfig).toBe(viewed);
		expect(rests(render(score).svg)).toBe(0);
	});

	it('has a rest once with both staves shown: on the sheet', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('saints'));
		applyNotation(score, 'both');
		expect(rests(render(printCopy(score, new alphaTab.Settings())).svg)).toBe(4);
	});

	it("joins resting bars where the file's own setting does", () => {
		const score = resting();
		applyNotation(score, 'tab');
		expect(render(printCopy(score, new alphaTab.Settings())).bars).toEqual([0, 1, 4]);
	});

	it('has the words as they read on screen, without the joining signs of the file', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`
			\\track "Voice" { instrument acousticgrandpiano } \\staff { score }
			:4 C4 { lyrics "might+hurt" } C4 { lyrics 1 "Aaah__" } C4 { lyrics "___" } C4 |
		`);
		applyNotation(score, 'tab');
		const words = (each: alphaTab.model.Score) =>
			[...render(each).svg.matchAll(/<text[^>]*>([^<&]*[a-z_+][^<&]*)<\/text>/g)].map(
				([, text]) => text
			);
		expect(words(printCopy(score, new alphaTab.Settings()))).toEqual([
			'might hurt',
			'Aaah',
			'Voice'
		]);
		expect(score.tracks[0].staves[0].bars[0].voices[0].beats[0].lyrics).toEqual(['might+hurt']);
	});
});

describe('applyDynamics', () => {
	const hidden = (name: 'ode-to-joy', notation: 'tab' | 'score' | 'both', track: number) => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText(name));
		applyNotation(score, notation);
		applyDynamics(score, score.tracks[track]);
		return score.stylesheet.hideDynamics;
	};

	it('hides dynamics over tablature alone and shows them with the sheet', () => {
		expect(hidden('ode-to-joy', 'tab', 0)).toBe(true);
		expect(hidden('ode-to-joy', 'score', 0)).toBe(false);
		expect(hidden('ode-to-joy', 'both', 0)).toBe(false);
	});

	it('shows them for a track without strings, which is always sheet music', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy'));
		const drums = score.tracks.findIndex((track) => track.staves[0].isPercussion);
		expect(drums).toBeGreaterThan(0);
		expect(hidden('ode-to-joy', 'tab', drums)).toBe(false);
	});

	it('keeps them hidden when the file says so, and exports what the file said', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy'));
		score.stylesheet.hideDynamics = true;
		applyNotation(score, 'score');
		applyDynamics(score, score.tracks[0]);
		expect(score.stylesheet.hideDynamics).toBe(true);

		const shown = alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText('ode-to-joy'));
		applyNotation(shown, 'tab');
		applyDynamics(shown, shown.tracks[0]);
		expect(shown.stylesheet.hideDynamics).toBe(true);
		expect(withFileNotation(shown, () => shown.stylesheet.hideDynamics)).toBe(false);
		expect(shown.stylesheet.hideDynamics).toBe(true);
	});
});

describe('nextNotation', () => {
	it('swaps Tab and Sheet; Both goes to Tab', () => {
		expect(nextNotation('tab')).toBe('score');
		expect(nextNotation('score')).toBe('tab');
		expect(nextNotation('both')).toBe('tab');
	});
});
