// Changes to the score's shape: bars (a master bar and one bar in every staff
// of every track), time signatures, tempo, repeats, endings, triplet feel and tracks. Unlike the
// commands of commands.ts, which change the beats of one staff and are undone
// from copies of the bars around the caret, each of these makes a `ScoreStep`
// that can apply and revert itself: the tracks and bars it takes out of the
// score are kept and put back. It never keeps a beat or a note: undoing another
// edit replaces those objects, so `apply` looks them up by position each time,
// and names the bars it touches (`touches`), whose beats undo puts back from
// copies. `Editor.change` makes the copies, applies the step, finishes the whole
// score (`refinishScore`) and records it.

import * as alphaTab from '@coderline/alphatab';
import { TEMPO_LIMITS, validTimeSignature, type TimeSignature } from '#lib/music.js';
import { fileBeaming } from '#lib/player/beaming.js';
import { beamGroups } from '#lib/player/rhythm.js';
import type { Caret } from './caret';
import { sectionName } from './names';
import {
	clearDerived,
	Duration,
	durationTicks,
	emptyBeat,
	finishPickups,
	lastChanges,
	type Bar,
	type Score,
	type Settings,
	type Staff,
	type Track
} from './model';

export type MasterBar = alphaTab.model.MasterBar;

/**
 * Bars `first` to `last` of some staves, numbered as before the step; `last` is
 * `first - 1` for the place between two bars.
 */
export interface TouchedBars {
	staves: Staff[];
	first: number;
	last: number;
}

/** A reversible change to the score, applied once by the editor and then by redo. */
export interface ScoreStep {
	apply(): void;
	/** Takes back everything but what happened to beats and notes (see `touches`). */
	revert(): void;
	/**
	 * The bars whose beats or notes it changes, takes away or puts further apart.
	 * Undo puts their beats back from copies, with those of the bars around them:
	 * finishing the score drops the ties, hammer-ons and slides there that lost
	 * their other end. Left out when no beat is affected.
	 */
	touches?: TouchedBars;
	/** The first bar to redraw from; the editor starts further back for `touches`. */
	firstBar: number;
	/** Where the caret goes after the change (unchanged when left out). */
	caret?: Caret;
	/** Whether tracks were added, removed or changed (the page then redraws everything). */
	tracks?: boolean;
}

/** Every staff of every track, in order: the bars of one master bar, one per staff. */
export function allStaves(score: Score): Staff[] {
	return score.tracks.flatMap((track) => track.staves);
}

/**
 * Puts the score's parent links, indices and chains back in order after
 * master bars, bars or tracks were added or removed, clears what alphaTab
 * derives from positions, and finishes the whole score as an import does.
 */
export function refinishScore(score: Score, settings: Settings | null): void {
	score.masterBars.forEach((masterBar, index) => {
		masterBar.index = index;
		masterBar.score = score;
		masterBar.previousMasterBar = score.masterBars[index - 1] ?? null;
		masterBar.nextMasterBar = score.masterBars[index + 1] ?? null;
		if (index === 0) masterBar.start = 0;
	});
	score.rebuildRepeatGroups();
	score.tracks.forEach((track, index) => {
		track.index = index;
		track.score = score;
		track.staves.forEach((staff, staffIndex) => {
			staff.index = staffIndex;
			staff.track = track;
			staff.bars.forEach((bar, barIndex) => {
				bar.index = barIndex;
				bar.staff = staff;
				bar.previousBar = staff.bars[barIndex - 1] ?? null;
				bar.nextBar = staff.bars[barIndex + 1] ?? null;
				bar.voices.forEach((voice, voiceIndex) => {
					voice.index = voiceIndex;
					voice.bar = bar;
				});
			});
			clearDerived(staff);
		});
	});
	finishPickups(score, () => score.finish(settings as Settings));
}

// Bars

/** One master bar and its bar in every staff (in `allStaves` order). */
export interface BarColumn {
	master: MasterBar;
	bars: Bar[];
}

