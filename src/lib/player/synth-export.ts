// The song as Tabster's synthesizer plays it, rendered offline: for the WAV
// and MP3 downloads (in synth-export.worker.ts) and for the sounds bench
// (scripts/sounds/listen.ts). alphaTab's own `exportAudio` would generate its
// MIDI anew, without the playing realism playback gets (realism.ts), and
// without the live player's worker it reloads that player's SoundFont.
//
// alphaTab's core module, not its main one: in a worker, the main module
// would make itself alphaTab's worker and bring alphaTab's own worker chunks.

import * as alphaTab from '@coderline/alphatab/core';
import { channelsOf } from './banks';
import type { AmpSettings } from './effects/amp';
import { effectsOf, installEffects, silentOutput } from './effects/hook';
import { BLOCK, Tail, type Synthesizer } from './effects/tail';
import { rewriteMidi, type SoundTable, type TrackSounds } from './realism';

// The same effects as the player's synthesizer has (vite.config.ts).
installEffects(alphaTab);

/** How the song is mixed: volumes from 0 to 1 and pitch shifts in semitones, by track index. */
export interface SynthMix {
	sampleRate: number;
	masterVolume: number;
	trackVolume: ReadonlyMap<number, number>;
	trackPitch: ReadonlyMap<number, number>;
}

/** One rendered piece: interleaved stereo samples, and how far into the song it ends. */
export interface SynthChunk {
	samples: Float32Array;
	currentTime: number;
	endTime: number;
}

/**
 * What the page sends the worker: `start` once (with the files of the sounds
 * the song needs, see sound-files.ts), then `render` for each chunk.
 */
export type SynthRequest =
	| {
			type: 'start';
			score: unknown;
			settings: unknown;
			mix: SynthMix;
			soundFiles: string[];
			trackSounds: TrackSounds;
	  }
	| { type: 'render'; milliseconds: number };

/** What the worker answers: `started`, then each chunk (null once the song is done), or a failure. */
export type SynthResponse =
	| { type: 'started' }
	| { type: 'chunk'; chunk: SynthChunk | null }
	| { type: 'error'; message: string };

/**
 * The MIDI the player plays for a score, with its generator (tick lookup,
 * sync points, transpositions). Without `sounds` (the SoundFont's, see
 * realism.ts) it is alphaTab's as made; `trackSounds` are the tracks told to
 * play another sound than their program's.
 */
export function songMidi(
	score: alphaTab.model.Score,
	settings: alphaTab.Settings,
	sounds: SoundTable | null,
	trackSounds?: TrackSounds
) {
	const midi = new alphaTab.midi.MidiFile();
	const generator = new alphaTab.midi.MidiFileGenerator(
		score,
		settings,
		new alphaTab.midi.AlphaSynthMidiFileHandler(midi)
	);
	generator.applyTranspositionPitches = false;
	generator.generate();
	if (sounds) rewriteMidi(midi, score, generator.tickLookup, sounds, trackSounds);
	return { midi, generator };
}

/** The song's audio, chunk by chunk: `render` answers undefined once it has all been made. */
export interface SongExporter {
	render(milliseconds: number): SynthChunk | undefined;
	/** alphaTab's synthesizer that plays it (internal to alphaTab), for the bench and the tests. */
	synthesizer: unknown;
}

/** How a render differs from what the player plays. */
export interface RenderOptions {
	/** Leaves out the room and the limiter, for measuring a sound. */
	dry?: boolean;
	/** The levels of the programs with an amp (sound-set.ts `TRIMS`), for another SoundFont than the app's. */
	trims?: Readonly<Record<number, number>>;
	/** Amps to try in place of some programs' own (effects/hook.ts `amps`), on the sound bench. */
	amps?: Readonly<Record<number, AmpSettings>>;
	/** The tracks told to play another sound than their program's (realism.ts). */
	trackSounds?: TrackSounds;
	/** Has the metronome click, for measuring its sound. */
	metronome?: boolean;
}

/**
 * Renders the song (see `songMidi`) with the given SoundFonts and mix, chunk
 * by chunk.
 */
export function songExporter(
	score: alphaTab.model.Score,
	settings: alphaTab.Settings,
	soundFonts: Uint8Array[],
	mix: SynthMix,
	sounds: SoundTable | null,
	{ dry = false, trims, amps, trackSounds, metronome = false }: RenderOptions = {}
): SongExporter {
	const { midi, generator } = songMidi(score, settings, sounds, trackSounds);
	const options = new alphaTab.synth.AudioExportOptions();
	options.sampleRate = mix.sampleRate;
	options.masterVolume = mix.masterVolume;
	options.metronomeVolume = metronome ? 1 : 0;
	options.soundFonts = soundFonts;
	// The synthesizer mixes by channel, as in alphaTab's exportAudio.
	for (const track of score.tracks) {
		const volume = mix.trackVolume.get(track.index);
		const pitch = mix.trackPitch.get(track.index);
		for (const channel of channelsOf(track)) {
			if (volume !== undefined) options.trackVolume.set(channel, volume);
			if (pitch !== undefined) options.trackTranspositionPitches.set(channel, pitch);
		}
	}
	const synth = new alphaTab.synth.AlphaSynth(silentOutput(mix.sampleRate), 500);
	const exporter = synth.exportAudio(
		options,
		midi,
		generator.syncPoints,
		generator.transpositionPitches
	);
	const synthesizer = (exporter as unknown as { _synth: Synthesizer })._synth;
	const effects = effectsOf(synthesizer);
	effects.room = !dry;
	effects.limiter = !dry;
	if (trims) effects.trims = trims;
	if (amps) effects.amps = amps;

	let end = 0;
	const tail = dry ? null : new Tail(mix.sampleRate);
	return {
		synthesizer,
		render(milliseconds) {
			const chunk = exporter.render(milliseconds);
			if (chunk) {
				end = chunk.endTime;
				return chunk;
			}
			if (!tail || tail.over) return undefined;
			// The song is over and alphaTab has stopped its voices: what the effects still hold.
			const samples = tail.render(
				synthesizer,
				Math.ceil(((milliseconds / 1000) * mix.sampleRate) / BLOCK)
			);
			return { samples, currentTime: end, endTime: end };
		}
	};
}
