// Written by scripts/sounds/build.ts: do not edit.

/** Tabster's SoundFont (static/sounds/). Its name changes with its content, so a stored copy never goes stale. */
export const SOUNDFONT = '/sounds/tabster-d082d688.sf3';

/** The banks holding each program's technique sounds, which realism.ts switches to. */
export const VARIANTS: Readonly<
	Record<number, Readonly<Partial<Record<'palmMute' | 'dead' | 'harmonic', number>>>>
> = {
	'24': { palmMute: 101, dead: 102, harmonic: 103 },
	'25': { palmMute: 101, dead: 102, harmonic: 103 },
	'26': { palmMute: 101, dead: 102, harmonic: 103 },
	'27': { palmMute: 101, dead: 102, harmonic: 103 },
	'28': { palmMute: 101, dead: 102, harmonic: 103 },
	'29': { palmMute: 101, dead: 102, harmonic: 103 },
	'30': { palmMute: 101, dead: 102, harmonic: 103 },
	'31': { palmMute: 101, dead: 102 },
	'32': { palmMute: 101, dead: 102, harmonic: 103 },
	'33': { palmMute: 101, dead: 102, harmonic: 103 },
	'34': { palmMute: 101, dead: 102, harmonic: 103 },
	'35': { palmMute: 101, dead: 102, harmonic: 103 },
	'36': { palmMute: 101, dead: 102, harmonic: 103 },
	'37': { palmMute: 101, dead: 102, harmonic: 103 },
	'38': { palmMute: 101, dead: 102, harmonic: 103 },
	'39': { palmMute: 101, dead: 102, harmonic: 103 }
};
