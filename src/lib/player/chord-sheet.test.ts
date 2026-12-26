import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { fixtureText } from '#lib/server/testing.js';
import { chordSheet, playedName, sheetDiagrams, type SheetBar } from './chord-sheet';
import { chordShapes } from './chord-shapes';

const load = (name: 'saints' | 'amazing-grace') =>
	alphaTab.importer.ScoreLoader.loadAlphaTex(fixtureText(name));

/** A bar's chords and words in order, two verses as "one/uno". */
const pieces = (bar: SheetBar, capo = 0) =>
	bar.pieces.map(({ chord, words }) =>
		[chord ? playedName(chord, capo) : '', words.join('/')]
			.filter((part) => part.replace('/', ''))
			.join(' ')
	);

/** Each line as "Section: | chords and words | ...". */
const lines = (sheet: ReturnType<typeof chordSheet>, capo = 0) =>
	sheet.lines.map(
		(line) =>
			(line.section ? `${line.section}: ` : '') +
			line.bars.map((bar) => pieces(bar, capo).filter(Boolean).join(' ')).join(' | ')
	);

describe('chordSheet', () => {
	it('lays out the detected chords with sections and lyrics', () => {
		const sheet = chordSheet(load('saints'));
		expect(sheet).toMatchObject({ named: false, detected: true, empty: false });
		expect(lines(sheet)).toEqual([
			'Verse: G Oh when the | saints',
			'Break: C | D7',
			'Verse: G go march ing | Bm in | Em Oh when D7 the saints | G go'
		]);
	});

	/** The saints fixture with chord names written on the first beat of some bars (from 1). */
	const named = (names: Record<number, string>) => {
		const score = load('saints');
		const [staff] = score.tracks[0].staves;
		for (const [bar, name] of Object.entries(names)) {
			const chord = new alphaTab.model.Chord();
			chord.name = name;
			staff.addChord(name, chord);
			staff.bars[Number(bar) - 1].voices[0].beats[0].chordId = name;
		}
		return score;
	};

	it('fills up the chords a file names with the detected ones', () => {
		const score = named({ 1: 'G' });
		const sheet = chordSheet(score);
		expect(sheet).toMatchObject({ named: true, detected: true, empty: false });
		expect(lines(sheet)).toEqual(lines(chordSheet(load('saints'))));
		expect(sheetDiagrams(sheet, 0, chordShapes(score)).map(({ name }) => name)).toEqual([
			'G',
			'C',
			'D7',
			'Bm',
			'Em'
		]);
	});

	it('keeps a name of the file where it stands, and for the section that starts under it', () => {
		// Written on the bar before the section "Break", and in the middle of the last one.
		expect(lines(chordSheet(named({ 2: 'Cadd9', 6: 'Bm7' })))).toEqual([
			'Verse: G Oh when the | Cadd9 saints',
			'Break: Cadd9 | D7',
			'Verse: G go march ing | Bm7 in | Em Oh when D7 the saints | G go'
		]);
	});

	it('re-names the chords for a capo', () => {
		expect(lines(chordSheet(load('saints')), 2)[2]).toBe(
			'Verse: F go march ing | Am in | Dm Oh when C7 the saints | F go'
		);
	});

	it('spells the chords for a capo in the key they move to', () => {
		// E, G#m, C#m and B by their key signature, then without one.
		for (const signature of ['\\ks E', '']) {
			const sheet = chordSheet(
				alphaTab.importer.ScoreLoader
					.loadAlphaTex(`\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2) ${signature}
:1 (0.6 2.5 2.4 1.3 0.2 0.1) | :1 (4.6 6.5 6.4 4.3 4.2 4.1) |
:1 (4.5 6.4 6.3 5.2 4.1) | :1 (2.5 4.4 4.3 4.2 2.1) |`)
			);
			expect(lines(sheet)).toEqual(['E | G#m | C#m | B']);
			expect(lines(sheet, 1)).toEqual(['Eb | Gm | Cm | Bb']);
			expect(lines(sheet, 2)).toEqual(['D | F#m | Bm | A']);
		}
	});

	it('starts every section with the chord that still sounds', () => {
		const G = '(3.6 2.5 0.4 0.3 0.2 3.1)';
		const C = '(3.5 2.4 0.3 1.2 0.1)';
		const song = (bars: string) =>
			lines(
				chordSheet(
					alphaTab.importer.ScoreLoader
						.loadAlphaTex(`\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
${bars}`)
				)
			);
		// Detected: G goes on into the chorus, and nothing sounds where the coda starts.
		expect(
			song(`:1 ${G} | :1 ${G} | \\section "Chorus" :1 ${G} | :2 ${G} ${C} |
\\section "Coda" :1 r | :1 ${C} |`)
		).toEqual(['G | ', 'Chorus: G | C', 'Coda:  | C']);
		// Named in the file, where the change is written once; the chorus's C comes halfway.
		expect(
			song(`:1 ${G}{ch "G"} | \\section "Chorus" :2 ${G} ${C}{ch "C"} |
\\section "Coda" :1 ${C} | :1 ${G}{ch "G"} |`)
		).toEqual(['G', 'Chorus: G C', 'Coda: C | G']);
	});

	it('marks repeats with their count, endings and jumps on the bars', () => {
		const sheet = chordSheet(
			alphaTab.importer.ScoreLoader
				.loadAlphaTex(`\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
\\jump Segno \\ro :1 (3.6 2.5 0.4 0.3 0.2 3.1) | \\ae (1 2) :1 3.1 | \\ae (1 2) \\rc 3 :1 3.1 |
\\ae 3 \\jump DaCoda :1 3.1 | \\jump DalSegnoAlCoda :1 3.1 | \\jump Coda \\jump Fine :1 3.1 |`)
		);
		const marks = sheet.lines
			.flatMap((line) => line.bars)
			.map(({ repeatStart, plays, ending, signs, jumps }) => ({
				...(repeatStart && { repeatStart }),
				...(plays && { plays }),
				...(ending && { ending }),
				...(signs.length && { signs }),
				...(jumps.length && { jumps })
			}));
		expect(marks).toEqual([
			{ repeatStart: true, signs: ['Segno'] },
			// An ending over two bars is named on its first.
			{ ending: '1. 2.' },
			{ plays: 3 },
			{ ending: '3.', jumps: ['To Coda'] },
			{ jumps: ['D.S. al Coda'] },
			{ signs: ['Coda'], jumps: ['Fine'] }
		]);
	});

	it('has the chords of the bars a repeat sign stands for', () => {
		const song = (bars: string) =>
			lines(
				chordSheet(
					alphaTab.importer.ScoreLoader
						.loadAlphaTex(`\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2) :1 ${bars}`)
				)
			);
		const C = '(3.5 2.4 0.3 1.2 0.1)';
		const G = '(3.6 2.5 0.4 0.3 0.2 3.1)';
		const Am = '(0.5 2.4 2.3 1.2 0.1)';
		const twoBars = '\\simile firstofdouble r | \\simile secondofdouble r';
		expect(song(`${C} | ${G} | ${twoBars} | ${Am} | \\simile simple r | ${G} |`)).toEqual([
			'C | G | C | G',
			'Am |  | G'
		]);
		// Named in the file on the bars played.
		expect(song(`${C}{ch "Cadd9"} | ${G}{ch "G6"} | ${twoBars} |`)).toEqual([
			'Cadd9 | G6 | Cadd9 | G6'
		]);
	});

	it('spells the detected chords as the file spells its own, without a key signature', () => {
		const five = { Eb: '(6.5 8.4)', Bb: '(6.6 8.5)', B: '(7.6 9.5)', Gb: '(2.6 4.5)' };
		const song = (names: string[]) => {
			const [eb, bb, b, gb] = names.map((name) => (name ? `{ch "${name}"}` : ''));
			const sheet = chordSheet(
				alphaTab.importer.ScoreLoader.loadAlphaTex(`\\track "Guitar" { instrument distortionguitar }
\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2) :1 ${five.Eb}${eb} | ${five.Bb}${bb} | ${five.B}${b} |
${five.Gb}${gb} | ${five.Eb} | ${five.B} | ${five.Gb} |`)
			);
			return lines(sheet).join(' | ');
		};
		// Six flats would spell the file's own B5 as Cb5; no key has all four.
		expect(song(['Eb5', 'Bb5', 'B5', 'Gb5'])).toBe('Eb5 | Bb5 | B5 | Gb5 | Eb5 | B5 | Gb5');
		expect(song(['D#5', 'A#5', 'B5', 'F#5'])).toBe('D#5 | A#5 | B5 | F#5 | D#5 | B5 | F#5');
		// A name alone in the song does not turn the rest of it round.
		expect(song(['Eb5', '', '', ''])).toBe('Eb5 | A#5 | B5 | F#5 | D#5 | B5 | F#5');
		// Without names, the key with the fewest signs that has them all.
		expect(song(['', '', '', ''])).toBe('D#5 | A#5 | B5 | F#5 | D#5 | B5 | F#5');
	});

	describe('of a guitar with a capo', () => {
		const song = (capo: number, bars: string) =>
			chordSheet(
				alphaTab.importer.ScoreLoader
					.loadAlphaTex(`\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2) \\capo ${capo} :1 ${bars}`)
			);
		const Am = '(0.5 2.4 2.3 1.2 0.1)';
		const G = '(3.6 2.5 0.4 0.3 0.2 3.1)';
		const D = '(0.4 2.3 3.2 2.1)';

		it('takes names written as the shapes above the capo up to what sounds, and starts at it', () => {
			const sheet = song(7, `${Am}{ch "Am"} | ${G}{ch "G"} | ${D}{ch "D"} | ${G} |`);
			expect(sheet.capo).toBe(7);
			expect(lines(sheet)).toEqual(['Em | D | A | D']);
			expect(lines(sheet, 7)).toEqual(['Am | G | D | G']);
		});

		it('leaves names written as they sound', () => {
			const sheet = song(1, `${Am}{ch "A#m"} | ${G}{ch "G#"} | ${D} |`);
			expect(sheet.capo).toBe(0);
			expect(lines(sheet)).toEqual(['A#m | G# | D#']);
		});

		it('leaves names no chord of which is heard', () => {
			const sheet = song(2, `3.1{ch "Am"} | 3.1{ch "G"} |`);
			expect(sheet.capo).toBe(0);
			expect(lines(sheet)).toEqual(['Am | G']);
		});
	});

	it('marks a repeat’s first ending where the bar before has the same one', () => {
		const sheet = chordSheet(
			alphaTab.importer.ScoreLoader
				.loadAlphaTex(`\\track "Guitar" { instrument acousticguitarsteel }
\\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
\\ro \\ae 1 \\rc 2 :1 3.1 | \\ro \\ae 1 \\rc 2 :1 3.1 |`)
		);
		expect(sheet.lines[0].bars.map((bar) => bar.ending)).toEqual(['1.', '1.']);
	});

	it('uses the chord names in the file when it has any, four bars a line', () => {
		const sheet = chordSheet(load('amazing-grace'));
		expect(sheet).toMatchObject({ named: true, detected: false });
		expect(lines(sheet)).toEqual([
			'A | G ma zing | grace how | C sweet the',
			'D7 sound that | G saved | '
		]);
	});

	it('has every verse of a line, and only the verses sung there', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`
			\\track "Voice" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
			\\lyrics "one two"
			\\lyrics "uno dos tres"
			\\lyrics 2 "last words"
			:2 (3.3 5.4) 3.3 | :2 3.3 r | \\section "End" :2 3.3 3.3 |
		`);
		const words = chordSheet(score).lines.map((line) => line.bars.map((bar) => bar.pieces));
		expect(words).toEqual([
			[[{ chord: null, words: ['one two', 'uno dos'] }], [{ chord: null, words: ['', 'tres'] }]],
			[[{ chord: null, words: ['last words'] }]]
		]);
	});

	it('sets each chord over the syllable at its beat and joins the split ones', () => {
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(`
			\\track "Voice" \\staff { tabs } \\tuning (E4 B3 G3 D3 A2 E2)
			\\lyrics "Hal-le-lu-jah praise a-ma-zing grace glo- - ry now"
			\\lyrics "" 
			\\lyrics "un deux trois quatre cinq six"
			:4 3.1{ch "G"} 3.1 3.1 3.1 | 3.1 3.1 3.1{ch "C"} 3.1 |
			:8 3.1 r{ch "D"} 3.1 3.1 3.1 r r r |
			:2 r 3.1 |
		`);
		const [line] = chordSheet(score).lines;
		expect(line.sung).toBe(true);
		expect(line.bars.map((bar) => pieces(bar))).toEqual([
			// A whole word in the bar, and the hyphen where a chord or a bar line splits one.
			['G Hallelujah/un deux trois quatre'],
			['praise a-/cinq six', 'C mazing/'],
			// The chord starts on a rest: before the words, not over them.
			['grace/', 'D', 'glory/'],
			['now/']
		]);
	});

	it('keeps a line without words as bars of chords', () => {
		const [verse, rest] = chordSheet(load('saints')).lines;
		expect([verse.sung, rest.sung]).toEqual([true, false]);
		expect(rest.bars.map((bar) => bar.pieces)).toEqual([
			[{ chord: { name: 'C', key: 1 }, words: [] }],
			[{ chord: { name: 'D7', key: 1 }, words: [] }]
		]);
	});

	it('has a diagram for each of the song’s chords once, for the capo too', () => {
		const score = load('saints');
		const diagrams = (capo: number) =>
			sheetDiagrams(chordSheet(score), capo, chordShapes(score)).map(
				({ name, shape }) =>
					`${name} ${shape.frets.map((fret) => (fret < 0 ? 'x' : fret)).join('')}`
			);
		expect(diagrams(0)).toEqual(['G 320003', 'C x32010', 'D7 xx0212', 'Bm x24432', 'Em 022000']);
		expect(diagrams(2)).toEqual(['F 133211', 'Bb x13331', 'C7 x32310', 'Am x02210', 'Dm xx0231']);
		// A chord without a shape has none.
		expect(sheetDiagrams(chordSheet(score), 0, () => null)).toEqual([]);
	});

	it('says when a song has no chords', () => {
		// A melody alone: no two notes sound together.
		const sheet = chordSheet(
			alphaTab.importer.ScoreLoader.loadAlphaTex(`\\track "Flute" { instrument flute }
\\staff { score }
:4 C5 D5 E5 F5 | :1 G5 |`)
		);
		expect(sheet.empty).toBe(true);
		expect(sheet.lines).toHaveLength(1);
	});
});