/** An empty bar with as many voices as `like`, each holding the single empty beat. */
export function blankBar(like: Bar | undefined): Bar {
	const bar = new alphaTab.model.Bar();
	if (like) {
		bar.clef = like.clef;
		bar.clefOttava = like.clefOttava;
		bar.keySignature = like.keySignature;
		bar.keySignatureType = like.keySignatureType;
	}
	const voices = Math.max(1, like?.voices.length ?? 1);
	for (let index = 0; index < voices; index++) {
		const voice = new alphaTab.model.Voice();
		voice.addBeat(emptyBeat());
		bar.addVoice(voice);
	}
	return bar;
}

/** A new empty column with the time signature, how notes are joined, clefs and keys of bar `like`. */
export function blankColumn(score: Score, like: number): BarColumn {
	const reference = score.masterBars[like];
	const master = new alphaTab.model.MasterBar();
	if (reference) {
		master.timeSignatureNumerator = reference.timeSignatureNumerator;
		master.timeSignatureDenominator = reference.timeSignatureDenominator;
		master.timeSignatureCommon = reference.timeSignatureCommon;
		master.beamingRules = fileBeaming(reference);
		master.tripletFeel = reference.tripletFeel;
	}
	return { master, bars: allStaves(score).map((staff) => blankBar(staff.bars[like])) };
}

export function removeColumns(score: Score, at: number, count: number): BarColumn[] {
	const masters = score.masterBars.splice(at, count);
	const perStaff = allStaves(score).map((staff) => staff.bars.splice(at, count));
	return masters.map((master, index) => ({ master, bars: perStaff.map((bars) => bars[index]) }));
}

export function insertColumns(score: Score, at: number, columns: BarColumn[]): void {
	score.masterBars.splice(at, 0, ...columns.map((column) => column.master));
	allStaves(score).forEach((staff, index) => {
		staff.bars.splice(at, 0, ...columns.map((column) => column.bars[index]));
	});
}

/**
 * The song's opening tempo lives on the first master bar. When a bar is
 * inserted before it, the opening tempo moves to that one, as the song still
 * starts at it.
 */
function moveOpeningTempo(from: MasterBar, to: MasterBar): () => void {
	const opening = from.tempoAutomations.filter((automation) => automation.ratioPosition === 0);
	if (opening.length === 0 || to.tempoAutomations.some((each) => each.ratioPosition === 0)) {
		return () => {};
	}
	const fromBefore = from.tempoAutomations;
	const toBefore = to.tempoAutomations;
	from.tempoAutomations = fromBefore.filter((automation) => !opening.includes(automation));
	to.tempoAutomations = [...opening, ...toBefore];
	return () => {
		from.tempoAutomations = fromBefore;
		to.tempoAutomations = toBefore;
	};
}

/**
 * Inserts an empty bar before (`at` = the caret's bar) or after it; the caret moves
 * into it. Only the first bar can be a pickup, so one that gets a bar before it
 * becomes as long as the others: a Guitar Pro file would make it so.
 */
export function insertBarStep(score: Score, caret: Caret, where: 'before' | 'after'): ScoreStep {
	const at = where === 'before' ? caret.bar : caret.bar + 1;
	const column = blankColumn(score, caret.bar);
	const [opening] = score.masterBars;
	const pickup = at === 0 && opening.isAnacrusis;
	const like = score.masterBars[caret.bar];
	const rules = like.beamingRules;
	let undoTempo = () => {};
	return {
		apply() {
			insertColumns(score, at, [column]);
			if (pickup) opening.isAnacrusis = false;
			if (at === 0) undoTempo = moveOpeningTempo(opening, column.master);
		},
		revert() {
			undoTempo();
			if (pickup) opening.isAnacrusis = true;
			// alphaTab took them from it, as a bar before it said the same.
			like.beamingRules = rules;
			removeColumns(score, at, 1);
		},
		touches: { staves: allStaves(score), first: at, last: at - 1 },
		firstBar: Math.max(0, at - 1),
		caret: { ...caret, bar: at, beat: 0 }
	};
}

/** A change as it is at the start of a bar. */
function atBarStart(automation: alphaTab.model.Automation): alphaTab.model.Automation {
	return Object.assign(new alphaTab.model.Automation(), automation, { ratioPosition: 0 });
}

/** Gives the last tempo set in a deleted bar to the next bar, unless that one starts with its own. */
function handOverTempo(deleted: MasterBar, next: MasterBar): void {
	const last = deleted.tempoAutomations.at(-1);
	if (!last || next.tempoAutomations.some((each) => each.ratioPosition === 0)) return;
	next.tempoAutomations = [atBarStart(last), ...next.tempoAutomations];
}

