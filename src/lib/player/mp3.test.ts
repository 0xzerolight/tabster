import { describe, expect, it } from 'vitest';
import { concatBytes, createMp3Encoder, deinterleave, encodeMp3, MP3_BITRATE } from './mp3';

/** Interleaved stereo: a 440 Hz tone on the left, 660 Hz on the right. */
function tone(seconds: number, sampleRate: number): Float32Array {
	const frames = Math.round(seconds * sampleRate);
	const samples = new Float32Array(frames * 2);
	for (let frame = 0; frame < frames; frame++) {
		const t = frame / sampleRate;
		samples[frame * 2] = 0.3 * Math.sin(2 * Math.PI * 440 * t);
		samples[frame * 2 + 1] = 0.3 * Math.sin(2 * Math.PI * 660 * t);
	}
	return samples;
}

/** An MPEG audio frame starts with 11 set sync bits; a file may start with an ID3 tag instead. */
const startsLikeMp3 = (bytes: Uint8Array) =>
	(bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) ||
	String.fromCharCode(...bytes.subarray(0, 3)) === 'ID3';

describe('deinterleave', () => {
	it('splits left and right into arrays of their own', () => {
		const source = new Float32Array([9, 1, -1, 2, -2, 3, 9]).subarray(1, 5);
		const [left, right] = deinterleave(source);
		expect([...left]).toEqual([1, 2]);
		expect([...right]).toEqual([-1, -2]);
		expect(left.byteOffset).toBe(0);
		expect(left.buffer.byteLength).toBe(left.byteLength);
	});

	it('drops a trailing half frame', () => {
		const [left, right] = deinterleave(new Float32Array([1, 2, 3]));
		expect([...left]).toEqual([1]);
		expect([...right]).toEqual([2]);
	});
});

describe('encodeMp3', () => {
	it('makes an MP3 of about the bit rate times the length', async () => {
		const sampleRate = 44100;
		const audio = tone(2, sampleRate);
		// In chunks, as alphaTab renders them (half a second each).
		const half = sampleRate;
		const chunks = [0, 1, 2, 3].map((index) => audio.slice(index * half, (index + 1) * half));
		const mp3 = await encodeMp3(chunks, sampleRate);
		expect(startsLikeMp3(mp3)).toBe(true);
		// MPEG-1 Layer III: the first frame header says so.
		expect(mp3[1] & 0x1e).toBe(0x1a);
		const expected = (MP3_BITRATE * 1000 * 2) / 8;
		expect(mp3.length).toBeGreaterThan(expected * 0.9);
		expect(mp3.length).toBeLessThan(expected * 1.3);
	});

	it('encodes chunk by chunk to the same bytes as all at once', async () => {
		const audio = tone(0.5, 22050);
		const whole = await encodeMp3([audio], 22050, 128);
		const encoder = await createMp3Encoder(22050, 128);
		const parts = [encoder.encode(audio.slice(0, 5000)), encoder.encode(audio.slice(5000))];
		parts.push(encoder.finish());
		expect(concatBytes(parts)).toEqual(whole);
	});

	it('refuses to be used once finished', async () => {
		const encoder = await createMp3Encoder(44100);
		encoder.finish();
		expect(() => encoder.encode(new Float32Array(2))).toThrow('closed');
		expect(() => encoder.finish()).toThrow('closed');
	});
});
