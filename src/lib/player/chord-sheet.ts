// The chords view: a song's chords in order, bars grouped into lines, with
// the section names and lyrics the file has. The chords are the file's own
// names, and those detected from the notes where it writes none (chords.ts).
// The bars come once each, as in the tab, with its repeats, endings and jumps
// marked on them.

import * as alphaTab from '@coderline/alphatab';
import type { ChordShape } from './chord-shapes';
import {
	chordChanges,
	chordKeys,
	detectChords,
	mergeChords,
	storedChords,
	transposeChord
} from './chords';
import { lyricLines, lyricStaff, sungIn, type Syllable } from './lyrics';

/** Bars on a line of the sheet (a section always starts a new line). */
export const BARS_PER_LINE = 4;

export interface SheetChord {
	/** As it sounds; `playedName` is what it is played as with a capo. */
	name: string;
	/** The key it sounds in, which spells it when a capo moves it (chords.ts). */
	key: number;
}

/** A stretch of a bar: a chord and the words sung from it on, up to the next one. */
export interface SheetPiece {
	/** The chord over the first of the words; null where the words start before one, or after it. */
	chord: SheetChord | null;
	/** The words of each verse sung on the bar's line of the sheet; empty where a verse is silent. */
	words: string[];
}

export interface SheetBar {
	/** The master bar, from 0. */
	bar: number;
	/**
	 * The bar's chords and words, in order; without a chord while the last one
	 * goes on, but for the first bar of a section, which has it again.
	 */
	pieces: SheetPiece[];
	/** Whether a repeat starts here. */
	repeatStart: boolean;
	/** How often a repeat that ends here is played; 0 when none does. */
	plays: number;
	/** The passes an ending that starts here is for ("1. 2."); empty when none does. */
	ending: string;
	/** What the bar's start is marked as, for jumps to it ("Segno", "Coda"). */
	signs: string[];
	/** Where to go, or to stop, at the bar's end ("D.S. al Coda", "Fine"). */
	jumps: string[];
}

export interface SheetLine {
	/** The section starting on this line ("Verse"), if one does. */
	section: string | null;
	/** Whether any bar on the line has words. */
	sung: boolean;
	bars: SheetBar[];
}

export interface ChordSheet {
	lines: SheetLine[];
	/** Whether the file names chords itself. */
	named: boolean;
	/** Whether any of the chords shown was detected. */
	detected: boolean;
	/** The capo above which the file writes its chords, to start at; 0 for none. */
	capo: number;
	/** Whether the song has any chord at all. */
	empty: boolean;
}

const { Direction } = alphaTab.model;

/** The marks jumps go to, and the jumps, in the words alphaTab writes over the staff. */
const SIGNS: readonly [alphaTab.model.Direction, string][] = [
	[Direction.TargetSegno, 'Segno'],
	[Direction.TargetSegnoSegno, 'Double Segno'],
	[Direction.TargetCoda, 'Coda'],
	[Direction.TargetDoubleCoda, 'Double Coda']
];
const JUMPS: readonly [alphaTab.model.Direction, string][] = [
	[Direction.JumpDaCoda, 'To Coda'],
	[Direction.JumpDaDoubleCoda, 'To Double Coda'],
	[Direction.JumpDaCapo, 'D.C.'],
	[Direction.JumpDaCapoAlCoda, 'D.C. al Coda'],
	[Direction.JumpDaCapoAlDoubleCoda, 'D.C. al Double Coda'],
	[Direction.JumpDaCapoAlFine, 'D.C. al Fine'],
	[Direction.JumpDalSegno, 'D.S.'],
	[Direction.JumpDalSegnoAlCoda, 'D.S. al Coda'],
	[Direction.JumpDalSegnoAlDoubleCoda, 'D.S. al Double Coda'],
	[Direction.JumpDalSegnoAlFine, 'D.S. al Fine'],
	[Direction.JumpDalSegnoSegno, 'D.S.S.'],
	[Direction.JumpDalSegnoSegnoAlCoda, 'D.S.S. al Coda'],
	[Direction.JumpDalSegnoSegnoAlDoubleCoda, 'D.S.S. al Double Coda'],
	[Direction.JumpDalSegnoSegnoAlFine, 'D.S.S. al Fine'],
	[Direction.TargetFine, 'Fine']
];

type BarMarks = Pick<SheetBar, 'repeatStart' | 'plays' | 'ending' | 'signs' | 'jumps'>;

/** The bar's repeats, endings and jumps. An ending over several bars is named on its first. */
function barMarks(bar: alphaTab.model.MasterBar): BarMarks {
	const endings = bar.alternateEndings;
	const passes = Array.from({ length: 32 }, (_, pass) => pass).filter(
		(pass) => endings & (1 << pass)
	);
	const words = (of: typeof SIGNS) =>
		of.filter(([direction]) => bar.directions?.has(direction)).map(([, word]) => word);
	return {
		repeatStart: bar.isRepeatStart,
		plays: bar.repeatCount,
		ending:
			endings === bar.previousMasterBar?.alternateEndings && !bar.isRepeatStart
				? ''
				: passes.map((pass) => `${pass + 1}.`).join(' '),
		signs: words(SIGNS),
		jumps: words(JUMPS)
	};
}

