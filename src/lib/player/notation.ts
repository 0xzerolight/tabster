// The Tab / Sheet switch and how a tab is laid out. alphaTab draws a staff's
// tablature or standard notation according to flags on the staff (the docs
// advise against the global stave profile), so the view is applied by setting
// those flags. The rest of the view is in the score's stylesheet: the tuning
// beside the strings, no "TAB" clef, no rests on the tab staff (the rhythm
// row has them, see rhythm.ts), a number on every bar, each resting bar drawn
// by itself (words, chords, the loop and the caret need its place), and
// dynamics only with sheet music (`applyDynamics`). The file's own flags and
// stylesheet are remembered, so an export writes the file as it was.

import * as alphaTab from '@coderline/alphatab/core';
import { isFretted, type StaffShape } from '#lib/tunings.js';
import { correctBeaming } from './beaming';
import { shownText } from './lyrics';
import type { Notation } from './state';

type Staff = alphaTab.model.Staff;
type Track = alphaTab.model.Track;
type Score = alphaTab.model.Score;

interface StaffFlags {
	showTablature: boolean;
	showStandardNotation: boolean;
	showSlash: boolean;
	showNumbered: boolean;
}

const original = new WeakMap<StaffShape, StaffFlags>();

type Stylesheet = alphaTab.model.RenderStylesheet;
type Layout = Pick<
	Stylesheet,
	| 'tuningDisplayMode'
	| 'globalDisplayTuning'
	| 'hideDynamics'
	| 'tabConfig'
	| 'perTrackMultiBarRest'
	| 'multiTrackMultiBarRest'
>;

const fileLayout = new WeakMap<Score, Layout>();

const layoutOf = (sheet: Stylesheet): Layout => ({
	tuningDisplayMode: sheet.tuningDisplayMode,
	globalDisplayTuning: sheet.globalDisplayTuning,
	hideDynamics: sheet.hideDynamics,
	tabConfig: sheet.tabConfig,
	perTrackMultiBarRest: sheet.perTrackMultiBarRest,
	multiTrackMultiBarRest: sheet.multiTrackMultiBarRest
});

/** The stylesheet values of the view, over the file's own for the tab staff. */
function viewLayout(file: Layout): Layout {
	return {
		tuningDisplayMode: alphaTab.model.TuningDisplayMode.Staff,
		globalDisplayTuning: true,
		hideDynamics: true,
		tabConfig: {
			...file.tabConfig,
			clef: { isVisible: false },
			rests: { isVisible: false },
			barNumber: alphaTab.model.BarNumberDisplay.AllBars
		},
		perTrackMultiBarRest: null,
		multiTrackMultiBarRest: false
	};
}

function flagsOf(staff: Staff): StaffFlags {
	const { showTablature, showStandardNotation, showSlash, showNumbered } = staff;
	return { showTablature, showStandardNotation, showSlash, showNumbered };
}

/** Whether the file shows a staff as tablature, whatever the view does. */
export function fileTablature(staff: StaffShape): boolean {
	return (original.get(staff) ?? staff).showTablature;
}

/** Sets what `fileTablature` says, and exports write. */
export function setFileTablature(staff: Staff, on: boolean): void {
	(original.get(staff) ?? staff).showTablature = on;
}

/**
 * Whether a staff can be drawn as tablature: it is fretted (see `isFretted`),
 * by the file's own flag and not the one of the view.
 */
export function hasTablature(staff: StaffShape): boolean {
	const { index, isPercussion, tuning, tuningName, track } = staff;
	const showTablature = fileTablature(staff);
	return isFretted({ index, isPercussion, tuning, tuningName, track, showTablature });
}

/**
 * The flags a staff gets in a view. Staves without strings (drums, piano,
 * voice) always show standard notation, the only one they have.
 */
export function viewFlags(staff: StaffShape, notation: Notation): StaffFlags {
	const tab = hasTablature(staff);
	return {
		showTablature: tab && notation !== 'score',
		showStandardNotation: !tab || notation !== 'tab',
		showSlash: false,
		showNumbered: false
	};
}

/**
 * Sets every staff's flags and the stylesheet for the view, and note groups
 * that fit the bars (beaming.ts) and the bars' numbers; call `api.render()` afterwards.
 */
