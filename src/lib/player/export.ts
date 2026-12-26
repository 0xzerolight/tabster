// Downloads made in the browser from the loaded score. To add a format, add
// an entry to EXPORTS; the download menu lists them in this order. The
// original file is not here: the server sends it (GET /api/tabs/[id]/file).

import * as alphaTab from '@coderline/alphatab';
import { DRUM_CHANNEL } from './banks';
import type { Mp3Request, Mp3Response } from './mp3';
import { withFileWidths } from './empty-bars';
import { exportGp7 } from './gp7';
import type { TabPlayer } from './player.svelte';
import type { SynthChunk, SynthMix, SynthRequest, SynthResponse } from './synth-export';
import { toPcm16, wavHeader } from './wav';

export type ExportFormat = 'gp' | 'midi' | 'wav' | 'mp3';

export interface ExportInfo {
	/** The menu entry. */
	label: string;
	extension: string;
	type: string;
	/** Whether the synthesizer must be ready (its SoundFont is used). */
	needsAudio: boolean;
	/**
	 * Makes the file, in parts that follow each other. A slow format tells
	 * `progress` how far it is, 0 to 1, and stops with an error on `signal`.
	 */
	build: (
		player: TabPlayer,
		progress: (done: number) => void,
		signal: AbortSignal
	) => Promise<BlobPart[]>;
}

/** The sample rate of WAV and MP3 downloads. */
export const WAV_SAMPLE_RATE = 44100;

export const EXPORTS: Record<ExportFormat, ExportInfo> = {
	gp: {
		label: 'Guitar Pro',
		extension: 'gp',
		type: 'application/x-guitar-pro',
		needsAudio: false,
		build: (player) => {
			const score = requireScore(player);
			// The file keeps its own sync points, not an attached source's.
			return Promise.resolve([
				player.withFileSyncPoints(() => exportGp7(score, player.api.settings))
			]);
		}
	},
	midi: {
		label: 'MIDI',
		extension: 'mid',
		type: 'audio/midi',
		needsAudio: false,
		build: (player) => {
			const midi = new alphaTab.midi.MidiFile();
			midi.format = alphaTab.midi.MidiFileFormat.MultiTrack;
			const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true);
			new alphaTab.midi.MidiFileGenerator(
				requireScore(player),
				player.api.settings,
				handler
			).generate();
			shareChannels(midi, requireScore(player));
			return Promise.resolve([new Uint8Array(midi.toBinary())]);
		}
	},
	wav: {
		label: 'WAV audio',
		extension: 'wav',
		type: 'audio/wav',
		needsAudio: true,
		build: async (player, progress, signal) => {
			// Each chunk is made 16-bit as it comes: a long song's floats are never all held.
			const chunks: Uint8Array<ArrayBuffer>[] = [];
			let samples = 0;
			for await (const chunk of synthAudio(player, signal)) {
				chunks.push(toPcm16(chunk.samples));
				samples += chunk.samples.length;
				progress(done(chunk));
			}
			return [wavHeader(samples, { sampleRate: WAV_SAMPLE_RATE, channels: 2 }), ...chunks];
		}
	},
	mp3: {
		label: 'MP3 audio',
		extension: 'mp3',
		type: 'audio/mpeg',
		needsAudio: true,
		// The WAV's audio, encoded in a worker while it renders; progress counts encoded chunks.
		build: async (player, progress, signal) => {
			const encoder = new Mp3Job(WAV_SAMPLE_RATE, progress, signal);
			try {
				for await (const chunk of synthAudio(player, signal))
					encoder.add(chunk.samples, done(chunk));
				return [await encoder.finish()];
			} finally {
				encoder.close();
			}
		}
	}
};

/**
 * One MP3 encoding in its own worker (mp3.worker.ts), which loads the encoder:
 * nothing of it is fetched until an MP3 is made.
 */
