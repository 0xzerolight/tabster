// How to finger a chord: the shapes behind the chords view's diagrams. A
// file's own diagram of a chord comes first; without one, a common shape on a
// guitar in standard tuning, from the tables below, when the song has such a
// guitar. In other tunings, and for chords in neither, there is none.

import type * as alphaTab from '@coderline/alphatab';
import { parseChord } from './chords';
import { relabel } from './labels';
import { hasTablature } from './notation';

export interface ChordShape {
	/** The fret held on each string, the lowest string first; 0 is open, -1 is not played. */
	frets: number[];
	/** The fret the diagram starts at, and how many it shows. */
	firstFret: number;
	rows: number;
	/** One finger over several strings: its fret, and the strings from and to (as in `frets`). */
	barres: { fret: number; from: number; to: number }[];
}

/** The strings of standard tuning, highest first, as alphaTab has them. */
const STANDARD = [64, 59, 55, 50, 45, 40];
/** How many frets a diagram shows at least. */
const ROWS = 4;

/** A shape as written in chord books: the fret on each string, lowest first, x for none. */
type Written = string;

/** Shapes at the nut: chord name to frets. */
const OPEN: Record<string, Written> = {
	C: 'x32010',
	C7: 'x32310',
	Cmaj7: 'x32000',
	Csus2: 'x30013',
	Csus4: 'x33011',
	Cadd9: 'x32030',
	Cmadd9: 'x3103x',
	Caug: 'x32110',
	D: 'xx0232',
	Dm: 'xx0231',
	D7: 'xx0212',
	Dm7: 'xx0211',
	Dmaj7: 'xx0222',
	Dsus2: 'xx0230',
	Dsus4: 'xx0233',
	D7sus4: 'xx0213',
	D6: 'xx0202',
	Dm6: 'xx0201',
	D5: 'xx023x',
	Ddim: 'xx0131',
	Ddim7: 'xx0101',
	Dm7b5: 'xx0111',
	Daug: 'xx0332',
	DmMaj7: 'xx0221',
	E: '022100',
	Em: '022000',
	E7: '020100',
	Em7: '020000',
	Emaj7: '021100',
	Esus4: '022200',
	E7sus4: '020200',
	E6: '022120',
	Em6: '022020',
	E5: '022xxx',
	Eadd9: '022102',
	Emadd9: '022002',
	E9: '020102',
	Em9: '020002',
	Emaj9: '021102',
	Edim: '0120xx',
	Edim7: 'xx2323',
	Em7b5: 'xx2333',
	Eaug: '032110',
	EmMaj7: '021000',
	Fmaj7: 'xx3210',
	Fsus2: 'xx3013',
	G: '320003',
	G7: '320001',
	Gmaj7: '320002',
	G6: '320000',
	Gsus2: '300033',
	Gsus4: '330013',
	G7sus4: '330011',
	Gadd9: '320203',
	Gmaj9: '320202',
	Gaug: '321003',
	A: 'x02220',
	Am: 'x02210',
	A7: 'x02020',
	Am7: 'x02010',
	Amaj7: 'x02120',
	Asus2: 'x02200',
	Asus4: 'x02230',
	A7sus4: 'x02030',
	A6: 'x02222',
	Am6: 'x02212',
	A5: 'x022xx',
	Aadd9: 'x02420',
	Amadd9: 'x02410',
	A9: 'x02423',
	Am9: 'x02413',
	Amaj9: 'x02424',
	Adim: 'x0121x',
	Adim7: 'x01212',
	Am7b5: 'x01013',
	Aaug: 'x03221',
	AmMaj7: 'x02110',
	Bb9: 'x10111',
	Bbmaj9: 'x1021x',
	Bbdim7: 'x1202x',
	B7: 'x21202',
	Bm7: 'x20202',
	Bm9: 'x2022x',
	Baug: 'x21003',
	'C/D': 'xx0010',
	'C/E': '032010',
	'C/G': '332010',
	'C/B': 'x22010',
	'D/F#': '200232',
	'D/A': 'x00232',
	'D/C': 'x30232',
	'Dm/A': 'x00231',
	'Dm/F': '1x0231',
	'E/G#': '422100',
	'E/B': 'x22100',
	'Em/B': 'x22000',
	'Em/D': 'xx0000',
	'Em/G': '322000',
	'F/A': 'x03211',
	'F/C': 'x33211',
	'F/G': '3x3211',
	'F#m/E': '044222',
	'G/A': 'x00003',
	'G/B': 'x20003',
	'G/D': 'xx0003',
	'G/F': '1x0003',
	'G/F#': '2x0003',
	'A/C#': 'x42220',
	'A/E': '002220',
	'A/G': '302220',
	'Am/C': 'x32210',
	'Am/E': '002210',
	'Am/G': '302210',
	'B/D#': 'x64442',
	'Bm/A': 'x04432',
	'Bm/F#': '224432'
};

/**
 * Shapes that move up the neck, each at its lowest place, the root its lowest
 * note, with the fret of the barre where it has one.
 */
