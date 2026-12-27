// Written by scripts/sounds/build.ts: do not edit.

import type { SoundTable } from './realism';
import type { SoundPack } from './sound-files';

/** Tabster's SoundFont (static/sounds/). Its name changes with its content, so a stored copy never goes stale. */
export const SOUNDFONT = '/sounds/tabster-613ac1da.sf3';

/** The clicks of the metronome and the count-in (clicks.ts), which every song loads too. */
export const CLICKS = '/sounds/clicks-7d82666e.sf3';

/** The files of its other sounds, each loaded only for a song that plays one of its programs (sound-files.ts). */
export const PACKS: readonly SoundPack[] = [
	{
		file: '/sounds/keys-bc03f5fb.sf3',
		programs: [0, 1, 2, 3, 4, 5, 6, 9, 11, 12, 13, 16, 17, 18, 19, 21, 22, 23]
	},
	{
		file: '/sounds/orchestra-1109be4c.sf3',
		programs: [40, 43, 44, 45, 46, 48, 49, 56, 57, 58, 59, 60, 66, 68, 70, 71, 72, 73, 74, 79]
	},
	{
		file: '/sounds/synths-5de45b51.sf3',
		programs: [38, 39, 50, 51, 80, 82, 86, 87, 88, 91, 92, 95]
	},
	{ file: '/sounds/jazz-44d01a9f.sf3', programs: [], kits: [32] },
	{ file: '/sounds/brush-329ca322.sf3', programs: [], kits: [40] }
];

/** Decibels each program with an amp (effects/voicings.ts) is turned up after it, to the level of the others. */
export const TRIMS: Record<number, number> = {
	'26': 5.4,
	'27': 4.2,
	'28': 14.1,
	'29': -4.8,
	'30': -5,
	'31': -4.6
};