class Mp3Job {
	#worker = new Worker(new URL('./mp3.worker.ts', import.meta.url), { type: 'module' });
	/** How far into the song each chunk sent ends, 0 to 1. */
	#ends: number[] = [];
	#result: Promise<Uint8Array<ArrayBuffer>>;

	constructor(sampleRate: number, progress: (done: number) => void, signal: AbortSignal) {
		this.#result = new Promise((resolve, reject) => {
			signal.addEventListener('abort', () => reject(signal.reason as Error));
			this.#worker.onmessage = (event: MessageEvent<Mp3Response>) => {
				const message = event.data;
				if (message.type === 'encoded') progress(Math.min(1, this.#ends[message.chunks - 1] ?? 0));
				else if (message.type === 'done') resolve(message.bytes);
				else reject(new Error(message.message));
			};
			this.#worker.onerror = (event) => {
				event.preventDefault();
				reject(new Error(event.message || 'the MP3 encoder could not start'));
			};
		});
		// A failure before `finish` is awaited is reported there.
		this.#result.catch(() => {});
		this.#post({ type: 'start', sampleRate });
	}

	/** Hands over a copy of a rendered chunk (the copy's buffer moves to the worker). */
	add(samples: Float32Array, end: number): void {
		this.#ends.push(end);
		const copy = samples.slice();
		this.#post({ type: 'chunk', samples: copy }, [copy.buffer]);
	}

	finish(): Promise<Uint8Array<ArrayBuffer>> {
		this.#post({ type: 'finish' });
		return this.#result;
	}

	close(): void {
		this.#worker.terminate();
	}

	#post(request: Mp3Request, transfer: Transferable[] = []): void {
		this.#worker.postMessage(request, transfer);
	}
}

/** The channels a MIDI file has beside the drums'. */
const CHANNELS = Array.from({ length: 16 }, (_, channel) => channel).filter(
	(channel) => channel !== DRUM_CHANNEL
);

/**
 * Gives out a file's sixteen channels. alphaTab takes two for each track, the
 * second for bent notes, and counts on past the sixteenth: in the file those
 * are the first ones again, and a track plays with another one's instrument.
 * Here each track has one of its own and, while there are some left, a second
 * one if it plays there. Only with more tracks than channels do those of the
 * same instrument share.
 */
function shareChannels(midi: alphaTab.midi.MidiFile, score: alphaTab.model.Score): void {
	const events = midi.tracks.flatMap((track) => track.events) as (alphaTab.midi.MidiEvent & {
		channel?: number;
	})[];
	const played = new Set<number | undefined>();
	for (const event of events)
		if (event instanceof alphaTab.midi.NoteOnEvent) played.add(event.channel);

	const tracks = score.tracks.filter(
		({ playbackInfo }) => playbackInfo.primaryChannel !== DRUM_CHANNEL
	);
	const free = [...CHANNELS];
	const byProgram = new Map<number, number>();
	/** By track, as a melodic one's second channel may be the drums' (alphaTex). */
	const first = new Map<number, number>();
	const second = new Map<number, number>();
	tracks.forEach(({ index, playbackInfo: { program } }, place) => {
		const shared = tracks.length > CHANNELS.length ? byProgram.get(program) : undefined;
		const channel = shared ?? free.shift() ?? CHANNELS[place % CHANNELS.length];
		byProgram.set(program, channel);
		first.set(index, channel);
	});
	for (const { index, playbackInfo } of tracks) {
		const { primaryChannel, secondaryChannel } = playbackInfo;
		if (secondaryChannel === primaryChannel || secondaryChannel === DRUM_CHANNEL) continue;
		const channel = played.has(secondaryChannel) ? free.shift() : undefined;
		if (channel !== undefined) second.set(index, channel);
	}
	for (const event of events) {
		const channel = first.get(event.track);
		if (event.channel === undefined || channel === undefined) continue;
		const { primaryChannel } = score.tracks[event.track].playbackInfo;
		event.channel =
			event.channel === primaryChannel ? channel : (second.get(event.track) ?? channel);
	}
}

