import * as alphaTab from '@coderline/alphatab';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXPORTS } from './export';
import type { TabPlayer } from './player.svelte';
import type { SynthRequest, SynthResponse } from './synth-export';
import { WAV_HEADER_BYTES } from './wav';

// The audio downloads, with stand-ins for the workers that render and encode
// them: what comes back is what the browser saves.

/** The rendered song: each chunk the synthesizer's worker answers with. */
let song: Float32Array[] = [];

class FakeWorker {
	static made: FakeWorker[] = [];
	onmessage: ((event: { data: SynthResponse }) => void) | null = null;
	onerror: unknown = null;
	closed = false;
	#rendered = 0;

	constructor() {
		FakeWorker.made.push(this);
	}

	postMessage(request: SynthRequest): void {
		queueMicrotask(() => {
			if (this.closed) return;
			this.onmessage?.({ data: this.#answer(request) });
		});
	}

	#answer(request: SynthRequest): SynthResponse {
		if (request.type === 'start') return { type: 'started' };
		const samples = song[this.#rendered++];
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
		trackSounds: {}
	} as unknown as TabPlayer;
}

beforeEach(() => {
	FakeWorker.made = [];
	vi.stubGlobal('Worker', FakeWorker);
});

afterEach(() => vi.unstubAllGlobals());

describe('the WAV download', () => {
	it('is a header and each chunk as 16-bit samples, as it was rendered', async () => {
		song = [new Float32Array([0, 1, -1, 0.5]), new Float32Array([2, -2])];
		const progress: number[] = [];
		const parts = await EXPORTS.wav.build(fakePlayer(), (done) => progress.push(done));
		expect(parts.map((part) => (part as Uint8Array).length)).toEqual([WAV_HEADER_BYTES, 8, 4]);
		expect(progress).toEqual([0.5, 1]);

		const file = new DataView(await new Blob(parts).arrayBuffer());
		expect(file.getUint32(40, true)).toBe(12);
		const samples = [0, 1, 2, 3, 4, 5].map((at) => file.getInt16(WAV_HEADER_BYTES + at * 2, true));
		expect(samples).toEqual([0, 32767, -32768, 16384, 32767, -32768]);
		expect(FakeWorker.made.map((worker) => worker.closed)).toEqual([true]);
	});
});