export function applyNotation(score: Score, notation: Notation): void {
	if (!fileLayout.has(score)) fileLayout.set(score, layoutOf(score.stylesheet));
	Object.assign(score.stylesheet, viewLayout(fileLayout.get(score)!));
	correctBeaming(score);
	// alphaTab gives a pickup bar no number; everywhere else in the player it is bar 1.
	for (const bar of score.masterBars) bar.customBarNumberText = String(bar.index + 1);
	for (const track of score.tracks) {
		for (const staff of track.staves) {
			if (!original.has(staff)) original.set(staff, flagsOf(staff));
			Object.assign(staff, viewFlags(staff, notation));
			// Drums have no key, but the song's may stand in their bars. It stays there:
			// a Guitar Pro file takes the whole song's key from its first track.
			if (staff.isPercussion) {
				staff.scoreConfig = { ...staff.scoreConfig, keySignature: { isVisible: false } };
			}
		}
	}
}

/**
 * Dynamics (p, mf, ff) are sheet music's: shown when the track drawn has a
 * staff in standard notation (Sheet, Both, or an instrument without strings),
 * unless the file itself hides them; hidden over tablature alone. Call after
 * `applyNotation`, for the track about to be drawn.
 */
export function applyDynamics(score: Score, track: Track | undefined): void {
	const sheet = track?.staves.some((staff) => staff.showStandardNotation) ?? false;
	score.stylesheet.hideDynamics = !sheet || (fileLayout.get(score)?.hideDynamics ?? false);
}

/**
 * Runs `work` with every staff's flags and the stylesheet as the file had
 * them, then puts the view's back: for exporting the score as it was written.
 */
export function withFileNotation<T>(score: Score, work: () => T): T {
	const layout = fileLayout.get(score);
	const viewed = layout ? layoutOf(score.stylesheet) : null;
	if (layout) Object.assign(score.stylesheet, layout);
	const current = new Map<Staff, StaffFlags>();
	for (const track of score.tracks) {
		for (const staff of track.staves) {
			const flags = original.get(staff);
			if (!flags) continue;
			current.set(staff, flagsOf(staff));
			Object.assign(staff, flags);
		}
	}
	try {
		return work();
	} finally {
		for (const [staff, flags] of current) Object.assign(staff, flags);
		if (viewed) Object.assign(score.stylesheet, viewed);
	}
}

/** The file's own flags of every staff (by track) and stylesheet, for a copy made in a worker. */
export interface FileNotation {
	staves: (StaffFlags | null)[][];
	layout: Layout | null;
}

/** What `withFileNotation` puts on the score; null and empty for a score no view was applied to. */
export function fileNotation(score: Score): FileNotation {
	return {
		staves: score.tracks.map((track) => track.staves.map((staff) => original.get(staff) ?? null)),
		layout: fileLayout.get(score) ?? null
	};
}

/** Gives a copy of a score what the score's file had: `withFileNotation` then does for it the same. */
export function rememberNotation(copy: Score, { staves, layout }: FileNotation): void {
	if (layout) fileLayout.set(copy, layout);
	copy.tracks.forEach((track, index) =>
		track.staves.forEach((staff, at) => {
			const flags = staves[index]?.[at];
			if (flags) original.set(staff, flags);
		})
	);
}

/**
 * A copy of the score to print. Nothing is drawn over the paper, so alphaTab
 * draws the words (as they read, see lyrics.ts) and the rests on the tab staff
 * itself, and resting bars are joined where the file joins them. A copy,
 * because alphaTab's print view takes the score only once its fonts are ready:
 * the score on screen keeps the view's stylesheet meanwhile.
 */
export function printCopy(score: Score, settings: alphaTab.Settings): Score {
	const { JsonConverter } = alphaTab.model;
	const copy = JsonConverter.jsObjectToScore(JsonConverter.scoreToJsObject(score), settings);
	const file = fileLayout.get(score) ?? layoutOf(score.stylesheet);
	copy.stylesheet.tabConfig.rests = { ...file.tabConfig.rests, isVisible: true };
	copy.stylesheet.perTrackMultiBarRest = file.perTrackMultiBarRest;
	copy.stylesheet.multiTrackMultiBarRest = file.multiTrackMultiBarRest;
	const voices = copy.tracks.flatMap(({ staves }) =>
		staves.flatMap(({ bars }) => bars.flatMap((bar) => bar.voices))
	);
	for (const beat of voices.flatMap((voice) => voice.beats)) {
		beat.lyrics = beat.lyrics?.map(shownText) ?? null;
	}
	return copy;
}

/** The view after Shift+N: Tab and Sheet swap; Both goes to Tab. */
export function nextNotation(notation: Notation): Notation {
	return notation === 'tab' ? 'score' : 'tab';
}