/**
 * Lets an ending that started at a deleted bar start at the next one, which
 * belongs to it, unless the repeat ended with the deleted bar or another ending
 * or repeat starts at the next.
 */
function handOverEnding(before: MasterBar | undefined, deleted: MasterBar, next: MasterBar): void {
	const starts = deleted.alternateEndings !== (before?.alternateEndings ?? 0);
	if (!starts || deleted.isRepeatEnd || next.isRepeatStart || next.alternateEndings) return;
	next.alternateEndings = deleted.alternateEndings;
}

const sameMetre = (a: MasterBar, b: MasterBar) =>
	a.timeSignatureNumerator === b.timeSignatureNumerator &&
	a.timeSignatureDenominator === b.timeSignatureDenominator;

/**
 * Lets the first bar after a deleted one that is joined by the groups the file
 * set there carry them: the first of its metre, unless the file sets others
 * before it. Returns what puts that bar back.
 */
function handOverBeaming(deleted: MasterBar, after: readonly MasterBar[]): () => void {
	const rules = fileBeaming(deleted);
	const heir = after.find((bar) => fileBeaming(bar) || sameMetre(bar, deleted));
	if (!rules || !heir || fileBeaming(heir)) return () => {};
	const before = heir.beamingRules;
	heir.beamingRules = rules;
	return () => (heir.beamingRules = before);
}

/**
 * Gives a track's last instrument, volume and balance change in a deleted bar
 * (its bar in each staff) to the next bar, unless that one starts with its own.
 */
function handOverChanges(track: Track, deleted: Bar[], next: number): void {
	const firstBeats = track.staves.flatMap((staff) =>
		staff.bars[next].voices.flatMap((voice) => voice.beats.slice(0, 1))
	);
	const own = new Set(firstBeats.flatMap((beat) => beat.automations.map(({ type }) => type)));
	const changes = lastChanges(
		deleted.flatMap((bar) => bar.voices.flatMap((voice) => voice.beats))
	).filter(({ type }) => !own.has(type));
	firstBeats[0]?.automations.unshift(...changes.map(atBarStart));
}

const Pedal = alphaTab.model.SustainPedalMarkerType;

/** Whether the piano pedal is down when a bar ends (alphaTab marks the bars it is held through). */
const pedalDown = (bar: Bar | undefined) =>
	(bar?.sustainPedals.at(-1)?.pedalType ?? Pedal.Up) !== Pedal.Up;

/**
 * Leaves the pedal down or up at the start of the next bar as a deleted bar
 * left it: with the lift gone alphaTab would turn the next press into a hold,
 * and with the press gone nothing would be held.
 */
function handOverPedal(before: Bar | undefined, deleted: Bar, next: Bar): void {
	const down = pedalDown(deleted);
	if (down === pedalDown(before)) return;
	const [first, ...others] = next.sustainPedals;
	if (down && first?.ratioPosition === 0) {
		next.sustainPedals = others;
		// Lifted where the next bar starts: the press went with its bar.
		if (first.pedalType === Pedal.Up) return;
	}
	const mark = new alphaTab.model.SustainPedalMarker();
	mark.pedalType = down ? Pedal.Down : Pedal.Up;
	next.sustainPedals = [mark, ...next.sustainPedals];
}

/**
 * Deletes the caret's bar in every track; false for the only bar. What the bar
 * set for those after it (tempo, instrument, volume, balance, the pedal, how
 * notes are joined, the repeat, ending or section it started) goes to the bar
 * that takes its place, so the rest of the song goes on as before.
 */
