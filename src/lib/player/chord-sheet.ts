// The chords view: a song's chords in order, bars grouped into lines, with
// the section names and lyrics the file has. The chords are the file's own
// names when it has any, detected from the notes otherwise (chords.ts).

import type * as alphaTab from '@coderline/alphatab';
import { chordChanges, chordKeys, detectChords, storedChords } from './chords';
import { lyricLines, lyricStaff, sungIn } from './lyrics';

/** Bars on a line of the sheet (a section always starts a new line). */
export const BARS_PER_LINE = 4;

export interface SheetChord {
	name: string;
	/** The key it sounds in, which spells it when a capo moves it (chords.ts). */
	key: number;
}

export interface SheetBar {
	/** The master bar, from 0. */
	bar: number;
	/**
	 * The chords that start in the bar, in order; empty while the last one goes
	 * on, but for the first bar of a section, which has it again.
	 */
	chords: SheetChord[];
	/**
	 * The bar's lyrics, its syllables joined by spaces: one text for each verse
	 * sung on the bar's line of the sheet, empty where that verse is silent.
	 */
	lyrics: string[];
}

export interface SheetLine {
	/** The section starting on this line ("Verse"), if one does. */
	section: string | null;
	bars: SheetBar[];
}

export interface ChordSheet {
	lines: SheetLine[];
	/** Whether the chords were detected (the file names none). */
	detected: boolean;
	/** Whether the song has any chord at all. */
	empty: boolean;
}

/** Every verse in each bar, from the first track that has lyrics. */
function barLyrics(score: alphaTab.model.Score): string[][] {
	const staff = lyricStaff(score, 0);
	if (!staff) return [];
	const verses = lyricLines(staff);
	return staff.bars.map((bar) =>
		verses.map((verse) =>
			sungIn(bar, verse)
				.map((syllable) => syllable.text)
				.join(' ')
		)
	);
}

export function chordSheet(score: alphaTab.model.Score): ChordSheet {
	const stored = storedChords(score);
	const sounding = stored.length ? stored : detectChords(score);
	const changes = new Set(chordChanges(sounding));
	const keys = chordKeys(score, sounding);
	const lyrics = barLyrics(score);
	const lines: SheetLine[] = [];
	let line: SheetLine | null = null;
	for (const masterBar of score.masterBars) {
		const section = masterBar.section?.text.trim() || masterBar.section?.marker.trim() || null;
		if (!line || section || line.bars.length === BARS_PER_LINE) {
			line = { section, bars: [] };
			lines.push(line);
		}
		const bar = masterBar.index;
		const own = sounding.filter((mark) => mark.bar === bar);
		const marks = own.filter((mark) => changes.has(mark));
		// A section starts with the chord that still sounds, for a reader who starts
		// there. A file writes a chord's name where it begins; detection names every
		// bar the chord sounds in.
		if (section && marks[0]?.start !== 0) {
			const going = stored.length
				? sounding.findLast((mark) => mark.bar < bar || (mark.bar === bar && mark.start === 0))
				: own.find((mark) => mark.start === 0);
			if (going) marks.unshift(going);
		}
		line.bars.push({
			bar,
			chords: marks.map((mark) => ({ name: mark.name, key: keys[bar] })),
			lyrics: lyrics[bar] ?? []
		});
	}
	for (const { bars } of lines) {
		const sung = (_: string, verse: number) => bars.some((bar) => bar.lyrics[verse]);
		const kept = bars.map((bar) => bar.lyrics.filter(sung));
		bars.forEach((bar, index) => (bar.lyrics = kept[index]));
	}
	return { lines, detected: stored.length === 0, empty: sounding.length === 0 };
}
