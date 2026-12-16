// MP3 files from alphaTab's audio export, which yields interleaved stereo
// float samples (the same audio as the WAV download). The browser has no MP3
// encoder, so LAME compiled to WebAssembly does it (@closeio/lame-wasm, its
// module inlined in the package). This runs in a worker (mp3.worker.ts), which
// the page creates only when an MP3 is made, so neither the encoder nor the
// encoding weighs on the player.

import { init } from '@closeio/lame-wasm';

/** Constant bit rate in kbit/s: well past what a SoundFont rendering needs. */
export const MP3_BITRATE = 192;

export interface Mp3Encoder {
	/** Encodes a chunk of interleaved stereo samples; returns the frames it completed. */
	encode(interleaved: Float32Array): Uint8Array;
	/** Encodes what is left and frees the encoder; returns the last frames. */
	finish(): Uint8Array;
}

/**
 * Splits interleaved stereo into fresh left and right arrays. They must own
 * their buffers: the encoder copies a sample array's whole buffer, whatever
 * part of it the array views.
 */
export function deinterleave(samples: Float32Array): [Float32Array, Float32Array] {
	const frames = Math.floor(samples.length / 2);
	const left = new Float32Array(frames);
	const right = new Float32Array(frames);
	for (let frame = 0; frame < frames; frame++) {
		left[frame] = samples[frame * 2];
		right[frame] = samples[frame * 2 + 1];
	}
	return [left, right];
}

export async function createMp3Encoder(
	sampleRate: number,
	bitrate = MP3_BITRATE
): Promise<Mp3Encoder> {
	const lame = await init({ channels: 2, sampleRate, kilobitRate: bitrate });
	let open = true;
	return {
		encode(interleaved) {
			if (!open) throw new Error('The MP3 encoder is closed.');
			const [left, right] = deinterleave(interleaved);
			return left.length ? lame.encodeFloat(left, right) : new Uint8Array(0);
		},
		finish() {
			if (!open) throw new Error('The MP3 encoder is closed.');
			open = false;
			try {
				return lame.flush();
			} finally {
				lame.close();
			}
		}
	};
}

/** What the page sends the worker: start, then chunks in order, then finish. */
export type Mp3Request =
	| { type: 'start'; sampleRate: number }
	| { type: 'chunk'; samples: Float32Array }
	| { type: 'finish' };

/** What the worker answers: each chunk once encoded, the file at the end, or a failure. */
export type Mp3Response =
	| { type: 'encoded'; chunks: number }
	| { type: 'done'; bytes: Uint8Array<ArrayBuffer> }
	| { type: 'error'; message: string };

/** Joins byte chunks into one array. */
export function concatBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
	const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
	let offset = 0;
	for (const part of parts) {
		bytes.set(part, offset);
		offset += part.length;
	}
	return bytes;
}

/** A whole MP3 file from chunks of interleaved stereo float samples. */
export async function encodeMp3(
	chunks: readonly Float32Array[],
	sampleRate: number,
	bitrate = MP3_BITRATE
): Promise<Uint8Array<ArrayBuffer>> {
	const encoder = await createMp3Encoder(sampleRate, bitrate);
	const parts = chunks.map((chunk) => encoder.encode(chunk));
	parts.push(encoder.finish());
	return concatBytes(parts);
}
