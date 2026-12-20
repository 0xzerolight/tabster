import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import { KITS } from './banks';
import { kitsOf, programsOf } from './realism';
import { SOUND_FILES, soundFilesFor, type SoundPack } from './sound-files';
import { PACKS, SOUNDFONT, SOUNDS } from './sound-set';
import { songMidi } from './synth-export';

const packs: SoundPack[] = [
	{ file: '/sounds/keys.sf3', programs: [0, 4] },
	{ file: '/sounds/orchestra.sf3', programs: [48, 56] },
	{ file: '/sounds/brush.sf3', programs: [], kits: [40] }
];
const none = new Set<number>();

function programs(alphaTex: string): Set<number> {
	const settings = new alphaTab.Settings();
	const score = alphaTab.importer.ScoreLoader.loadAlphaTex(alphaTex, settings);
	return programsOf(songMidi(score, settings, SOUNDS).midi);
}

describe('soundFilesFor', () => {
	it('needs the first file alone for programs no pack holds', () => {
		expect(soundFilesFor(new Set([27, 33]), new Set([0]), packs)).toEqual([SOUNDFONT]);
	});

	it('adds the pack of each program played, the first file first', () => {
		expect(soundFilesFor(new Set([56, 30, 4]), none, packs)).toEqual([
			SOUNDFONT,
			'/sounds/keys.sf3',
			'/sounds/orchestra.sf3'
		]);
	});

	it('adds the pack of a kit the drum channel changes to, not of a program of that number', () => {
		expect(soundFilesFor(new Set([27]), new Set([0, 40]), packs)).toEqual([
			SOUNDFONT,
			'/sounds/brush.sf3'
		]);
		expect(soundFilesFor(new Set([40]), new Set([0]), packs)).toEqual([SOUNDFONT]);
	});

	it('lists every file the app serves', () => {
		expect(SOUND_FILES).toEqual([SOUNDFONT, ...PACKS.map((pack) => pack.file)]);
		expect(new Set(PACKS.flatMap((pack) => pack.programs)).size).toBe(
			PACKS.flatMap((pack) => pack.programs).length
		);
	});

	it('has every kit a drum track may be told to play: the standard one in the first file, the others in packs', () => {
		const packed = PACKS.flatMap((pack) => pack.kits ?? []).sort((a, b) => a - b);
		const kits = Object.values(KITS).filter((program) => program !== KITS.standard);
		expect(packed).toEqual(kits.sort((a, b) => a - b));
	});
});

describe('programsOf', () => {
	it('reads the programs of every track, drums left out', () => {
		expect(
			programs(`\\tempo 120
\\track "Piano" { instrument 0 }
\\staff { score }
\\tuning none
:4 C4 E4 G4 C5 |
\\track "Guitar" { instrument 27 }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
:4 0.6 2.5 2.4 r |
\\track "Drums" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation defaults
:4 KickHit SnareHit KickHit SnareHit |`)
		).toEqual(new Set([0, 27]));
	});

	it('counts an instrument a track changes to part of the way through', () => {
		const settings = new alphaTab.Settings();
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(
			`\\tempo 120
\\track "Guitar" { instrument 27 }
\\staff { tabs }
\\tuning (E4 B3 G3 D3 A2 E2)
:4 0.6 2.5 2.4 r | 0.6 2.5 2.4 r |`,
			settings
		);
		const beat = score.tracks[0].staves[0].bars[1].voices[0].beats[0];
		const change = new alphaTab.model.Automation();
		change.type = alphaTab.model.AutomationType.Instrument;
		change.value = 4;
		beat.automations.push(change);
		expect(programsOf(songMidi(score, settings, SOUNDS).midi)).toEqual(new Set([27, 4]));
	});
});

describe('kitsOf', () => {
	const drums = `\\tempo 120
\\track "Drums" { instrument percussion }
\\staff { score }
\\clef neutral
\\articulation defaults
:4 KickHit SnareHit KickHit SnareHit |`;
	const kits = (told?: 'brush') => {
		const settings = new alphaTab.Settings();
		const score = alphaTab.importer.ScoreLoader.loadAlphaTex(drums, settings);
		return kitsOf(songMidi(score, settings, SOUNDS, { 0: told }).midi);
	};

	it('reads the kit a drum track says, and the one it is told to play', () => {
		// alphaTab changes an alphaTex drum track to program 25 at its first beat, which is no kit's.
		expect(kits()).toEqual(new Set([0, 25]));
		expect(kits('brush')).toEqual(new Set([0, 25, KITS.brush]));
	});
});