function requireScore(player: TabPlayer) {
	const score = player.score;
	if (!score) throw new Error('No tab is loaded.');
	return score;
}

/**
 * The song as the player plays it, chunk by chunk, rendered in a worker of its
 * own (synth-export.worker.ts). Mixed as the mixer has it: track volumes,
 * mutes, solos, pitch shift and master volume, without the metronome. The
 * speed is the file's: alphaTab's export has no speed option.
 */
async function* synthAudio(player: TabPlayer, signal: AbortSignal): AsyncGenerator<SynthChunk> {
	const score = requireScore(player);
	const job = new SynthJob(signal);
	try {
		await job.ask({
			type: 'start',
			score: withFileWidths(score, () => alphaTab.model.JsonConverter.scoreToJsObject(score)),
			settings: alphaTab.model.JsonConverter.settingsToJsObject(player.api.settings),
			mix: synthMix(player),
			soundFiles: player.soundFiles,
			trackSounds: player.trackSounds
		});
		for (;;) {
			const answer = await job.ask({ type: 'render', milliseconds: 500 });
			if (answer.type !== 'chunk' || !answer.chunk) return;
			yield answer.chunk;
		}
	} finally {
		job.close();
	}
}

/** How far into the song a chunk ends, 0 to 1. */
function done(chunk: SynthChunk): number {
	return chunk.endTime > 0 ? Math.min(1, chunk.currentTime / chunk.endTime) : 0;
}

function synthMix(player: TabPlayer): SynthMix {
	const soloed = player.mixer.some((mix) => mix.solo);
	const trackVolume = new Map<number, number>();
	const trackPitch = new Map<number, number>();
	for (const track of player.tracks) {
		const mix = player.mixer[track.index];
		const audible = !mix.mute && (!soloed || mix.solo);
		trackVolume.set(track.index, audible ? mix.volume / 100 : 0);
		if (!track.isPercussion) trackPitch.set(track.index, player.state.pitch);
	}
	return {
		sampleRate: WAV_SAMPLE_RATE,
		masterVolume: player.preferences.masterVolume / 100,
		trackVolume,
		trackPitch
	};
}

/** The synthesizer's worker: one request at a time, each answered once. */
class SynthJob {
	#worker = new Worker(new URL('./synth-export.worker.ts', import.meta.url), { type: 'module' });
	#waiting: { resolve: (answer: SynthResponse) => void; reject: (error: Error) => void } | null =
		null;
	#failure: Error | null = null;

	constructor(signal: AbortSignal) {
		signal.addEventListener('abort', () => this.#fail(signal.reason as Error));
		this.#worker.onmessage = (event: MessageEvent<SynthResponse>) => {
			const answer = event.data;
			if (answer.type === 'error') this.#fail(new Error(answer.message));
			else this.#settle()?.resolve(answer);
		};
		this.#worker.onerror = (event) => {
			event.preventDefault();
			this.#fail(new Error(event.message || 'the synthesizer could not start'));
		};
	}

	ask(request: SynthRequest): Promise<SynthResponse> {
		if (this.#failure) return Promise.reject(this.#failure);
		return new Promise((resolve, reject) => {
			this.#waiting = { resolve, reject };
			this.#worker.postMessage(request);
		});
	}

	close(): void {
		this.#worker.terminate();
	}

	#fail(error: Error): void {
		this.#failure = error;
		this.#settle()?.reject(error);
	}

	#settle() {
		const waiting = this.#waiting;
		this.#waiting = null;
		return waiting;
	}
}

/** Hands a file, in parts, to the browser as a download. */
export function saveFile(parts: BlobPart[], filename: string, type: string): void {
	const url = URL.createObjectURL(new Blob(parts, { type }));
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	document.body.append(link);
	link.click();
	link.remove();
	// The download has started from the URL by now; give it a moment before freeing it.
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
