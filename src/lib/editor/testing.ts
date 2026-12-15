// Helpers for the editor's unit tests: scores from alphaTex and a compact
// description of a bar's first voice to compare against.

import * as alphaTab from '@coderline/alphatab';
import { Editor } from './editor';
import type { Beat, Score, Staff } from './model';

/** Six-string guitar in standard tuning, then the given bars (alphaTex, "|" between bars). */
export function guitarTex(bars: string, extra = ''): string {
	return `\\title "Test" \\tempo 120 ${extra}
\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
${bars}`;
}

export function loadTex(tex: string): Score {
	return alphaTab.importer.ScoreLoader.loadAlphaTex(tex, new alphaTab.Settings());
}

export function editorFor(tex: string, track = 0): Editor {
	return new Editor(loadTex(tex), new alphaTab.Settings(), track);
}

/**
 * A beat as text: duration (with "d" for a dot, "t" for a triplet), then its
 * notes as alphaTex writes them (fret.string, string 1 the highest), "-" before
 * a tied note, or "r" for a rest and "e" for an empty beat: "4:3.1 5.2", "8d:r".
 */
export function describeBeat(beat: Beat): string {
	const count = beat.voice.bar.staff.tuning.length;
	const length = `${beat.duration}${beat.dots ? 'd' : ''}${beat.hasTuplet ? 't' : ''}`;
	if (beat.isEmpty) return `${length}:e`;
	if (beat.notes.length === 0) return `${length}:r`;
	const notes = [...beat.notes]
		.sort((a, b) => b.string - a.string)
		.map((note) => `${note.isTieDestination ? '-' : ''}${note.fret}.${count - note.string + 1}`);
	return `${length}:${notes.join(' ')}`;
}

/** Each bar's first voice: its beats described, space-joined with " | " between bars. */
export function describeStaff(staff: Staff): string {
	return staff.bars.map((bar) => bar.voices[0].beats.map(describeBeat).join(', ')).join(' | ');
}

export function describeScore(score: Score, track = 0): string {
	return describeStaff(score.tracks[track].staves[0]);
}
