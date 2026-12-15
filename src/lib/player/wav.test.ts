import { describe, expect, it } from 'vitest';
import { encodeWav, toInt16, WAV_HEADER_BYTES, wavHeader } from './wav';

const text = (bytes: Uint8Array, start: number, length: number) =>
	String.fromCharCode(...bytes.subarray(start, start + length));

describe('wavHeader', () => {
	it('describes 16-bit PCM with the chunk sizes, channels and sample rate', () => {
		const header = wavHeader(1000, { sampleRate: 44100, channels: 2 });
		const view = new DataView(header.buffer);
		expect(header.length).toBe(WAV_HEADER_BYTES);
		expect(text(header, 0, 4)).toBe('RIFF');
		expect(view.getUint32(4, true)).toBe(36 + 2000);
		expect(text(header, 8, 4)).toBe('WAVE');
		expect(text(header, 12, 4)).toBe('fmt ');
		expect(view.getUint32(16, true)).toBe(16);
		expect(view.getUint16(20, true)).toBe(1);
		expect(view.getUint16(22, true)).toBe(2);
		expect(view.getUint32(24, true)).toBe(44100);
		expect(view.getUint32(28, true)).toBe(44100 * 2 * 2);
		expect(view.getUint16(32, true)).toBe(4);
		expect(view.getUint16(34, true)).toBe(16);
		expect(text(header, 36, 4)).toBe('data');
		expect(view.getUint32(40, true)).toBe(2000);
	});

	it('follows the format it is given', () => {
		const view = new DataView(wavHeader(10, { sampleRate: 22050, channels: 1 }).buffer);
		expect(view.getUint16(22, true)).toBe(1);
		expect(view.getUint32(24, true)).toBe(22050);
		expect(view.getUint32(28, true)).toBe(44100);
		expect(view.getUint16(32, true)).toBe(2);
	});
});

describe('toInt16', () => {
	it('scales floats to the 16-bit range and clips beyond it', () => {
		expect(toInt16(0)).toBe(0);
		expect(toInt16(1)).toBe(32767);
		expect(toInt16(-1)).toBe(-32768);
		expect(toInt16(0.5)).toBe(16384);
		expect(toInt16(2)).toBe(32767);
		expect(toInt16(-3)).toBe(-32768);
		expect(toInt16(Number.NaN)).toBe(0);
	});
});

describe('encodeWav', () => {
	it('writes the header and every chunk in order', () => {
		const wav = encodeWav([new Float32Array([0, 1, -1]), new Float32Array([0.5])], {
			sampleRate: 44100,
			channels: 2
		});
		expect(wav.length).toBe(WAV_HEADER_BYTES + 8);
		const view = new DataView(wav.buffer);
		expect(view.getUint32(4, true)).toBe(wav.length - 8);
		expect(view.getUint32(40, true)).toBe(8);
		expect([0, 2, 4, 6].map((offset) => view.getInt16(WAV_HEADER_BYTES + offset, true))).toEqual([
			0, 32767, -32768, 16384
		]);
	});

	it('makes a valid empty file from no samples', () => {
		const wav = encodeWav([], { sampleRate: 44100, channels: 2 });
		expect(wav.length).toBe(WAV_HEADER_BYTES);
		expect(new DataView(wav.buffer).getUint32(40, true)).toBe(0);
	});
});
