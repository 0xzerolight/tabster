// The chords view: a song's chords in order, bars grouped into lines, with
// the section names and lyrics the file has. The chords are the file's own
// names when it has any, detected from the notes otherwise (chords.ts).

import type * as alphaTab from '@coderline/alphatab';
import { chordChanges, detectChords, storedChords, type ChordMark } from './chords';

/** Bars on a line of the sheet (a section always starts a new line). */
export const BARS_PER_LINE = 4;

export interface SheetBar {
	/** The master bar, from 0. */
	bar: number;
	/** The chords that start in the bar, in order; empty while the last one goes on. */
	chords: string[];
	/** The bar's lyrics, its syllables joined by spaces. */
	lyrics: string;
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

/** The first line of lyrics of each bar, from the first track that has lyrics. */
function barLyrics(score: alphaTab.model.Score): string[] {
	for (const track of score.tracks) {
		for (const staff of track.staves) {
			const lyrics = staff.bars.map((bar) =>
				(bar.voices[0]?.beats ?? [])
					.map((beat) => beat.lyrics?.[0]?.trim() ?? '')
					.filter(Boolean)
					.join(' ')
			);
			if (lyrics.some(Boolean)) return lyrics;
		}
	}
	return [];
}

export function chordSheet(score: alphaTab.model.Score): ChordSheet {
	const stored = storedChords(score);
	const marks: ChordMark[] = chordChanges(stored.length ? stored : detectChords(score));
	const lyrics = barLyrics(score);
	const lines: SheetLine[] = [];
	let line: SheetLine | null = null;
	for (const masterBar of score.masterBars) {
		const section = masterBar.section?.text.trim() || masterBar.section?.marker.trim() || null;
		if (!line || section || line.bars.length === BARS_PER_LINE) {
			line = { section, bars: [] };
			lines.push(line);
		}
		line.bars.push({
			bar: masterBar.index,
			chords: marks.filter((mark) => mark.bar === masterBar.index).map((mark) => mark.name),
			lyrics: lyrics[masterBar.index] ?? ''
		});
	}
	return { lines, detected: stored.length === 0, empty: marks.length === 0 };
}
