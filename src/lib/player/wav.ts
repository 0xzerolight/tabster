// WAV files from alphaTab's audio export, which yields interleaved float
// samples. Written as 16-bit PCM, which every player and editor opens.

export interface WavFormat {
	sampleRate: number;
	/** alphaTab's export is stereo. */
	channels: number;
}

export const WAV_HEADER_BYTES = 44;
const BYTES_PER_SAMPLE = 2;

/** A float sample (-1 to 1, clipped beyond) as a signed 16-bit value. */
export function toInt16(sample: number): number {
	const clipped = Math.max(-1, Math.min(1, Number.isNaN(sample) ? 0 : sample));
	return clipped < 0 ? Math.round(clipped * 0x8000) : Math.round(clipped * 0x7fff);
}

/** The 44-byte RIFF/WAVE header for 16-bit PCM holding `sampleCount` samples (all channels). */
export function wavHeader(
	sampleCount: number,
	{ sampleRate, channels }: WavFormat
): Uint8Array<ArrayBuffer> {
	const dataBytes = sampleCount * BYTES_PER_SAMPLE;
	const header = new DataView(new ArrayBuffer(WAV_HEADER_BYTES));
	const ascii = (offset: number, text: string) => {
		for (let index = 0; index < text.length; index++) {
			header.setUint8(offset + index, text.charCodeAt(index));
		}
	};
	ascii(0, 'RIFF');
	header.setUint32(4, WAV_HEADER_BYTES - 8 + dataBytes, true);
	ascii(8, 'WAVE');
	ascii(12, 'fmt ');
	header.setUint32(16, 16, true); // fmt chunk size
	header.setUint16(20, 1, true); // PCM
	header.setUint16(22, channels, true);
	header.setUint32(24, sampleRate, true);
	header.setUint32(28, sampleRate * channels * BYTES_PER_SAMPLE, true); // bytes per second
	header.setUint16(32, channels * BYTES_PER_SAMPLE, true); // block align
	header.setUint16(34, BYTES_PER_SAMPLE * 8, true); // bits per sample
	ascii(36, 'data');
	header.setUint32(40, dataBytes, true);
	return new Uint8Array(header.buffer);
}

/** Float samples as the bytes of 16-bit PCM. */
export function toPcm16(samples: Float32Array): Uint8Array<ArrayBuffer> {
	const data = new DataView(new ArrayBuffer(samples.length * BYTES_PER_SAMPLE));
	for (let index = 0; index < samples.length; index++) {
		data.setInt16(index * BYTES_PER_SAMPLE, toInt16(samples[index]), true);
	}
	return new Uint8Array(data.buffer);
}

/** A whole WAV file from chunks of interleaved float samples. */
export function encodeWav(
	chunks: readonly Float32Array[],
	format: WavFormat
): Uint8Array<ArrayBuffer> {
	const sampleCount = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
	const bytes = new Uint8Array(WAV_HEADER_BYTES + sampleCount * BYTES_PER_SAMPLE);
	bytes.set(wavHeader(sampleCount, format), 0);
	let offset = WAV_HEADER_BYTES;
	for (const chunk of chunks) {
		bytes.set(toPcm16(chunk), offset);
		offset += chunk.length * BYTES_PER_SAMPLE;
	}
	return bytes;
}
