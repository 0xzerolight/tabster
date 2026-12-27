// Which files of Tabster's sounds a song needs. The SoundFont is built as one
// file every song loads (guitars, basses, the standard drum kit and what no
// pack holds), a small one of the clicks, which every song loads too, and
// packs, each holding some programs with all their sounds or another drum kit
// (scripts/sounds/build.ts): a pack is fetched only for a song that plays one
// of its programs or its kit, so the others cost neither the download nor the
// memory.
//
// No alphaTab here: the service worker imports this too.

import { CLICKS, PACKS, SOUNDFONT } from './sound-set';

/** A file beside the SoundFont every song loads (sound-set.ts `PACKS`). */
export interface SoundPack {
	/** Its URL. */
	readonly file: string;
	/** The General MIDI programs it holds. */
	readonly programs: readonly number[];
	/** The drum kits it holds, by their programs (banks.ts `KITS`). */
	readonly kits?: readonly number[];
}

/** The files every song loads, in the order the synthesizer takes them. */
export const EVERY_SONG: readonly string[] = [SOUNDFONT, CLICKS];

/** Every file of Tabster's sounds: those every song loads, then the packs. */
export const SOUND_FILES: readonly string[] = [...EVERY_SONG, ...PACKS.map((pack) => pack.file)];

/**
 * The files a song needs, those every song loads first: a pack for each of
 * the programs its MIDI changes to (realism.ts `programsOf`) and for each of
 * the kits its drum channel does (`kitsOf`).
 */
export function soundFilesFor(
	programs: ReadonlySet<number>,
	kits: ReadonlySet<number>,
	packs: readonly SoundPack[] = PACKS
): string[] {
	return [
		...EVERY_SONG,
		...packs
			.filter(
				(pack) =>
					pack.programs.some((program) => programs.has(program)) ||
					pack.kits?.some((kit) => kits.has(kit))
			)
			.map((pack) => pack.file)
	];
}
