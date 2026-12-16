// The song as Tabster's synthesizer plays it, rendered offline: for the WAV
// and MP3 downloads (in synth-export.worker.ts) and for the sounds bench
// (scripts/sounds/listen.ts). alphaTab's own `exportAudio` would generate its
// MIDI anew, without the playing realism playback gets (realism.ts), and
// without the live player's worker it reloads that player's SoundFont.
//
// alphaTab's core module, not its main one: in a worker, the main module
// would make itself alphaTab's worker and bring alphaTab's own worker chunks.

import * as alphaTab from '@coderline/alphatab/core';
import { rewriteMidi, type VariantTable } from './realism';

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

/** What the page sends the worker: `start` once, then `render` for each chunk. */
export type SynthRequest =
	| { type: 'start'; score: unknown; settings: unknown; mix: SynthMix }
	| { type: 'render'; milliseconds: number };

/** What the worker answers: `started`, then each chunk (null once the song is done), or a failure. */
export type SynthResponse =
	| { type: 'started' }
	| { type: 'chunk'; chunk: SynthChunk | null }
	| { type: 'error'; message: string };

/**
 * The MIDI the player plays for a score, with its generator (tick lookup,
 * sync points, transpositions). Without `variants` it is alphaTab's as made.
 */
export function songMidi(
	score: alphaTab.model.Score,
	settings: alphaTab.Settings,
	variants: VariantTable | null
) {
	const midi = new alphaTab.midi.MidiFile();
	const generator = new alphaTab.midi.MidiFileGenerator(
		score,
		settings,
		new alphaTab.midi.AlphaSynthMidiFileHandler(midi)
	);
	generator.applyTranspositionPitches = false;
	generator.generate();
	if (variants) rewriteMidi(midi, score, generator.tickLookup, variants);
	return { midi, generator };
}

/** Renders the song (see `songMidi`) with the given SoundFonts and mix, chunk by chunk. */
export function songExporter(
	score: alphaTab.model.Score,
	settings: alphaTab.Settings,
	soundFonts: Uint8Array[],
	mix: SynthMix,
	variants: VariantTable | null
): alphaTab.synth.IAlphaSynthAudioExporter {
	const { midi, generator } = songMidi(score, settings, variants);
	const options = new alphaTab.synth.AudioExportOptions();
	options.sampleRate = mix.sampleRate;
	options.masterVolume = mix.masterVolume;
	options.metronomeVolume = 0;
	options.soundFonts = soundFonts;
	// The synthesizer mixes by channel: each track has two, as in alphaTab's exportAudio.
	for (const track of score.tracks) {
		const volume = mix.trackVolume.get(track.index);
		const pitch = mix.trackPitch.get(track.index);
		for (const channel of [
			track.playbackInfo.primaryChannel,
			track.playbackInfo.secondaryChannel
		]) {
			if (volume !== undefined) options.trackVolume.set(channel, volume);
			if (pitch !== undefined) options.trackTranspositionPitches.set(channel, pitch);
		}
	}
	const synth = new alphaTab.synth.AlphaSynth(silentOutput(mix.sampleRate), 500);
	return synth.exportAudio(options, midi, generator.syncPoints, generator.transpositionPitches);
}

/** An output that plays nothing: the synthesizer is only used for its offline export. */
function silentOutput(sampleRate: number): alphaTab.synth.ISynthOutput {
	const emitter = { on: () => () => {}, off: () => {} };
	return {
		sampleRate,
		ready: emitter,
		samplesPlayed: emitter,
		sampleRequest: emitter,
		open: () => {},
		play: () => {},
		pause: () => {},
		destroy: () => {},
		addSamples: () => {},
		resetSamples: () => {},
		activate: () => {}
	} as unknown as alphaTab.synth.ISynthOutput;
}
