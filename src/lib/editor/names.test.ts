import { describe, expect, it } from 'vitest';
import { chordSheet } from '#lib/player/chord-sheet.js';
import { suggestedChords, trackChords } from '#lib/player/chords.js';
import { chordName, lyricsOf, sectionName, wordsLeft } from './names';
import { describeScore, editorFor, guitarTex, saved, serialised } from './testing';
import type { Editor } from './editor';
import { barFill, type Score } from './model';

const sections = (score: Score) => score.masterBars.map(sectionName);

/** Each bar's chord names, a beat without one as "-". */
const chords = (score: Score, track = 0) =>
	score.tracks[track].staves[0].bars.map((bar) =>
		bar.voices[0].beats.map((beat) => chordName(beat) || '-').join(' ')
	);

/** Each bar's words on a line of the lyrics, a beat without one as "-". */
const words = (score: Score, line = 0) =>
	score.tracks[0].staves[0].bars.map((bar) =>
		bar.voices[0].beats.map((beat) => beat.lyrics?.[line]?.trim() || '-').join(' ')
	);

/** Undoes everything, then does it again: the score is as it was each time. */
function thereAndBack(editor: Editor, before: string) {
	const after = serialised(editor.score);
	while (editor.undo());
	expect(serialised(editor.score)).toBe(before);
	while (editor.redo());
	expect(serialised(editor.score)).toBe(after);
}

describe('section names', () => {
	it('are set, changed and taken off, and saved', () => {
		const editor = editorFor(guitarTex('3.1 | 5.1 | 7.1'));
		const before = serialised(editor.score);
		editor.caret = { ...editor.caret, bar: 1 };
		editor.setSection('  Verse   1 ');
		expect(sections(editor.score)).toEqual(['', 'Verse 1', '']);
		editor.setSection('Chorus & "Solo" <2>');
		expect(sections(editor.score)).toEqual(['', 'Chorus & "Solo" <2>', '']);
		expect(sections(saved(editor.score))).toEqual(['', 'Chorus & "Solo" <2>', '']);
		expect(editor.setSection('Chorus & "Solo" <2>')).toBeNull();
		thereAndBack(editor, before);
		editor.setSection(' ');
		expect(sections(editor.score)).toEqual(['', '', '']);
		expect(editor.score.masterBars[1].section).toBeNull();
		expect(editor.setSection('')).toBeNull();
	});

	it('keep the letter Guitar Pro puts beside a name', () => {
		const editor = editorFor(guitarTex('\\section "A" "Verse" 3.1 | \\section "B" 5.1'));
		editor.setSection('Chorus');
		expect(editor.score.masterBars[0].section).toMatchObject({ marker: 'A', text: 'Chorus' });
	});

	it('head the lines of the chords view', () => {
		const editor = editorFor(guitarTex('3.1 | 5.1 | 7.1'));
		editor.caret = { ...editor.caret, bar: 1 };
		editor.setSection('Bridge');
		expect(chordSheet(editor.score).lines.map(({ section }) => section)).toEqual([null, 'Bridge']);
	});
});

describe('chord names', () => {
	const TEX = guitarTex(':4 3.1 5.1 7.1 8.1 | 3.1 5.1 7.1 8.1');

	it('are set, changed and taken off, and saved', () => {
		const editor = editorFor(TEX);
		const before = serialised(editor.score);
		editor.setChord('Am7');
		editor.caret = { ...editor.caret, bar: 1, beat: 2 };
		editor.setChord(' F#m7b5/C# ');
		expect(chords(editor.score)).toEqual(['Am7 - - -', '- - F#m7b5/C# -']);
		editor.setChord('N.C. & "<x>"');
		expect(chords(editor.score)).toEqual(['Am7 - - -', '- - N.C. & "<x>" -']);
		expect(chords(saved(editor.score))).toEqual(['Am7 - - -', '- - N.C. & "<x>" -']);
		expect(editor.setChord('N.C. & "<x>"')).toBeNull();
		editor.setChord('');
		expect(chords(editor.score)).toEqual(['Am7 - - -', '- - - -']);
		expect(editor.setChord('')).toBeNull();
		thereAndBack(editor, before);
	});

	it('use the chord of that name the track has, with its diagram', () => {
		const editor = editorFor(
			guitarTex('\\chord ("C" 0 1 0 2 3 -1) :2 (3.5 2.4){ch "C"} 5.1 | 3.1', '')
		);
		const [[id, shape]] = [...editor.score.tracks[0].staves[0].chords!];
		editor.caret = { ...editor.caret, beat: 1 };
		editor.setChord('C');
		const beat = editor.score.tracks[0].staves[0].bars[0].voices[0].beats[1];
		expect(beat.chordId).toBe(id);
		expect(beat.chord).toBe(shape);
		// A name without a shape gets no diagram.
		editor.setChord('Cadd9');
		expect(beat.chord).toMatchObject({ showDiagram: false, strings: Array(6).fill(-1) });
	});

	it('make an empty bar a bar of rest, which is saved', () => {
		const editor = editorFor(guitarTex('\\ts 3 4 :2 3.1{d} | 5.1{d}'));
		editor.insertBar('after');
		expect(describeScore(editor.score)).toBe('2d:3.1 | 1:e | 2d:5.1');
		editor.setChord('G');
		expect(chords(saved(editor.score))).toEqual(['-', 'G', '-']);
		expect(describeScore(editor.score)).toBe('2d:3.1 | 1:r | 2d:5.1');
		expect(barFill(editor.score.tracks[0].staves[0].bars[1])).toBe('full');
		editor.undo();
		expect(describeScore(editor.score)).toBe('2d:3.1 | 1:e | 2d:5.1');
	});

	it('take the place of the detected one in their bar and win in the chords view', () => {
		const editor = editorFor(guitarTex(':1 (0.6 2.5 2.4 1.3) | (0.5 2.4 2.3 1.2)'));
		editor.setChord('E(open)');
		const detected = [
			{ bar: 0, start: 0, name: 'E' },
			{ bar: 1, start: 0, name: 'Am' }
		];
		const own = trackChords(editor.score.tracks[0]);
		expect(suggestedChords(detected, own).map(({ name }) => name)).toEqual(['Am']);
		const sheet = chordSheet(editor.score);
		expect(sheet).toMatchObject({ named: true, detected: true });
		expect(sheet.lines[0].bars.map(({ pieces }) => pieces[0].chord?.name)).toEqual([
			'E(open)',
			'Am'
		]);
	});

	it('go along when bars are pasted into another track', () => {
		const editor = editorFor(`${TEX}
\\track "Bass" { instrument electricbassfinger } \\staff { tabs } \\tuning (G2 D2 A1 E1) :1 3.1 | 5.1`);
		editor.setChord('Am7');
		editor.copyBars(null);
		editor.setTrack(1);
		const before = serialised(editor.score);
		editor.pasteBars();
		expect(chords(editor.score, 1)).toEqual(['Am7 - - -', '-']);
		expect(chords(saved(editor.score), 1)).toEqual(['Am7 - - -', '-']);
		editor.undo();
		expect(serialised(editor.score)).toBe(before);
	});
});