export function deleteBarStep(score: Score, caret: Caret): ScoreStep | false {
	if (score.masterBars.length <= 1) return false;
	const at = caret.bar;
	const staves = allStaves(score);
	let removed: BarColumn[] = [];
	let undoNext = () => {};
	return {
		apply() {
			removed = removeColumns(score, at, 1);
			const next = score.masterBars[at];
			undoNext = () => {};
			if (!next) return;
			const [column] = removed;
			const { tempoAutomations, alternateEndings, section, isRepeatStart } = next;
			const pedals = staves.map((staff) => staff.bars[at].sustainPedals);
			const undoBeaming = handOverBeaming(column.master, score.masterBars.slice(at));
			undoNext = () => {
				undoBeaming();
				Object.assign(next, { tempoAutomations, alternateEndings, section, isRepeatStart });
				staves.forEach((staff, index) => (staff.bars[at].sustainPedals = pedals[index]));
			};
			handOverTempo(column.master, next);
			handOverEnding(score.masterBars[at - 1], column.master, next);
			next.section ??= column.master.section;
			// A repeat of that bar alone goes with it.
			if (column.master.isRepeatStart && !column.master.isRepeatEnd) next.isRepeatStart = true;
			for (const track of score.tracks) {
				const deleted = column.bars.filter((_, index) => staves[index].track === track);
				handOverChanges(track, deleted, at);
			}
			staves.forEach((staff, index) =>
				handOverPedal(staff.bars[at - 1], column.bars[index], staff.bars[at])
			);
		},
		revert() {
			undoNext();
			insertColumns(score, at, removed);
		},
		// The bar that takes its place gets the changes.
		touches: { staves, first: at, last: at + 1 },
		firstBar: Math.max(0, at - 1),
		caret: { ...caret, bar: Math.min(at, score.masterBars.length - 2), beat: 0 }
	};
}

// Time signature

const sameSignature = (a: MasterBar, b: MasterBar) =>
	sameMetre(a, b) && a.timeSignatureCommon === b.timeSignatureCommon;

/** Bar `at` and those after it up to the first that is not the `same`. */
function barsLike(
	score: Score,
	at: number,
	same: (a: MasterBar, b: MasterBar) => boolean
): MasterBar[] {
	const first = score.masterBars[at];
	const after = score.masterBars.slice(at + 1);
	const change = after.findIndex((bar) => !same(bar, first));
	return [first, ...(change < 0 ? after : after.slice(0, change))];
}

type BeamingRules = alphaTab.model.BeamingRules;

/** What the file says of joining a bar's notes, there or at a bar before it; undefined for nothing. */
export function beamingAt(masterBar: MasterBar | undefined): BeamingRules | undefined {
	let source = masterBar;
	while (source && !source.beamingRules) source = source.previousMasterBar ?? undefined;
	return source?.beamingRules;
}

/** How many eighths (or the metre's own notes, when those are shorter) each beam of a bar joins. */
function beamingOf({ numerator, denominator }: TimeSignature): BeamingRules {
	const value = Math.max(Duration.Eighth, denominator);
	const groups = beamGroups(numerator, denominator).map((ticks) => ticks / durationTicks(value));
	const rules = new alphaTab.model.BeamingRules();
	const sizes: number[] = [];
	for (let left = (numerator * value) / denominator; left > 0; left -= sizes.at(-1)!) {
		sizes.push(Math.min(left, groups[sizes.length % groups.length]));
	}
	rules.groups.set(value, sizes);
	return rules;
}

/**
 * Sets the time signature from bar `at` up to the next change of time
 * signature, as Guitar Pro does. The beats stay as they are; bars that no
 * longer add up are marked. Most files say how to join a bar's notes, and
 * alphaTab goes on with that in every bar after it, whatever its metre: then the
 * changed bars get the grouping of theirs, and the bar after them keeps its own.
 */
export function timeSignatureStep(
	score: Score,
	at: number,
	signature: TimeSignature
): ScoreStep | false {
	if (!validTimeSignature(signature)) return false;
	const first = score.masterBars[at];
	if (
		!first ||
		(first.timeSignatureNumerator === signature.numerator &&
			first.timeSignatureDenominator === signature.denominator &&
			!first.timeSignatureCommon)
	) {
		return false;
	}
	const bars = barsLike(score, at, sameSignature);
	const before = bars.map((bar) => ({
		numerator: bar.timeSignatureNumerator,
		denominator: bar.timeSignatureDenominator,
		common: bar.timeSignatureCommon,
		rules: bar.beamingRules
	}));
	const next = score.masterBars.at(at + bars.length);
	const rulesAfter = next?.beamingRules;
	const beamed = beamingAt(bars.at(-1)) !== undefined;
	return {
		apply() {
			if (beamed) {
				if (next && !rulesAfter) {
					next.beamingRules = new alphaTab.model.BeamingRules();
					next.beamingRules.groups = new Map(beamingAt(bars.at(-1))!.groups);
				}
				for (const bar of bars) bar.beamingRules = undefined;
				first.beamingRules = beamingOf(signature);
			}
			for (const bar of bars) {
				bar.timeSignatureNumerator = signature.numerator;
				bar.timeSignatureDenominator = signature.denominator;
				bar.timeSignatureCommon = false;
			}
		},
		revert() {
			bars.forEach((bar, index) => {
				bar.timeSignatureNumerator = before[index].numerator;
				bar.timeSignatureDenominator = before[index].denominator;
				bar.timeSignatureCommon = before[index].common;
				bar.beamingRules = before[index].rules;
			});
			if (next) next.beamingRules = rulesAfter;
		},
		firstBar: Math.max(0, at - 1)
	};
}

