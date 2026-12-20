// Written by scripts/sounds/build.ts: do not edit.

import type { SoundTable } from './realism';
import type { SoundPack } from './sound-files';

/** Tabster's SoundFont (static/sounds/). Its name changes with its content, so a stored copy never goes stale. */
export const SOUNDFONT = '/sounds/tabster-b23530ba.sf3';

/** The files of its other sounds, each loaded only for a song that plays one of its programs (sound-files.ts). */
export const PACKS: readonly SoundPack[] = [
	{ file: '/sounds/keys-ac0ce50c.sf3', programs: [0, 1, 2, 3, 4, 5, 6, 7] }
];

/** Decibels each program with an amp (effects/voicings.ts) is turned up after it, to the level of the others. */
export const TRIMS: Record<number, number> = {
	'26': 5.4,
	'27': 4.2,
	'28': 9.3,
	'29': -4.8,
	'30': -5.1
};

/** Each program's sounds beyond its own: the banks of its takes and technique sounds, which realism.ts switches to. */
export const SOUNDS: SoundTable = {
	'24': {
		tails: [6, 6, 6],
		banks: {
			plain: [0, 71, 72],
			palmMute: [80, 81, 82],
			dead: [90, 91, 92],
			legato: [110, 111, 112],
			harmonic: [100]
		},
		layers: [72]
	},
	'25': {
		tails: [6, 6, 6],
		banks: {
			plain: [0, 71, 72],
			palmMute: [80, 81, 82],
			dead: [90, 91, 92],
			legato: [110, 111, 112],
			harmonic: [100]
		},
		layers: [72]
	},
	'26': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83],
			legato: [110, 111, 112, 113],
			harmonic: [100]
		},
		layers: [72]
	},
	'27': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83],
			legato: [110, 111, 112, 113],
			harmonic: [100]
		},
		layers: [72]
	},
	'28': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83],
			legato: [110, 111, 112, 113],
			harmonic: [100]
		},
		layers: [72]
	},
	'29': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83],
			legato: [110, 111, 112, 113]
		},
		layers: [72]
	},
	'30': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83],
			legato: [110, 111, 112, 113]
		},
		layers: [72]
	},
	'31': { banks: { plain: [0], palmMute: [80], dead: [90], legato: [110] } },
	'32': { banks: { plain: [0], palmMute: [80], dead: [90], legato: [110], harmonic: [100] } },
	'33': {
		tails: [4, 4, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83],
			legato: [110, 111, 112, 113],
			harmonic: [100]
		},
		layers: [72]
	},
	'34': {
		tails: [4, 4, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83],
			legato: [110, 111, 112, 113],
			harmonic: [100]
		},
		layers: [72]
	},
	'35': { banks: { plain: [0], palmMute: [80], dead: [90], legato: [110], harmonic: [100] } },
	'36': { banks: { plain: [0], palmMute: [80], dead: [90], legato: [110], harmonic: [100] } },
	'37': { banks: { plain: [0], palmMute: [80], dead: [90], legato: [110], harmonic: [100] } },
	'38': { banks: { plain: [0], palmMute: [80], dead: [90], legato: [110], harmonic: [100] } },
	'39': { banks: { plain: [0], palmMute: [80], dead: [90], legato: [110], harmonic: [100] } }
};
