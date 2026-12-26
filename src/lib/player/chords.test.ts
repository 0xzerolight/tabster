import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import {
	chordChanges,
	chordKeys,
	detectChords,
	nameChord,
	storedChords,
	suggestedChords,
	trackChords,
	transposeChord,
	type ChordMark
} from './chords';

const load = (tex: string) => alphaTab.importer.ScoreLoader.loadAlphaTex(tex);

/** A guitar in standard tuning playing the bars given (alphaTex: fret.string, string 1 the highest). */
const guitar = (bars: string, ts = '4 4') =>
	load(`\\ts (${ts})
\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
${bars}`);

/** The chord of each bar (or half bar), as "bar:name" with bars from 1 and ".5" for a second half. */
const named = (marks: ChordMark[], score: alphaTab.model.Score) =>
	marks.map((mark) => {
		const half =
			mark.start > 0 && mark.start * 2 === score.masterBars[mark.bar].calculateDuration();
		return `${mark.bar + 1}${half ? '.5' : ''}:${mark.name}`;
	});

const detect = (score: alphaTab.model.Score) => named(detectChords(score), score);

/** The notes of a chord as alphaTex reads them, the bass an octave below. */
function midiNotes(name: string): string[] {
	const [, root, suffix, bass] = /^([A-G][#b]?)([^/]*)(?:\/(.*))?$/.exec(name)!;
	const steps: Record<string, number[]> = {
		'': [0, 4, 7],
		m: [0, 3, 7],
		dim: [0, 3, 6],
		'5': [0, 7],
		'7': [0, 4, 7, 10]
	};
	const letters: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
	const pitch = (note: string) =>
		letters[note[0]] + (note[1] === '#' ? 1 : note[1] === 'b' ? -1 : 0);
	const notes = steps[suffix].map((step) => 60 + pitch(root) + step);
	if (bass) notes.unshift(48 + pitch(bass));
	const flats = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
	return notes.map((midi) => `${flats[midi % 12]}${Math.floor(midi / 12) - 1}`);
}

const OPEN = {
	E: '(0.6 2.5 2.4 1.3 0.2 0.1)',
	Am: '(0.5 2.4 2.3 1.2 0.1)',
	C: '(3.5 2.4 0.3 1.2 0.1)',
	G: '(3.6 2.5 0.4 0.3 0.2 3.1)',
	D: '(0.4 2.3 3.2 2.1)',
	Em: '(0.6 2.5 2.4 0.3 0.2 0.1)',
	E5: '(0.6 2.5)',
	A5: '(0.5 2.4 2.3)',
	G7: '(3.6 2.5 0.4 0.3 0.2 1.1)',
	D7: '(0.4 2.3 1.2 2.1)',
	Cmaj7: '(3.5 2.4 0.3 0.2 0.1)',
	Am7: '(0.5 2.4 0.3 1.2 0.1)',
	Dsus4: '(0.4 2.3 3.2 3.1)',
	Dsus2: '(0.4 2.3 3.2 0.1)',
	'D/F#': '(2.6 0.4 2.3 3.2 2.1)',
	'C/G': '(3.6 3.5 2.4 0.3 1.2 0.1)'
};

describe('detectChords', () => {
	it.each(Object.entries(OPEN))('names an open %s chord', (name, shape) => {
		expect(detect(guitar(`:1 ${shape} |`))).toEqual([`1:${name}`]);
	});

	it('names a chord strummed in rhythm, and one per half bar when it changes', () => {
		const score = guitar(`:4 ${OPEN.G} ${OPEN.G} :8 ${OPEN.G} ${OPEN.G} :4 ${OPEN.G} |
			:2 ${OPEN.C} ${OPEN.D} |
			:2 ${OPEN.Em} ${OPEN.Em} |`);
		expect(detect(score)).toEqual(['1:G', '2:C', '2.5:D', '3:Em']);
	});

	it('finds the chord under a melody and across tracks', () => {
		// The chord on one track, the bass on another, the melody with passing notes on a third.
		const score = load(`\\ts (4 4)
\\track "Rhythm" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
:1 (0.4 2.3 3.2 2.1) | :1 (3.5 2.4 0.3 1.2 0.1) |
\\track "Lead" { instrument overdrivenguitar }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
:4 2.1 3.1 2.1 0.1 | :2 0.1 :8 1.1 3.1 1.1 0.1 |
\\track "Bass" { instrument electricbassfinger }
\\staff { tabs }
\\tuning (G2 D2 A1 E1)
:1 2.4 | :1 3.3 |`);
		// D with F# in the bass (the bass's F#1), then C with its melody's passing D.
		expect(detect(score)).toEqual(['1:D/F#', '2:C']);
	});

	it('has no chord for a melody alone, octaves or rests', () => {
		expect(detect(guitar(':4 0.1 1.1 3.1 1.1 | :2 (0.6 2.4) (0.6 0.1) | :1 r |'))).toEqual([]);
	});

	it('names a chord over a bass note outside it', () => {
		// C over the open D string; G over the open A string.
		expect(detect(guitar(':1 (0.4 0.3 1.2 0.1) | :1 (0.5 0.3 0.2 3.2) |'))).toEqual([
			'1:C/D',
			'2:G/A'
		]);
	});

	/** A guitar holding a chord all bar, over a bass track (alphaTex, string 4 = E1). */
	const overBass = (chord: string, bass: string) =>
		load(`\\ts (4 4)
\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
:1 ${chord} |
\\track "Bass" { instrument electricbassfinger }
\\staff { tabs }
\\tuning (G2 D2 A1 E1)
${bass} |`);

	it('keeps a slash chord over a bass note that is held, starts the stretch or comes back', () => {
		// E1 held for the second half; for its last quarter; short on the beat; off the beat, twice.
		expect(detect(overBass(OPEN.C, ':2 3.3 0.4'))).toEqual(['1:C', '1.5:C/E']);
		expect(detect(overBass(OPEN.C, ':2 3.3 :4 3.3 0.4'))).toEqual(['1:C', '1.5:C/E']);
		expect(detect(overBass(OPEN.C, ':2 3.3 :8 0.4 r r r'))).toEqual(['1:C', '1.5:C/E']);
		expect(detect(overBass(OPEN.C, ':2 3.3 :8 r 0.4 r 0.4'))).toEqual(['1:C', '1.5:C/E']);
	});

	it('keeps the bass of an arpeggio that reaches it late', () => {
		expect(detect(guitar(':8 0.3 3.5 1.2 0.1 0.3 3.5 1.2 0.1 |'))).toEqual(['1:C']);
		// The melody held over it is no bass.
		const score = load(`\\ts (4 4)
\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
:2 0.1 0.1 |
\\track "Picking" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
:8 r 3.5 0.3 1.2 r 3.5 0.3 1.2 |`);
		expect(detect(score)).toEqual(['1:C']);
	});

	it('is not renamed by a brief passing note in the bass', () => {
		// F1 on the last eighth; E1, a note of the chord, on the last sixteenth.
		expect(detect(overBass(OPEN.C, ':4 3.3 3.3 3.3 :8 3.3 1.4'))).toEqual(['1:C']);
		expect(detect(overBass(OPEN.C, ':4 3.3 3.3 3.3 :8 3.3 :16 3.3 0.4'))).toEqual(['1:C']);
		// A strummed G that ends on the open low E.
		expect(detect(guitar(`:4 ${OPEN.G} ${OPEN.G} ${OPEN.G} :8 ${OPEN.G} 0.6 |`))).toEqual(['1:G']);
	});

	it('is not renamed by one passing eighth note in the bass in compound time', () => {
		/** C on the guitar and in the bass, a dotted quarter to a beat, and the bass's last beat. */
		const compound = (metre: string, beats: number, last: string) =>
			detect(
				load(`\\ts (${metre})
\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
:4 ${`${OPEN.C}{d} `.repeat(beats)} |
\\track "Bass" { instrument electricbassfinger }
\\staff { tabs }
\\tuning (G2 D2 A1 E1)
:4 ${'3.3{d} '.repeat(beats - 1)} ${last} |`)
			);
		// E1, a note of the chord, then F1, which is not.
		for (const passing of [':8 3.3 3.3 0.4', ':8 3.3 3.3 1.4']) {
			expect(compound('6 8', 2, passing)).toEqual(['1:C']);
			expect(compound('9 8', 3, passing)).toEqual(['1:C']);
			expect(compound('12 8', 4, passing)).toEqual(['1:C']);
		}
		// Two thirds of the beat are no passing note.
		expect(compound('6 8', 2, ':8 3.3 :4 0.4')).toEqual(['1:C', '1.5:C/E']);
	});

	it('ignores drums and keeps whole bars of odd metres whole', () => {
		const score = load(`\\ts (3 4)
\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
:4 ${OPEN.Am} ${OPEN.Am} ${OPEN.Am} |
\\track "Drums" { instrument percussion }
\\staff { score }
\\articulation defaults
:4 KickHit SnareHit SnareHit |`);
		expect(detect(score)).toEqual(['1:Am']);
	});

	it.each([
		// In the key: as the key spells it. A major chord from outside a sharp key: its usual flat name.
		['E', ['E', 'G#m', 'C#m', 'B', 'D']],
		['B', ['D#m', 'F#', 'A#dim']],
		['D', ['D', 'Bb', 'C', 'F#m', 'Bb5', 'A#dim']],
		['G', ['G', 'Bb', 'Eb', 'F', 'D#m', 'Eb/Bb']],
		['F', ['F', 'Bb', 'Eb', 'Gm', 'Dbm', 'A7/C#']],
		// A diminished chord leads up to the next root, in flat keys as well; in the key it is the key's.
		['F', ['F', 'F#dim', 'Gm', 'C#dim', 'Edim']],
		['Bb', ['Bb', 'Bdim', 'Cm', 'Adim']],
		['Ab', ['Ab', 'Db', 'Bbm', 'Gb']],
		['Gb', ['Gb', 'Cb', 'Ebm']],
		// No signature: the key the chords themselves fit.
		['C', ['C', 'Am', 'F', 'G', 'Bb', 'E/G#']],
		['C', ['E', 'G#m', 'C#m', 'B']],
		['C', ['Ab', 'Db', 'Eb', 'Fm', 'Bbm']],
		['C', ['G', 'D', 'Em', 'Bb', 'C']]
	])('spells the chords of a song with the key signature of %s: %j', (key, names) => {
		const bars = names.map((name) => `:1 (${midiNotes(name).join(' ')}) |`).join(' ');
		const score = load(`\\track "Piano" { instrument acousticgrandpiano }
\\staff { score }
\\ks ${key}
${bars}`);
		expect(detectChords(score).map((mark) => mark.name)).toEqual(names);
	});

	it('spells each bar by its own key signature, on whichever track has it', () => {
		const chord = '(Ab3 B3 Eb4)';
		const score = load(`\\track "Drums" { instrument percussion }
\\staff { score }
\\articulation defaults
:1 KickHit | :1 KickHit |
\\track "Piano" { instrument acousticgrandpiano }
\\staff { score }
\\ks E :1 ${chord} | \\ks Gb :1 ${chord} |`);
		expect(detect(score)).toEqual(['1:G#m', '2:Abm']);
	});

	it('undoes the transposition of an instrument written in a key of its own', () => {
		// An alto saxophone's part: written in C sharp minor (E), a major sixth above the sound (G).
		const score = guitar(':1 (3.6 2.5 0.4 0.3 0.2 3.1) | :1 (4.6 6.5 6.4 4.3 4.2 4.1) |');
		const [staff] = score.tracks[0].staves;
		for (const bar of staff.bars) bar.keySignature = 4;
		staff.displayTranspositionPitch = -9;
		expect(chordKeys(score, [])).toEqual([1, 1]);
	});

	it('suggests the changes of a song across its tracks', () => {
		const score = load(fixtureText('saints'));
		expect(named(chordChanges(detectChords(score)), score)).toEqual([
			'1:G',
			'3:C',
			'4:D7',
			'5:G',
			'6:Bm',
			'7:Em',
			'7.5:D7',
			'8:G'
		]);
	});
});

describe('nameChord', () => {
	const notes = (...pitches: number[]) => pitches.map((pitch) => ({ pitch, weight: 1 }));

	it('names sevenths, sus chords and the rest of the shapes on their root', () => {
		expect(nameChord(notes(48, 52, 55, 58))).toBe('C7');
		expect(nameChord(notes(57, 60, 64, 67))).toBe('Am7');
		expect(nameChord(notes(48, 52, 55, 59))).toBe('Cmaj7');
		expect(nameChord(notes(50, 55, 57))).toBe('Dsus4');
		expect(nameChord(notes(50, 52, 57))).toBe('Dsus2');
		expect(nameChord(notes(47, 50, 53))).toBe('Bdim');
		expect(nameChord(notes(48, 52, 56))).toBe('Caug');
		expect(nameChord(notes(48, 52, 55, 57))).toBe('C6');
		expect(nameChord(notes(48, 52, 58))).toBe('C7');
		expect(nameChord(notes(42, 49))).toBe('F#5');
		expect(nameChord(notes(46, 50, 53))).toBe('Bb');
		expect(nameChord(notes(51, 54, 58))).toBe('Ebm');
	});

	it('drops the briefest note that fits no chord', () => {
		const chord = notes(43, 47, 50, 55);
		expect(nameChord([...chord, { pitch: 60, weight: 0.25 }])).toBe('G');
		expect(nameChord([])).toBeNull();
		expect(
			nameChord([
				{ pitch: 40, weight: 0 },
				{ pitch: 47, weight: 0 }
			])
		).toBeNull();
	});
});

describe('storedChords and chordChanges', () => {
	it('reads the chord names written in the file', () => {
		const score = load(fixtureText('amazing-grace'));
		expect(named(storedChords(score), score)).toEqual(['2:G', '4:C', '5:D7', '6:G']);
	});

	it('reads the bars one track names nothing in from the next track that does', () => {
		const track = (
			name: string,
			bars: string
		) => `\\track "${name}" { instrument acousticguitarsteel }
\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2) ${bars}`;
		const score = load(
			[
				track('Lead', ':1 3.1 | 3.1 | 3.1 | 3.1 |'),
				track('One', ':1 3.1{ch "G"} | 3.1 | 3.1 | 3.1{ch "C"} |'),
				track('Two', ':1 3.1{ch "Em"} | :2 3.1{ch "Am"} 3.1{ch "D"} | :1 3.1 | 3.1{ch "F"} |')
			].join('\n')
		);
		expect(named(storedChords(score), score)).toEqual(['1:G', '2:Am', '2.5:D', '4:C']);
	});

	it('keeps where the chord changes', () => {
		const marks = [
			{ bar: 0, start: 0, name: 'G' },
			{ bar: 1, start: 0, name: 'G' },
			{ bar: 2, start: 0, name: 'C' },
			{ bar: 2, start: 960, name: 'G' },
			{ bar: 3, start: 0, name: 'G' }
		];
		expect(chordChanges(marks).map((mark) => mark.bar)).toEqual([0, 2, 2]);
		expect(chordChanges([])).toEqual([]);
		// The same chord again after a bar without one.
		const gap = [
			{ bar: 0, start: 0, name: 'G' },
			{ bar: 2, start: 0, name: 'G' }
		];
		expect(chordChanges(gap)).toEqual(gap);
	});

	it('reads a track’s own chord names', () => {
		const score = load(fixtureText('amazing-grace'));
		expect(trackChords(score.tracks[0]).map((mark) => mark.name)).toEqual(['G', 'C', 'D7', 'G']);
		expect(trackChords(load(fixtureText('saints')).tracks[1])).toEqual([]);
	});

	it('reads the music signs Guitar Pro writes in chord names as # and b', () => {
		const score = load(fixtureText('amazing-grace'));
		const names = ['F\u266Fm', 'B\u266D', 'F\u266Fm/C\u266F', 'G'];
		const chords = score.tracks[0].staves[0].bars
			.flatMap((bar) => bar.voices[0].beats)
			.filter((beat) => beat.chord);
		let index = 0;
		for (const name of names) {
			const chord = new alphaTab.model.Chord();
			chord.name = name;
			const beat = chords[index++];
			beat.chordId = name;
			beat.voice.bar.staff.addChord(name, chord);
		}
		const read = trackChords(score.tracks[0]).map((mark) => mark.name);
		expect(read).toEqual(['F#m', 'Bb', 'F#m/C#', 'G']);
		expect(read.map((name) => transposeChord(name, -2))).toEqual(['Em', 'Ab', 'Em/B', 'F']);
	});

	it('suggests detected chords where the track names none, as changes from its own', () => {
		const mark = (bar: number, name: string, start = 0) => ({ bar, start, name });
		const detected = [mark(0, 'G'), mark(1, 'G'), mark(2, 'C'), mark(3, 'C'), mark(4, 'D')];
		expect(suggestedChords(detected, [])).toEqual([mark(0, 'G'), mark(2, 'C'), mark(4, 'D')]);
		// The track's own Cadd9 in the third bar: the fourth bar's C goes on from it.
		expect(suggestedChords(detected, [mark(2, 'Cadd9')])).toEqual([mark(0, 'G'), mark(4, 'D')]);
		// Its own C halfway through the fourth bar: the fifth bar's D is the next change.
		expect(suggestedChords(detected, [mark(3, 'C', 960)])).toEqual([
			mark(0, 'G'),
			mark(2, 'C'),
			mark(4, 'D')
		]);
	});

	it.each([
		['Abm', ['G#m', 'G#m', 'G#m']],
		['Abmin', ['G#m', 'G#m', 'G#m']],
		['AM', ['A', 'A', 'A']],
		// "ma" is short for major, "madd9" a minor chord with a ninth.
		['Ama7', ['Amaj7', 'A', 'Amaj7']],
		['Amadd9', ['Am', 'Am', 'Am']],
		// The file's name still stands when detection comes round to it.
		['G#m7', ['G#m', 'G#m', 'G#m7']]
	])('takes the file’s own %s for the same chord spelt %j', (own, names) => {
		const mark = (bar: number, name: string) => ({ bar, start: 0, name });
		const detected = [mark(0, 'E'), ...names.map((name, index) => mark(index + 1, name))];
		expect(suggestedChords([...detected, mark(4, 'E')], [mark(1, own)])).toEqual([
			mark(0, 'E'),
			mark(4, 'E')
		]);
	});

	it('suggests a change of root, or between major and minor, after the file’s own chord', () => {
		const mark = (bar: number, name: string) => ({ bar, start: 0, name });
		for (const [own, next] of [
			['A', 'Am'],
			['Abm', 'G#'],
			['Abm', 'Gm'],
			['N.C.', 'G']
		]) {
			expect(suggestedChords([mark(0, next), mark(1, next)], [mark(0, own)])).toEqual([
				mark(1, next)
			]);
		}
	});
});

describe('transposeChord', () => {
	it('re-names a chord for a capo: the shape is the chord moved down', () => {
		expect(transposeChord('D', -2)).toBe('C');
		expect(transposeChord('A7', -2)).toBe('G7');
		expect(transposeChord('F#m', -2)).toBe('Em');
		expect(transposeChord('Bb', -1)).toBe('A');
		expect(transposeChord('C', -1)).toBe('B');
		expect(transposeChord('D/F#', -2)).toBe('C/E');
		expect(transposeChord('Ebmaj7', -3)).toBe('Cmaj7');
		expect(transposeChord('G', 2)).toBe('A');
	});

	it('spells the moved chords in the moved key', () => {
		const moved = (names: string[], semitones: number, key: number) =>
			names.map((name) => transposeChord(name, semitones, key));
		// E major with a capo on 1, 2, 3 and 4: played in Eb, D, Db and C.
		const names = ['E', 'G#m', 'C#m', 'B/D#', 'D'];
		expect(moved(names, -1, 4)).toEqual(['Eb', 'Gm', 'Cm', 'Bb/D', 'Db']);
		expect(moved(names, -2, 4)).toEqual(['D', 'F#m', 'Bm', 'A/C#', 'C']);
		expect(moved(names, -3, 4)).toEqual(['Db', 'Fm', 'Bbm', 'Ab/C', 'B']);
		expect(moved(names, -4, 4)).toEqual(['C', 'Em', 'Am', 'G/B', 'Bb']);
		// F major played in E, D and C; a Bb borrowed in D keeps its name.
		expect(moved(['F', 'Gm', 'Bb', 'A7/C#'], -1, -1)).toEqual(['E', 'F#m', 'A', 'G#7/B#']);
		expect(moved(['F', 'Db', 'Bbm'], -3, -1)).toEqual(['D', 'Bb', 'Gm']);
	});

	it('leaves names that are no chords, and whole octaves, as they are', () => {
		expect(transposeChord('N.C.', -2)).toBe('N.C.');
		expect(transposeChord('Intro', -3)).toBe('Intro');
		expect(transposeChord('Am', -12)).toBe('Am');
		expect(transposeChord('Abm', 0, 4)).toBe('Abm');
	});
});