/** Each program's sounds beyond its own: the banks of its takes and technique sounds, which realism.ts switches to. */
export const SOUNDS: SoundTable = {
	'0': { banks: { plain: [0] }, layers: [56, 88, 104] },
	'1': { banks: { plain: [0] }, layers: [56, 88, 104] },
	'2': { banks: { plain: [0] }, layers: [56, 88, 104] },
	'3': { banks: { plain: [0] }, layers: [56, 88, 104] },
	'4': { banks: { plain: [0] }, layers: [48, 73, 96, 112] },
	'5': { banks: { plain: [0] }, layers: [72, 104] },
	'6': { banks: { plain: [0] } },
	'9': { banks: { plain: [0] }, layers: [72] },
	'11': { banks: { plain: [0] }, layers: [72] },
	'12': { banks: { plain: [0] }, layers: [72] },
	'13': { banks: { plain: [0] }, layers: [72] },
	'16': { banks: { plain: [0] } },
	'17': { banks: { plain: [0] } },
	'18': { banks: { plain: [0] } },
	'19': { banks: { plain: [0] } },
	'21': { banks: { plain: [0] } },
	'22': { banks: { plain: [0] } },
	'23': { banks: { plain: [0] } },
	'24': {
		tails: [6, 6, 6],
		banks: { plain: [0, 71, 72], palmMute: [80, 81, 82], dead: [90, 91, 92], harmonic: [100] },
		layers: [72],
		recorded: { palmMute: [1, 1, 1] },
		extras: { ukulele: { tails: [3.5, 3.5], banks: [126, 127] } }
	},
	'25': {
		tails: [6, 6, 6],
		banks: { plain: [0, 71, 72], palmMute: [80, 81, 82], dead: [90, 91, 92], harmonic: [100] },
		layers: [72],
		recorded: { palmMute: [1, 1, 1] },
		extras: {
			unison: { tails: [6, 6, 6], banks: [120, 121, 122], layers: [72] },
			octave: { tails: [6, 6, 6], banks: [123, 124, 125], layers: [72] }
		}
	},
	'26': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83, 84, 85],
			harmonic: [100]
		},
		layers: [72],
		recorded: { dead: [0.5, 0.5, 0.5, 0.5], palmMute: [1, 1, 1, 1, 1, 1] }
	},
	'27': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83, 84, 85],
			harmonic: [100]
		},
		layers: [72],
		recorded: { dead: [0.5, 0.5, 0.5, 0.5], palmMute: [1, 1, 1, 1, 1, 1] },
		extras: {
			unison: { tails: [6, 6, 3], banks: [120, 121, 122], layers: [72] },
			octave: { tails: [6, 6, 3], banks: [123, 124, 125], layers: [72] }
		}
	},
	'28': {
		tails: [1, 1, 1, 1, 1, 1],
		banks: {
			plain: [0, 71, 72, 73, 74, 75],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82, 83, 84, 85],
			harmonic: [100]
		},
		recorded: { dead: [0.5, 0.5, 0.5, 0.5], palmMute: [1, 1, 1, 1, 1, 1] }
	},
	'29': {
		tails: [6, 6, 3, 3],
		banks: { plain: [0, 71, 72, 73], dead: [90, 91, 92, 93], palmMute: [80, 81, 82, 83, 84, 85] },
		layers: [72],
		recorded: { dead: [0.5, 0.5, 0.5, 0.5], palmMute: [1, 1, 1, 1, 1, 1] }
	},
	'30': {
		tails: [6, 6, 3, 3],
		banks: { plain: [0, 71, 72, 73], dead: [90, 91, 92, 93], palmMute: [80, 81, 82, 83, 84, 85] },
		layers: [72],
		recorded: { dead: [0.5, 0.5, 0.5, 0.5], palmMute: [1, 1, 1, 1, 1, 1] }
	},
	'31': {
		tails: [6, 6, 3, 3],
		banks: { plain: [0, 71, 72, 73], palmMute: [80, 81, 82, 83], dead: [90, 91, 92, 93] },
		layers: [72]
	},
	'32': {
		tails: [4, 2.5, 2.5],
		banks: { plain: [0, 71, 72], palmMute: [80, 81, 82], dead: [90, 91, 92], harmonic: [100] },
		layers: [72]
	},
	'33': {
		tails: [4, 4, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82],
			harmonic: [100]
		},
		layers: [72],
		recorded: { dead: [0.8, 0.8, 0.8, 0.8], palmMute: [1.5, 1.5, 1.5] }
	},
	'34': {
		tails: [4, 4, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			dead: [90, 91, 92, 93],
			palmMute: [80, 81, 82],
			harmonic: [100]
		},
		layers: [72],
		recorded: { dead: [0.8, 0.8, 0.8, 0.8], palmMute: [1.5, 1.5, 1.5] }
	},
	'35': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'36': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'37': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'38': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'39': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'40': { banks: { plain: [0] }, layers: [72] },
	'43': { banks: { plain: [0] }, layers: [72] },
	'44': { banks: { plain: [0] } },
	'45': { tails: [2.5, 2.5], banks: { plain: [0, 71] }, layers: [72] },
	'46': { banks: { plain: [0] } },
	'48': { banks: { plain: [0] }, layers: [72] },
	'49': { banks: { plain: [0] }, layers: [72] },
	'50': { banks: { plain: [0] } },
	'51': { banks: { plain: [0] } },
	'56': { banks: { plain: [0] }, layers: [72] },
	'57': { banks: { plain: [0] }, layers: [72] },
	'58': { banks: { plain: [0] }, layers: [72] },
	'59': { banks: { plain: [0] }, layers: [72] },
	'60': { banks: { plain: [0] }, layers: [72] },
	'66': { banks: { plain: [0] }, layers: [88] },
	'68': { banks: { plain: [0] }, layers: [72] },
	'70': { banks: { plain: [0] }, layers: [72] },
	'71': { banks: { plain: [0] }, layers: [72] },
	'72': { banks: { plain: [0] } },
	'73': { banks: { plain: [0] } },
	'74': { banks: { plain: [0] } },
	'79': { banks: { plain: [0] } },
	'80': { banks: { plain: [0] } },
	'82': { banks: { plain: [0] } },
	'86': { banks: { plain: [0] } },
	'87': { banks: { plain: [0] } },
	'88': { banks: { plain: [0] } },
	'91': { banks: { plain: [0] } },
	'92': { banks: { plain: [0] } },
	'95': { banks: { plain: [0] } }
};
