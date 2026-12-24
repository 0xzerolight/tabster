import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { EXPORTS } from './export';
import { FileExport } from './file-export.svelte';
import type { Mp3Request, Mp3Response } from './mp3';
import type { TabPlayer } from './player.svelte';
import type { SynthRequest, SynthResponse } from './synth-export';
import { WAV_HEADER_BYTES } from './wav';

// The audio downloads, with stand-ins for the workers that render and encode
// them: what comes back is what the browser saves.

/** The rendered song: each chunk the synthesizer's worker answers with. */
let song: Float32Array[] = [];
/** After the song's chunks the synthesizer's worker says nothing more, or fails. */
let then: 'end' | 'hang' | 'fail' = 'end';

class FakeWorker {
	static made: FakeWorker[] = [];
	onmessage: ((event: { data: SynthResponse | Mp3Response }) => void) | null = null;
	onerror: unknown = null;
	closed = false;
	#rendered = 0;
	#encoded = 0;

	constructor() {
		FakeWorker.made.push(this);
	}

	postMessage(request: SynthRequest | Mp3Request): void {
		queueMicrotask(() => {
			const data = this.closed ? null : this.#answer(request);
			if (data) this.onmessage?.({ data });
		});
	}

	#answer(request: SynthRequest | Mp3Request): SynthResponse | Mp3Response | null {
		if (request.type === 'chunk') return { type: 'encoded', chunks: ++this.#encoded };
		if (request.type === 'finish') return { type: 'done', bytes: new Uint8Array(this.#encoded) };
		if (request.type === 'start') return 'score' in request ? { type: 'started' } : null;
		const samples = song[this.#rendered++];
		if (!samples && then === 'hang') return null;
		if (!samples && then === 'fail') return { type: 'error', message: 'no room' };
		if (!samples) return { type: 'chunk', chunk: null };
		return {
			type: 'chunk',
			chunk: { samples, currentTime: this.#rendered, endTime: song.length }
		};
	}

	terminate(): void {
		this.closed = true;
	}
}

/** A player with a song loaded, as the exports see it. */
function fakePlayer(): TabPlayer {
	const settings = new alphaTab.Settings();
	const score = alphaTab.importer.ScoreLoader.loadAlphaTex('3.3.4 5.3 7.3 8.3', settings);
	return {
		score,
		api: { settings },
		mixer: [{ volume: 100, mute: false, solo: false }],
		tracks: [{ index: 0, isPercussion: false }],
		state: { pitch: 0 },
		preferences: { masterVolume: 100 },
		soundFiles: [],
		trackSounds: {},
		renewMidi: vi.fn()
	} as unknown as TabPlayer;
}

/** The names of the files handed to the browser. */
let saved: string[] = [];

beforeEach(() => {
	FakeWorker.made = [];
	then = 'end';
	saved = [];
	vi.stubGlobal('Worker', FakeWorker);
	const link = { download: '', click: () => saved.push(link.download), remove: () => {} };
	vi.stubGlobal('document', { createElement: () => link, body: { append: () => {} } });
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

const closed = () => FakeWorker.made.map((worker) => worker.closed);

describe('the WAV download', () => {
	it('is a header and each chunk as 16-bit samples, as it was rendered', async () => {
		song = [new Float32Array([0, 1, -1, 0.5]), new Float32Array([2, -2])];
		const progress: number[] = [];
		const { signal } = new AbortController();
		const parts = await EXPORTS.wav.build(fakePlayer(), (done) => progress.push(done), signal);
		expect(parts.map((part) => (part as Uint8Array).length)).toEqual([WAV_HEADER_BYTES, 8, 4]);
		expect(progress).toEqual([0.5, 1]);

		const file = new DataView(await new Blob(parts).arrayBuffer());
		expect(file.getUint32(40, true)).toBe(12);
		const samples = [0, 1, 2, 3, 4, 5].map((at) => file.getInt16(WAV_HEADER_BYTES + at * 2, true));
		expect(samples).toEqual([0, 32767, -32768, 16384, 32767, -32768]);
		expect(closed()).toEqual([true]);
	});
});

describe('a file being made', () => {
	it('is handed to the browser once it is done', async () => {
		song = [new Float32Array(2), new Float32Array(2)];
		const job = new FileExport();
		const player = fakePlayer();
		const { renewMidi } = player as unknown as { renewMidi: Mock };
		const made = job.start(player, 'mp3', 'Song.mp3');
		// The last edits are in it, however lately they were made.
		expect(renewMidi).toHaveBeenCalledOnce();
		expect(job.running).toEqual({ format: 'mp3', progress: 0 });
		// One at a time.
		await job.start(fakePlayer(), 'wav', 'Song.wav');
		await made;
		expect(saved).toEqual(['Song.mp3']);
		expect(job.running).toBeNull();
		expect(job.failure).toBeNull();
		expect(closed()).toEqual([true, true]);
	});

	it.each(['wav', 'mp3'] as const)(
		'cancelled (%s), closes its workers and saves nothing',
		async (format) => {
			song = [new Float32Array(2)];
			then = 'hang';
			const job = new FileExport();
			const made = job.start(fakePlayer(), format, 'Song');
			await vi.waitFor(() => expect(job.running?.progress).toBe(1));
			expect(closed()).not.toContain(true);
			job.cancel();
			expect(job.running).toBeNull();
			await made;
			expect(closed()).not.toContain(false);
			expect(saved).toEqual([]);
			expect(job.failure).toBeNull();
		}
	);

	it('cancelled, makes room for another at once', async () => {
		song = [new Float32Array(2)];
		then = 'hang';
		const job = new FileExport();
		const first = job.start(fakePlayer(), 'mp3', 'First.mp3');
		await vi.waitFor(() => expect(job.running?.progress).toBe(1));
		job.cancel();
		then = 'end';
		const second = job.start(fakePlayer(), 'wav', 'Second.wav');
		await first;
		expect(job.running?.format).toBe('wav');
		await second;
		expect(saved).toEqual(['Second.wav']);
		expect(job.running).toBeNull();
	});

	it('that fails says why until the next one', async () => {
		song = [];
		then = 'fail';
		const job = new FileExport();
		await job.start(fakePlayer(), 'mp3', 'Song.mp3');
		expect(job.failure).toBe('The MP3 audio file could not be made: no room');
		expect(job.running).toBeNull();
		expect(saved).toEqual([]);
		expect(closed()).toEqual([true, true]);
		then = 'end';
		await job.start(fakePlayer(), 'wav', 'Song.wav');
		expect(job.failure).toBeNull();
		expect(saved).toEqual(['Song.wav']);
	});
});