// Tempo

/** alphaTab's tempo reference: the BPM counts quarter notes. */
const QUARTER_REFERENCE = 2;

/** The tempo in effect at the end of bar `bar` (the score's opening tempo before any change). */
export function tempoAt(score: Score, bar: number): number {
	let tempo = score.tempo;
	for (let index = 0; index <= bar && index < score.masterBars.length; index++) {
		const automations = score.masterBars[index].tempoAutomations;
		if (automations.length > 0) tempo = automations[automations.length - 1].value;
	}
	return tempo;
}

/** The tempo at the start of bar `bar`. */
export function tempoAtStart(score: Score, bar: number): number {
	const own = score.masterBars[bar]?.tempoAutomations.find(
		(automation) => automation.ratioPosition === 0
	);
	if (own) return own.value;
	return bar === 0 ? score.tempo : tempoAt(score, bar - 1);
}

/**
 * Sets the tempo at the start of bar `at`. A tempo equal to the one already
 * in effect there removes the bar's own change (not on the first bar, which
 * holds the song's tempo).
 */
export function tempoStep(score: Score, at: number, bpm: number): ScoreStep | false {
	const masterBar = score.masterBars[at];
	if (!masterBar || !Number.isFinite(bpm)) return false;
	const tempo = Math.round(bpm);
	if (tempo < TEMPO_LIMITS.min || tempo > TEMPO_LIMITS.max) return false;
	const before = masterBar.tempoAutomations;
	const own = before.find((automation) => automation.ratioPosition === 0);
	if (own?.value === tempo) return false;
	const inherited = at === 0 ? null : tempoAt(score, at - 1);
	let after: alphaTab.model.Automation[];
	if (inherited === tempo) {
		if (!own) return false;
		after = before.filter((automation) => automation !== own);
	} else {
		const automation = alphaTab.model.Automation.buildTempoAutomation(
			false,
			0,
			tempo,
			QUARTER_REFERENCE
		);
		after = [automation, ...before.filter((each) => each !== own)];
	}
	return {
		apply() {
			masterBar.tempoAutomations = after;
		},
		revert() {
			masterBar.tempoAutomations = before;
		},
		firstBar: Math.max(0, at - 1)
	};
}

// Repeats

export const MAX_REPEAT_COUNT = 16;

/** Starts a repeated section at bar `at`, or removes the start there. */
export function repeatStartStep(score: Score, at: number): ScoreStep | false {
	const masterBar = score.masterBars[at];
	if (!masterBar) return false;
	const before = masterBar.isRepeatStart;
	return {
		apply() {
			masterBar.isRepeatStart = !before;
		},
		revert() {
			masterBar.isRepeatStart = before;
		},
		firstBar: Math.max(0, at - 1)
	};
}

/**
 * Ends a repeated section at bar `at`, played `count` times in all (Guitar
 * Pro's count); 0 removes the end.
 */
export function repeatEndStep(score: Score, at: number, count: number): ScoreStep | false {
	const masterBar = score.masterBars[at];
	if (!masterBar || !Number.isInteger(count)) return false;
	if (count !== 0 && (count < 2 || count > MAX_REPEAT_COUNT)) return false;
	const before = masterBar.repeatCount;
	if (before === count) return false;
	return {
		apply() {
			masterBar.repeatCount = count;
		},
		revert() {
			masterBar.repeatCount = before;
		},
		firstBar: Math.max(0, at - 1)
	};
}