const MOVABLE: readonly [suffix: string, frets: Written, barre?: number][] = [
	['', '133211', 1],
	['', 'x13331', 1],
	['m', '133111', 1],
	['m', 'x13321', 1],
	['7', '131211', 1],
	['7', 'x13131', 1],
	['m7', '131111', 1],
	['m7', 'x13121', 1],
	['maj7', '132211', 1],
	['maj7', 'x13231', 1],
	['sus4', '133311', 1],
	['sus4', 'x13341', 1],
	['sus2', 'x13311', 1],
	['sus2', 'xx1341', 1],
	['7sus4', '131311', 1],
	['7sus4', 'x13141', 1],
	['5', '133xxx'],
	['5', 'x133xx'],
	['6', '133231', 1],
	['6', 'x13333', 3],
	['m6', '133131', 1],
	['m6', 'x13323'],
	['add9', 'x4314x'],
	['add9', 'xx3213'],
	['madd9', 'x4214x'],
	['madd9', 'xx3113', 1],
	['9', 'x21222'],
	['m9', 'x3133x'],
	['m9', '131113', 1],
	['maj9', 'x2132x'],
	['dim', '1231xx'],
	['dim', 'x1232x'],
	['m7b5', '2x221x'],
	['m7b5', 'x1212x'],
	['dim7', 'x2313x'],
	['dim7', 'xx1212'],
	['aug', 'x4322x'],
	['aug', 'xx3221'],
	['mMaj7', '132111', 1],
	['mMaj7', 'x13221', 1]
];

/** Other ways to write the suffixes of the tables. */
const SPELLINGS: readonly [suffix: string, same: RegExp][] = [
	['', /^(M|maj|Maj)$/],
	['m', /^(min|mi|-)$/],
	['maj7', /^(M7|Maj7|ma7|Δ7?)$/],
	['m7', /^(min7|mi7|-7)$/],
	['sus4', /^sus$/],
	['7sus4', /^7sus$/],
	['add9', /^(add2|\(add9\)|2)$/],
	['madd9', /^(m\(add9\)|madd2)$/],
	['maj9', /^(M9|Maj9)$/],
	['mMaj7', /^(mM7|mmaj7|m\(maj7\)|m\(M7\))$/],
	['dim', /^(°|o)$/],
	['dim7', /^(°7|o7)$/],
	['m7b5', /^(m7\(b5\)|ø7?)$/],
	['aug', /^\+$/]
];

const read = (written: Written) =>
	[...written].map((fret) => (fret === 'x' ? -1 : Number.parseInt(fret, 10)));

/** A chord whatever its spelling: its root, kind and bass. */
function chordKey(name: string): string | null {
	const chord = parseChord(name);
	if (!chord) return null;
	const suffix = SPELLINGS.find(([, same]) => same.test(chord.suffix))?.[0] ?? chord.suffix;
	const bass = chord.bass === null || chord.bass === chord.root ? '' : `/${chord.bass}`;
	return `${chord.root}:${suffix}${bass}`;
}

const TABLE = new Map(Object.entries(OPEN).map(([name, frets]) => [chordKey(name), read(frets)]));

/** The diagram of some frets, from `firstFret` when they fit under it. */
function shape(frets: number[], barreFrets: readonly number[] = [], firstFret = 1): ChordShape {
	const held = frets.filter((fret) => fret > 0);
	const lowest = Math.min(...held);
	const highest = Math.max(0, ...held);
	const fits = (first: number) => !held.length || (lowest >= first && highest < first + ROWS);
	const first = fits(1) ? 1 : fits(firstFret) ? firstFret : lowest;
	return {
		frets,
		firstFret: first,
		rows: Math.max(ROWS, highest - first + 1),
		barres: barreFrets.flatMap((fret) => {
			const from = frets.indexOf(fret);
			const to = frets.lastIndexOf(fret);
			return from < to ? [{ fret, from, to }] : [];
		})
	};
}

/** The common shape of a chord in standard tuning: at the nut, else the movable one lowest on the neck. */
export function commonShape(name: string): ChordShape | null {
	const key = chordKey(name);
	if (!key) return null;
	const open = TABLE.get(key);
	if (open) return shape(open);
	const [root, suffix] = key.split(':');
	const moved = MOVABLE.filter(([kind]) => kind === suffix).map(([, written, barre]) => {
		const frets = read(written);
		const string = frets.findIndex((fret) => fret >= 0);
		const lowest = STANDARD[STANDARD.length - 1 - string] + frets[string];
		const by = (((Number(root) - lowest) % 12) + 12) % 12;
		return shape(
			frets.map((fret) => (fret < 0 ? fret : fret + by)),
			barre === undefined ? [] : [barre + by]
		);
	});
	const place = ({ frets }: ChordShape) => Math.min(...frets.filter((fret) => fret > 0));
	return moved.sort((a, b) => place(a) - place(b))[0] ?? null;
}

/**
 * The diagrams the file itself has, by chord name: those on its beats first.
 * Not those it says to hide: Guitar Pro keeps the same placeholder for every
 * chord that has only a name.
 */
function fileShapes(score: alphaTab.model.Score): Map<string, ChordShape> {
	const shapes = new Map<string, ChordShape>();
	const staves = score.tracks.flatMap((track) => track.staves);
	const played = staves.flatMap((staff) =>
		staff.bars.flatMap((bar) =>
			bar.voices.flatMap((voice) => voice.beats.flatMap((beat) => beat.chord ?? []))
		)
	);
	const listed = staves.flatMap((staff) => [...(staff.chords?.values() ?? [])]);
	for (const chord of [...played, ...listed]) {
		const name = relabel(chord.name.trim());
		if (!chord.showDiagram || shapes.has(name) || !chord.strings.some((fret) => fret >= 0))
			continue;
		shapes.set(name, shape([...chord.strings].reverse(), chord.barreFrets, chord.firstFret));
	}
	return shapes;
}

/** How a song's chords are fingered, by name; null where there is no diagram for one. */
export function chordShapes(score: alphaTab.model.Score): (name: string) => ChordShape | null {
	const own = fileShapes(score);
	const standard = score.tracks.some((track) =>
		track.staves.some(
			(staff) =>
				hasTablature(staff) &&
				staff.tuning.length === STANDARD.length &&
				staff.tuning.every((note, string) => note === STANDARD[string])
		)
	);
	return (name) => own.get(name) ?? (standard ? commonShape(name) : null);
}
