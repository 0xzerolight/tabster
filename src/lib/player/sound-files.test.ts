import * as alphaTab from '@coderline/alphatab';
import { closeSync, openSync, readdirSync, readSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CLICK_KIT, KITS } from './banks';
import { kitsOf, programsOf, type ProgramSounds } from './realism';
import { EVERY_SONG, SOUND_FILES, soundFilesFor, type SoundPack } from './sound-files';
import { CLICKS, PACKS, SOUNDFONT, SOUNDS } from './sound-set';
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
	it('needs the SoundFont and the clicks alone for programs no pack holds', () => {
		expect(soundFilesFor(new Set([27, 33]), new Set([0]), packs)).toEqual([SOUNDFONT, CLICKS]);
	});

	it('adds the pack of each program played, after those', () => {
		expect(soundFilesFor(new Set([56, 30, 4]), none, packs)).toEqual([
			...EVERY_SONG,
			'/sounds/keys.sf3',
			'/sounds/orchestra.sf3'
		]);
	});

	it('adds the pack of a kit the drum channel changes to, not of a program of that number', () => {
		expect(soundFilesFor(new Set([27]), new Set([0, 40]), packs)).toEqual([
			...EVERY_SONG,
			'/sounds/brush.sf3'
		]);
		expect(soundFilesFor(new Set([40]), new Set([0]), packs)).toEqual(EVERY_SONG);
	});

	it('lists every file the app serves', () => {
		expect(SOUND_FILES).toEqual([SOUNDFONT, CLICKS, ...PACKS.map((pack) => pack.file)]);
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

/** alphaTab's bank for drum kits. */
const PERCUSSION_BANK = 128;

/** The sounds a file holds, as "bank/program": read from the list at its end, past the samples. */
function soundsIn(url: string): string[] {
	const file = openSync(new URL(`../../../static${url}`, import.meta.url), 'r');
	const read = (at: number, length: number) => {
		const bytes = Buffer.alloc(length);
		readSync(file, bytes, 0, length, at);
		return bytes;
	};
	/** The place and size of a chunk among those between two places; a list's chunks start past its name. */
	const chunk = (name: string, from: number, to: number) => {
		for (let at = from; at < to;) {
			const head = read(at, 12);
			const size = head.readUInt32LE(4);
			const list = head.toString('latin1', 0, 4) === 'LIST';
			if (head.toString('latin1', list ? 8 : 0, list ? 12 : 4) === name)
				return { at: at + (list ? 12 : 8), end: at + 8 + size };
			at += 8 + size + (size % 2);
		}
		throw new Error(`${url} has no ${name}.`);
	};
	try {
		const records = chunk('pdta', 12, 8 + read(4, 4).readUInt32LE(0));
		const { at, end } = chunk('phdr', records.at, records.end);
		const presets = read(at, end - at);
		// 38 bytes each: a name of 20, the program, the bank. The last only ends the list.
		return Array.from(
			{ length: presets.length / 38 - 1 },
			(_, i) => `${presets.readUInt16LE(i * 38 + 22)}/${presets.readUInt16LE(i * 38 + 20)}`
		);
	} finally {
		closeSync(file);
	}
}

describe('the sound files', () => {
	const held = new Map(SOUND_FILES.map((file) => [file, soundsIn(file)]));
	/** The banks sound-set.ts lists for a program. */
	const listed = ({ banks, extras }: ProgramSounds) =>
		[...Object.values(banks), ...Object.values(extras ?? {}).map((extra) => extra.banks)].flat();

	it('are those sound-set.ts names, and no others', () => {
		const served = readdirSync(new URL('../../../static/sounds', import.meta.url));
		expect(served.filter((name) => name.endsWith('.sf3')).sort()).toEqual(
			SOUND_FILES.map((file) => file.replace('/sounds/', '')).sort()
		);
	});

	it('hold every program and kit once, in the file sound-set.ts says', () => {
		const own = (file: string, bank: number) =>
			held
				.get(file)!
				.filter((sound) => sound.startsWith(`${bank}/`))
				.map((sound) => Number(sound.split('/')[1]))
				.sort((a, b) => a - b);
		for (const pack of PACKS) {
			expect(own(pack.file, 0)).toEqual([...pack.programs].sort((a, b) => a - b));
			expect(own(pack.file, PERCUSSION_BANK)).toEqual(pack.kits ?? []);
		}
		const packed = new Set(PACKS.flatMap((pack) => pack.programs));
		expect(own(SOUNDFONT, 0)).toEqual(
			Array.from({ length: 128 }, (_, program) => program).filter((program) => !packed.has(program))
		);
		expect(own(SOUNDFONT, PERCUSSION_BANK)).toContain(KITS.standard);
		expect(held.get(CLICKS)).toEqual([`${PERCUSSION_BANK}/${CLICK_KIT}`]);
	});

	it('hold every bank sound-set.ts lists for a program, and none it does not: a missing one is silent', () => {
		for (const [program, sounds] of Object.entries(SOUNDS)) {
			const file = PACKS.find((pack) => pack.programs.includes(Number(program)))?.file ?? SOUNDFONT;
			const banks = held
				.get(file)!
				.map((sound) => sound.split('/'))
				.filter(([bank, preset]) => preset === program && Number(bank) !== PERCUSSION_BANK)
				.map(([bank]) => Number(bank));
			expect(
				banks.sort((a, b) => a - b),
				`program ${program}`
			).toEqual([...new Set(listed(sounds))].sort((a, b) => a - b));
		}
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

	it('reads the kit a drum track says, or the one it is told to play in its place', () => {
		// alphaTab changes an alphaTex drum track to program 25 at its first beat, which is no kit's.
		expect(kits()).toEqual(new Set([0, 25]));
		expect(kits('brush')).toEqual(new Set([KITS.brush]));
	});
});
