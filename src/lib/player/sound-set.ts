// Written by scripts/sounds/build.ts: do not edit.

import type { SoundTable } from './realism';

/** Tabster's SoundFont (static/sounds/). Its name changes with its content, so a stored copy never goes stale. */
export const SOUNDFONT = '/sounds/tabster-f5694292.sf3';

/** Decibels each program with an amp (effects/voicings.ts) is turned up after it, to the level of the others. */
export const TRIMS: Record<number, number> = {
	'26': 5.4,
	'27': 2.8,
	'28': 8.6,
	'29': -4.1,
	'30': -4.3
};

/** Each program's sounds beyond its own: the banks of its takes and technique sounds, which realism.ts switches to. */
export const SOUNDS: SoundTable = {
	'24': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'25': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'26': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			palmMute: [80, 81, 82, 83],
			dead: [90, 91, 92, 93],
			harmonic: [100]
		}
	},
	'27': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			palmMute: [80, 81, 82, 83],
			dead: [90, 91, 92, 93],
			harmonic: [100]
		}
	},
	'28': {
		tails: [6, 6, 3, 3],
		banks: {
			plain: [0, 71, 72, 73],
			palmMute: [80, 81, 82, 83],
			dead: [90, 91, 92, 93],
			harmonic: [100]
		}
	},
	'29': {
		tails: [6, 6, 3, 3],
		banks: { plain: [0, 71, 72, 73], palmMute: [80, 81, 82, 83], dead: [90, 91, 92, 93] }
	},
	'30': {
		tails: [6, 6, 3, 3],
		banks: { plain: [0, 71, 72, 73], palmMute: [80, 81, 82, 83], dead: [90, 91, 92, 93] }
	},
	'31': { banks: { plain: [0], palmMute: [80], dead: [90] } },
	'32': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'33': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'34': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'35': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'36': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'37': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'38': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } },
	'39': { banks: { plain: [0], palmMute: [80], dead: [90], harmonic: [100] } }
};
