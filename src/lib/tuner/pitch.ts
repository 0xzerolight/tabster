// Pitch detection for the tuner: the YIN method (de Cheveigné and Kawahara,
// 2002) on one frame of microphone samples. YIN looks for the smallest lag at
// which the signal repeats itself, so a string whose second harmonic is
// louder than its fundamental (as a plucked string often is) still reads as
// its fundamental. Plain TypeScript, no DOM: the tests feed it generated tones.
//
// The difference function is worked out with an FFT (the correlation term)
// and running sums of squares (the energy terms), so a frame of a few
// thousand samples costs well under a millisecond, even on a phone.

/**
 * The lowest pitch looked for: below a 10-string's G#0 (26 Hz) and a bass's
 * low A (27.5 Hz) tuned flat, in the same 4096 samples at 44.1 and 48 kHz.
 */
export const MIN_FREQUENCY = 24;
/** The highest pitch looked for: about C7, above any open string. */
export const MAX_FREQUENCY = 2100;
/** YIN's dip threshold: a lag counts as the period below it (the paper uses 0.1 to 0.15). */
export const THRESHOLD = 0.12;
/** Quieter than this (RMS, full scale 1) is silence: about −46 dBFS. */
export const SILENCE_RMS = 0.005;

export interface Pitch {
	/** In hertz. */
	frequency: number;
	/** How periodic the frame is, 0 to 1 (1 − YIN's dip). */
	clarity: number;
}

/** The frame a sample rate needs: a power of two holding two periods of the lowest pitch. */
export function frameSize(sampleRate: number): number {
	return nextPowerOfTwo(Math.ceil((2 * sampleRate) / MIN_FREQUENCY));
}

function nextPowerOfTwo(n: number): number {
	let size = 1;
	while (size < n) size <<= 1;
	return size;
}

/**
 * The pitch of a frame, or null for silence, noise or anything without a
 * clear period between MIN_FREQUENCY and MAX_FREQUENCY. The frame should be
 * `frameSize(sampleRate)` samples long; a shorter one finds only higher pitches.
 */
export function detectPitch(samples: ArrayLike<number>, sampleRate: number): Pitch | null {
	const length = samples.length;
	const tauMax = Math.min(Math.floor(sampleRate / MIN_FREQUENCY), Math.floor(length / 2));
	const tauMin = Math.max(2, Math.floor(sampleRate / MAX_FREQUENCY));
	if (tauMax <= tauMin + 1) return null;

	// The frame without its DC offset, and its loudness.
	let mean = 0;
	for (let index = 0; index < length; index++) mean += samples[index];
	mean /= length;
	const x = new Float64Array(length);
	let power = 0;
	for (let index = 0; index < length; index++) {
		x[index] = samples[index] - mean;
		power += x[index] * x[index];
	}
	if (Math.sqrt(power / length) < SILENCE_RMS) return null;

	const difference = differenceFunction(x, tauMax);
	const normalised = cumulativeMeanNormalised(difference);

	// The first dip under the threshold, followed down to its bottom.
	let tau = -1;
	for (let lag = tauMin; lag <= tauMax; lag++) {
		if (normalised[lag] < THRESHOLD) {
			while (lag + 1 <= tauMax && normalised[lag + 1] < normalised[lag]) lag++;
			tau = lag;
			break;
		}
	}
	// Still falling at the longest lag, the dip is that of a lower pitch.
	if (tau < 0 || tau === tauMax) return null;

	const period = tau + parabolicOffset(difference, tau);
	const frequency = sampleRate / period;
	if (!(frequency >= MIN_FREQUENCY && frequency <= MAX_FREQUENCY)) return null;
	return { frequency, clarity: Math.max(0, Math.min(1, 1 - normalised[tau])) };
}

/**
 * YIN's difference function d(τ) = Σ_{j<W} (x_j − x_{j+τ})² for τ from 0 to
 * tauMax, with W = length − tauMax: the two energy sums come from running
 * sums of squares, the correlation Σ x_j x_{j+τ} from an FFT.
 */
export function differenceFunction(x: Float64Array, tauMax: number): Float64Array {
	const length = x.length;
	const window = length - tauMax;
	const size = nextPowerOfTwo(length);

	// Correlation of the first `window` samples with the whole frame. The frame
	// fits in `size`, so no lag up to tauMax wraps around.
	const aRe = new Float64Array(size);
	const aIm = new Float64Array(size);
	const xRe = new Float64Array(size);
	const xIm = new Float64Array(size);
	aRe.set(x.subarray(0, window));
	xRe.set(x);
	fft(aRe, aIm, false);
	fft(xRe, xIm, false);
	for (let index = 0; index < size; index++) {
		// conj(A) · X
		const re = aRe[index] * xRe[index] + aIm[index] * xIm[index];
		const im = aRe[index] * xIm[index] - aIm[index] * xRe[index];
		aRe[index] = re;
		aIm[index] = im;
	}
	fft(aRe, aIm, true);

	const squares = new Float64Array(length + 1);
	for (let index = 0; index < length; index++) {
		squares[index + 1] = squares[index] + x[index] * x[index];
	}
	const first = squares[window];
	const difference = new Float64Array(tauMax + 1);
	for (let tau = 1; tau <= tauMax; tau++) {
		const shifted = squares[tau + window] - squares[tau];
		difference[tau] = Math.max(0, first + shifted - 2 * aRe[tau]);
	}
	return difference;
}

/** YIN's cumulative mean normalised difference: 1 at 0, dips towards 0 at the period. */
function cumulativeMeanNormalised(difference: Float64Array): Float64Array {
	const normalised = new Float64Array(difference.length);
	normalised[0] = 1;
	let sum = 0;
	for (let tau = 1; tau < difference.length; tau++) {
		sum += difference[tau];
		normalised[tau] = sum > 0 ? (difference[tau] * tau) / sum : 1;
	}
	return normalised;
}

/** Where the true minimum lies between the neighbours of `tau`, from a parabola through the three. */
function parabolicOffset(values: Float64Array, tau: number): number {
	if (tau < 1 || tau + 1 >= values.length) return 0;
	const left = values[tau - 1];
	const middle = values[tau];
	const right = values[tau + 1];
	const curvature = left - 2 * middle + right;
	if (curvature <= 0) return 0;
	return Math.max(-1, Math.min(1, (left - right) / (2 * curvature)));
}

/** An in-place radix-2 FFT of a power-of-two length; the inverse divides by the length. */
export function fft(re: Float64Array, im: Float64Array, inverse: boolean): void {
	const n = re.length;
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) {
			[re[i], re[j]] = [re[j], re[i]];
			[im[i], im[j]] = [im[j], im[i]];
		}
	}
	for (let size = 2; size <= n; size <<= 1) {
		const half = size >> 1;
		const angle = ((inverse ? 2 : -2) * Math.PI) / size;
		for (let k = 0; k < half; k++) {
			const wr = Math.cos(angle * k);
			const wi = Math.sin(angle * k);
			for (let start = k; start < n; start += size) {
				const b = start + half;
				const tr = re[b] * wr - im[b] * wi;
				const ti = re[b] * wi + im[b] * wr;
				re[b] = re[start] - tr;
				im[b] = im[start] - ti;
				re[start] += tr;
				im[start] += ti;
			}
		}
	}
	if (inverse) {
		for (let index = 0; index < n; index++) {
			re[index] /= n;
			im[index] /= n;
		}
	}
}