// Alternate endings

/** The highest pass of a repeat an ending can be for (alphaTab's limit). */
export const MAX_ENDING = 8;

/** The passes of its repeat the ending that starts at a bar is for, from 1; none without one. */
function endingsOf(masterBar: MasterBar): number[] {
	const passes = Array.from({ length: MAX_ENDING }, (_, index) => index + 1);
	return passes.filter((pass) => masterBar.alternateEndings & (1 << (pass - 1)));
}

/**
 * Starts an ending at bar `at` that is played on the given passes of its
 * repeat only; no passes: no ending. The bars after it belong to it as well,
 * up to the next ending or the end of the repeat.
 */
export function endingsStep(
	score: Score,
	at: number,
	passes: readonly number[]
): ScoreStep | false {
	const masterBar = score.masterBars[at];
	if (!masterBar) return false;
	if (!passes.every((pass) => Number.isInteger(pass) && pass >= 1 && pass <= MAX_ENDING)) {
		return false;
	}
	const before = masterBar.alternateEndings;
	const after = passes.reduce((flags, pass) => flags | (1 << (pass - 1)), 0);
	if (before === after) return false;
	return {
		apply() {
			masterBar.alternateEndings = after;
		},
		revert() {
			masterBar.alternateEndings = before;
		},
		firstBar: Math.max(0, at - 1)
	};
}

// Triplet feel

const { TripletFeel } = alphaTab.model;

/** How pairs of short notes written alike can be played, and what the dialog calls it. */
export const TRIPLET_FEELS: readonly { feel: alphaTab.model.TripletFeel; label: string }[] = [
	{ feel: TripletFeel.NoTripletFeel, label: 'Straight, as written' },
	{ feel: TripletFeel.Triplet8th, label: 'Swung eighths (triplet feel)' },
	{ feel: TripletFeel.Triplet16th, label: 'Swung 16ths (triplet feel)' },
	{ feel: TripletFeel.Dotted8th, label: 'Dotted eighths (long, short)' },
	{ feel: TripletFeel.Dotted16th, label: 'Dotted 16ths (long, short)' },
	{ feel: TripletFeel.Scottish8th, label: 'Scottish eighths (short, long)' },
	{ feel: TripletFeel.Scottish16th, label: 'Scottish 16ths (short, long)' }
];

/** Sets the triplet feel from bar `at` up to the next change of feel. */
export function tripletFeelStep(
	score: Score,
	at: number,
	feel: alphaTab.model.TripletFeel
): ScoreStep | false {
	const before = score.masterBars[at]?.tripletFeel;
	if (before === undefined || before === feel) return false;
	const bars = barsLike(score, at, (a, b) => a.tripletFeel === b.tripletFeel);
	const set = (value: alphaTab.model.TripletFeel) => () => {
		for (const bar of bars) bar.tripletFeel = value;
	};
	return { apply: set(feel), revert: set(before), firstBar: Math.max(0, at - 1) };
}

/** What the page shows about the caret's bar. */
export interface BarInfo {
	numerator: number;
	denominator: number;
	/** The tempo at the bar's start. */
	tempo: number;
	/** Whether the bar has its own tempo change (always true for the first bar). */
	tempoChange: boolean;
	repeatStart: boolean;
	/** How often the repeat ending here plays; 0 when none ends here. */
	repeatCount: number;
	/** The passes of its repeat the ending that starts here is for, from 1; empty when none does. */
	endings: number[];
	feel: alphaTab.model.TripletFeel;
	/** The name of the section that starts here; '' when none does. */
	section: string;
}

export function barInfo(score: Score, bar: number): BarInfo {
	const masterBar = score.masterBars[bar];
	return {
		numerator: masterBar.timeSignatureNumerator,
		denominator: masterBar.timeSignatureDenominator,
		tempo: tempoAtStart(score, bar),
		tempoChange:
			bar === 0 || masterBar.tempoAutomations.some((automation) => automation.ratioPosition === 0),
		repeatStart: masterBar.isRepeatStart,
		repeatCount: masterBar.repeatCount,
		endings: endingsOf(masterBar),
		feel: masterBar.tripletFeel,
		section: sectionName(masterBar)
	};
}
