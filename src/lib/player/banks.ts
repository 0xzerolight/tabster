// The banks of Tabster's SoundFont beyond General MIDI's bank 0: the build
// fills them (scripts/sounds/build.ts), realism.ts switches to them note by
// note, and the synthesizer's effects (effects/hook.ts) know the muted ones
// by number.

/**
 * Where a program's sounds beyond its own (bank 0) go: the first bank of its
 * further takes and of each technique sound. A take's bank is that plus its
 * number, from 0. No General MIDI, GS or XG file uses these banks for a
 * melodic program.
 */
export const BANKS = { plain: 70, palmMute: 80, dead: 90, harmonic: 100 } as const;

/** The takes a program may have: the banks from one kind of sound to the next. */
export const MAX_TAKES = 10;

/**
 * Where the sounds go that a track may be told to play in place of its
 * program's own (realism.ts `TrackSound`): its strings in pairs, tuned in
 * unison or an octave apart (a twelve-string guitar, a mandolin), and the
 * ukulele, which General MIDI has no program for and tabs write as a nylon
 * guitar. These are the last banks there are, so each has only the takes
 * that fit before the next (`EXTRA_TAKES`).
 */
export const EXTRAS = { unison: 120, octave: 123, ukulele: 126 } as const;
export type Extra = keyof typeof EXTRAS;
export const EXTRA_TAKES: Readonly<Record<Extra, number>> = { unison: 3, octave: 3, ukulele: 2 };

/** The channel General MIDI keeps for drums. */
export const DRUM_CHANNEL = 9;

/**
 * Where the channels of a song's drum tracks start in the synthesizer, one
 * for each track by its index: far above those alphaTab gives the others.
 * alphaTab plays every drum track on `DRUM_CHANNEL`, and a channel has one
 * volume, mute, solo and kit. Each of its MIDI events says which track it is
 * of, by which the synthesizer sorts them out (effects/hook.ts); in the MIDI
 * itself they stay on the drum channel, by which alphaTab tells drums.
 */
export const DRUM_TRACKS = 256;

/** The MIDI channels a track plays on, as a score says them: its bent notes go to the second. */
interface PlaybackInfo {
	primaryChannel: number;
	secondaryChannel: number;
}

/** The channels a track sounds on in the synthesizer: what its volume, mute and solo are set on. */
export function channelsOf(track: {
	readonly index: number;
	readonly playbackInfo: Readonly<PlaybackInfo>;
}): Set<number> {
	const { primaryChannel, secondaryChannel } = track.playbackInfo;
	return new Set(
		[primaryChannel, secondaryChannel].map((channel) =>
			channel === DRUM_CHANNEL ? DRUM_TRACKS + track.index : channel
		)
	);
}

/**
 * The two MIDI channels (main, effects) a new track gets: the lowest two no
 * track uses. Past 16 they go on counting, as alphaTab's importers do.
 */
export function freeChannels(score: {
	readonly tracks: readonly { readonly playbackInfo: Readonly<PlaybackInfo> }[];
}): [number, number] {
	const used = new Set<number>([DRUM_CHANNEL]);
	for (const { playbackInfo } of score.tracks) {
		used.add(playbackInfo.primaryChannel);
		used.add(playbackInfo.secondaryChannel);
	}
	const free: number[] = [];
	for (let channel = 0; free.length < 2; channel++) if (!used.has(channel)) free.push(channel);
	return [free[0], free[1]];
}

/**
 * Takes the melodic tracks off the drums' channel. alphaTab counts the
 * channels of an alphaTex tab's tracks through, so that the fifth one's second
 * is the drums', and leaves it to a track of any file that says so: its bent
 * notes would be drum hits.
 */
export function leaveDrumChannel(score: {
	readonly tracks: readonly {
		readonly isPercussion: boolean;
		readonly playbackInfo: PlaybackInfo;
	}[];
}): void {
	for (const { isPercussion, playbackInfo } of score.tracks) {
		if (isPercussion) continue;
		if (playbackInfo.primaryChannel === DRUM_CHANNEL)
			playbackInfo.primaryChannel = freeChannels(score)[0];
		if (playbackInfo.secondaryChannel === DRUM_CHANNEL)
			playbackInfo.secondaryChannel = freeChannels(score)[0];
	}
}

/**
 * The drum kits of Tabster's sounds, each with General MIDI's program for
 * it: the standard kit every file plays unless it says another, and those a
 * drum track may be told to play in its place, each in a file of its own
 * (sound-files.ts). The build's recipe has exactly these.
 */
export const KITS = { standard: 0, jazz: 32, brush: 40 } as const;
export type Kit = keyof typeof KITS;
export const KIT_SOUNDS = Object.keys(KITS) as Kit[];

/**
 * The program of the kit the metronome and the count-in click with
 * (clicks.ts): past those MIDI can say, so no file's drum track plays it.
 */
export const CLICK_KIT = 128;

/**
 * A sound a string track is told to play in place of its program's own, which
 * no file says: its strings in pairs as a twelve-string guitar's are (the two
 * highest in unison, the others an octave apart), all of them in unison (a
 * mandolin), or a ukulele.
 */
export type StringSound = 'twelve' | 'unison' | 'ukulele';
export const STRING_SOUNDS: readonly StringSound[] = ['twelve', 'unison', 'ukulele'];

/** A sound a track is told to play in place of its own: a string track one of `STRING_SOUNDS`, a drum track a kit. */
export type TrackSound = StringSound | Kit;

export const isKit = (sound: TrackSound): sound is Kit => sound in KITS;

/**
 * The MIDI controllers of Tabster's own, which realism.ts and bends.ts tell
 * the synthesizer with what MIDI has no word for. General MIDI leaves these
 * numbers undefined, and alphaTab ignores what it does not know.
 */
export const CONTROLLERS = {
	/**
	 * On each channel of a track: the channel the track's sound gathers on.
	 * alphaTab plays a track on two channels (bent notes go to the second) and
	 * its synthesizer knows nothing of tracks.
	 */
	bus: 102,
	/**
	 * Right before a note the fretting hand hammers on to its string or pulls
	 * off to: the key that string sounds until then, as `SLUR_FROM` plus how
	 * much higher it is than the new one (0: the string is still). The
	 * synthesizer carries the string's sound on into the new note
	 * (effects/slur.ts).
	 */
	hammer: 103,
	pull: 104,
	/** What a hand does to a sounding note (moves.ts, effects/strings.ts): a slide takes some of its sound, */
	fade: 106,
	/** a vibrato shakes it, */
	shake: 107,
	/** and a wound string scrapes over a fret. */
	scrape: 108
} as const;
export type Slur = 'hammer' | 'pull';
export const SLUR_FROM = 64;