/** Every verse's syllables in each bar, from the first track that has lyrics. */
function barLyrics(score: alphaTab.model.Score): Syllable[][][] {
	const staff = lyricStaff(score, 0);
	if (!staff) return [];
	const verses = lyricLines(staff);
	return staff.bars.map((bar) => verses.map((verse) => sungIn(bar, verse)));
}

/**
 * Syllables as text: a hyphen joins one to the next. The last one keeps its
 * hyphen, where a chord or a bar line comes between it and the rest of its word.
 */
function joined(syllables: readonly Syllable[]): string {
	return syllables.reduce((words, { text }) => {
		if (!words) return text;
		// A hyphen alone holds the syllable before it.
		if (/^-+$/.test(text)) return `${words.replace(/-+$/, '')}-`;
		return words.endsWith('-') ? words.replace(/-+$/, '') + text : `${words} ${text}`;
	}, '');
}

/** The chords (in order) over the syllables of each verse. */
function barPieces(
	chords: readonly { start: number; chord: SheetChord }[],
	verses: readonly Syllable[][]
): SheetPiece[] {
	const pieces: SheetPiece[] = [];
	const sungFrom = (from: number, to: number) =>
		verses.map((verse) => verse.filter(({ tick }) => tick >= from && tick < to));
	const add = (chord: SheetChord | null, sung: readonly Syllable[][]) =>
		pieces.push({ chord, words: sung.map(joined) });
	const before = sungFrom(0, chords[0]?.start ?? Infinity);
	if (!chords.length || before.some((verse) => verse.length)) add(null, before);
	chords.forEach(({ start, chord }, index) => {
		const sung = sungFrom(start, chords[index + 1]?.start ?? Infinity);
		const heads = sung.flatMap((verse) => verse.slice(0, 1));
		if (!heads.length || heads.some(({ tick }) => tick === start)) return add(chord, sung);
		// The words come in after the chord: it stands before them.
		add(
			chord,
			sung.map(() => [])
		);
		add(null, sung);
	});
	return pieces;
}

export function chordSheet(score: alphaTab.model.Score): ChordSheet {
	const stored = storedChords(score);
	const sounding = mergeChords(detectChords(score), stored);
	const changes = chordChanges(sounding);
	const keys = chordKeys(score, sounding, stored);
	const lyrics = barLyrics(score);

	/** The chords to name in a bar, and when they start. */
	const barChords = (bar: number, startsSection: boolean) => {
		const named = changes
			.filter((mark) => mark.bar === bar)
			.map(({ start, name }) => ({ start, chord: { name, key: keys[bar] } }));
		if (!startsSection || named[0]?.start === 0) return named;
		// A section starts with the chord that still sounds, for a reader who starts
		// there. A file writes a chord's name where it begins; detection names every
		// bar the chord sounds in.
		const going = changes.findLast((mark) => mark.bar < bar);
		const sounds = sounding.some((mark) => mark.bar === bar && mark.start === 0);
		if (going && (sounds || !going.detected))
			named.unshift({ start: 0, chord: { name: going.name, key: keys[bar] } });
		return named;
	};

	const rows: { section: string | null; bars: alphaTab.model.MasterBar[] }[] = [];
	for (const masterBar of score.masterBars) {
		const section = masterBar.section?.text.trim() || masterBar.section?.marker.trim() || null;
		const row = rows.at(-1);
		if (!row || section || row.bars.length === BARS_PER_LINE)
			rows.push({ section, bars: [masterBar] });
		else row.bars.push(masterBar);
	}
	const lines = rows.map(({ section, bars }): SheetLine => {
		const sung = (lyrics[0] ?? [])
			.map((_, verse) => verse)
			.filter((verse) => bars.some(({ index }) => lyrics[index][verse].length));
		return {
			section,
			sung: sung.length > 0,
			bars: bars.map((masterBar, index) => ({
				bar: masterBar.index,
				pieces: barPieces(
					barChords(masterBar.index, section !== null && index === 0),
					sung.map((verse) => lyrics[masterBar.index][verse])
				),
				...barMarks(masterBar)
			}))
		};
	});
	return {
		lines,
		named: stored.length > 0,
		// A capo on the twelfth fret changes no name.
		capo: (stored[0]?.capo ?? 0) % 12,
		detected: changes.some((mark) => mark.detected),
		empty: sounding.length === 0
	};
}

/** The name of the shape a chord is played as above a capo on a fret (0: none). */
export function playedName(chord: SheetChord, capo: number): string {
	return transposeChord(chord.name, -capo, chord.key);
}

/** The diagrams of the sheet's chords, each once, in the order they first come. */
export function sheetDiagrams(
	sheet: ChordSheet,
	capo: number,
	shapeOf: (name: string) => ChordShape | null
): { name: string; shape: ChordShape }[] {
	const names = new Set(
		sheet.lines.flatMap(({ bars }) =>
			bars.flatMap(({ pieces }) =>
				pieces.flatMap(({ chord }) => (chord ? playedName(chord, capo) : []))
			)
		)
	);
	return [...names].flatMap((name) => {
		const shape = shapeOf(name);
		return shape ? [{ name, shape }] : [];
	});
}