describe('lyrics', () => {
	const TEX = guitarTex(':4 3.1 5.1 r 7.1 | 3.1 5.1 7.1 8.1 | :2 3.1 5.1');

	it('go one syllable to a note from the start bar, and are saved', () => {
		const editor = editorFor(TEX);
		const before = serialised(editor.score);
		editor.setLyrics([
			{ text: 'Hel-lo my+old _ friend & "so" <on>', startBar: 0 },
			{ text: 'La la', startBar: 1 }
		]);
		const lines = [
			['Hel- lo - my old', '- friend & "so"', '<on> -'],
			['- - - -', 'La la - -', '- -']
		];
		expect(words(editor.score)).toEqual(lines[0]);
		expect(words(editor.score, 1)).toEqual(lines[1]);
		const again = saved(editor.score);
		expect([words(again), words(again, 1)]).toEqual(lines);
		thereAndBack(editor, before);
	});

	it('are read back as the text they were typed as', () => {
		const editor = editorFor(TEX);
		const lines = [
			{ text: 'my+old _ friend hel-lo- _ - on-', startBar: 0 },
			{ text: '', startBar: 0 },
			{ text: 'La la', startBar: 1 }
		];
		editor.setLyrics(lines);
		const staff = editor.score.tracks[0].staves[0];
		expect(lyricsOf(staff)).toEqual(lines);
		expect(lyricsOf(saved(editor.score).tracks[0].staves[0])).toEqual(lines);
		expect(editor.setLyrics(lyricsOf(staff))).toBeNull();
	});

	it('change one line and leave the others, and go when emptied', () => {
		const editor = editorFor(TEX);
		editor.setLyrics([
			{ text: 'one two', startBar: 0 },
			{ text: 'uno dos', startBar: 0 }
		]);
		editor.setLyrics([
			{ text: 'one two', startBar: 0 },
			{ text: 'dos', startBar: 2 }
		]);
		expect(words(editor.score)).toEqual(['one two - -', '- - - -', '- -']);
		expect(words(editor.score, 1)).toEqual(['- - - -', '- - - -', 'dos -']);
		editor.setLyrics([{ text: '', startBar: 0 }]);
		expect(lyricsOf(editor.score.tracks[0].staves[0])).toEqual([
			{ text: '', startBar: 0 },
			{ text: 'dos', startBar: 2 }
		]);
		editor.setLyrics([
			{ text: '', startBar: 0 },
			{ text: '', startBar: 2 }
		]);
		const { beats } = editor.score.tracks[0].staves[0].bars[2].voices[0];
		expect(beats.map((beat) => beat.lyrics)).toEqual([null, null]);
	});

	it('keep words the text cannot say while their line is left as it is', () => {
		const editor = editorFor(TEX);
		const staff = editor.score.tracks[0].staves[0];
		staff.bars[0].voices[0].beats[0].lyrics = ["rock-'n'-roll"];
		const [line] = lyricsOf(staff);
		editor.setLyrics([line, { text: 'yeah', startBar: 1 }]);
		expect(words(editor.score)[0]).toBe("rock-'n'-roll - - -");
		expect(words(editor.score, 1)[1]).toBe('yeah - - -');
	});

	it('take a line break for a space and count the words that find no note', () => {
		const editor = editorFor(TEX);
		const staff = editor.score.tracks[0].staves[0];
		const line = { text: 'one two \n three\n\nfour five', startBar: 2 };
		expect(wordsLeft(staff, line)).toBe(3);
		expect(wordsLeft(staff, { ...line, startBar: 0 })).toBe(0);
		editor.setLyrics([line]);
		expect(words(editor.score)).toEqual(['- - - -', '- - - -', 'one two']);
	});

	it('stand under the chords in the chords view', () => {
		const editor = editorFor(TEX);
		editor.setChord('G');
		editor.setLyrics([{ text: 'Hel-lo my friend', startBar: 0 }]);
		const [{ bars }] = chordSheet(editor.score).lines;
		expect(bars[0].pieces).toMatchObject([{ chord: { name: 'G' }, words: ['Hello my'] }]);
	});
});
