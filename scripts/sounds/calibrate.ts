// Fits the amp's sounds (src/lib/player/effects/amp.ts) to recordings:
//
//   node scripts/sounds/run.js calibrate [<sound> ...]
//   node scripts/sounds/run.js calibrate search <sound> <stages>
//   node scripts/sounds/run.js calibrate rig <out-dir>
//
// FreePats publishes the takes of its electric guitar twice: as recorded
// straight from the guitar, and played through amp set-ups (a clean one, a
// jazz one, two distorted ones). For a set-up this finds the amp settings
// that turn the first into the second, and writes them to
// src/lib/player/effects/voicing-data.ts; given sounds, it fits only those and
// keeps the others as the file has them. Run by hand, like the build, which
// must run after it (the build levels the programs the amp plays).
//
// Three sounds are fitted. The fourth, the overdriven one, is the distortion's
// amp with its gain turned down (`overdriven`): FreePats' other distorted set
// is as squashed as the first and scooped of its mids, which this amp does
// not come near (6 dB off, where the others are within 4) and which no
// overdrive sounds like.
//
// Only the jazz sound keeps the speaker its recordings imply. FreePats' amp
// sounds are amp software themselves, and by ear a measured cabinet won over
// their speakers for the clean, overdriven and distorted sounds, which play
// through it whatever their valves were fitted with: a Celestion Vintage 30
// by a Shure SM57, the speaker and microphone of most recorded rock guitars,
// as Jester's Brutal Pack (CC0) measured them.
//
// A sound is searched once for each number of valve stages it may have, which
// takes minutes each. `search` runs one of those alone and keeps what it finds
// under .sounds-cache/calibrate/, where a later run without it looks first: so
// the searches can run side by side. Empty that folder after changing the amp.
//
// `rig` tries the speakers of a real amp instead, which lost to the cabinet
// by ear. The EG-IPT dataset (see egipt.ts) recorded each note of a guitar
// twice at once, straight from the guitar and by microphones at the speaker
// of a valve amp on its clean channel. The clean sound is fitted to those,
// and the speaker found is given to the overdriven and distorted sounds as
// well, whose valves stay as fitted. Above 5 kHz, where a clean guitar holds
// too little for the recordings to say, the speaker falls as the measured
// cabinet does. Nothing is written into the app: each speaker (one per
// microphone, and a mix of two) becomes a candidate under <out-dir> for the
// sound bench to play beside the app's
// (`listen <out> name=<out-dir>/<candidate>.sf3:realism`), and the cabinet
// alone one more.
//
// What is compared is not the waveform but what an ear goes by: how much
// sound each band of the spectrum holds, at the attack and as the note rings
// on. The takes are each scaled to full level in both sets, so how loud a
// take comes out says nothing and is left free; how its bands and its ringing
// compare is what counts. The speaker a set of recordings implies follows
// from the rest: it is the difference, band by band, between what the valves
// put out and the recordings.

import {
	existsSync,
	linkSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import path from 'node:path';
import { format, resolveConfig } from 'prettier';
import { BasicSoundBank, SampleTypes } from 'spessasynth_core';
import { Amp, BAND_Q, BANDS, type AmpSettings } from '../../src/lib/player/effects/amp.ts';
import { Biquad } from '../../src/lib/player/effects/filters.ts';
import { AMPS } from '../../src/lib/player/effects/voicing-data.ts';
import { SOFT_LAYER } from '../../src/lib/player/effects/voicings.ts';
import { SOUNDFONT, SOUNDS, TRIMS } from '../../src/lib/player/sound-set.ts';
import { attackStart, CACHE, loadBank, measure, phrase, sourceFile } from './build.ts';
import { directory, files, halved, wav } from './egipt.ts';
import { parseWav } from './sfz.ts';

const ROOT = path.resolve(import.meta.dirname, '../..');
const OUT = path.join(ROOT, 'src/lib/player/effects/voicing-data.ts');
const SEARCHES = path.join(CACHE, 'calibrate');

/** The guitar as recorded, and each amp sound's recordings of the same takes. */
const DIRECT = 'fsbs-direct';
const TARGETS = {
	jazz: 'fsbs-jazz',
	clean: 'fsbs-clean',
	distortion: 'fsbs-dist2'
};
type Sound = keyof typeof TARGETS;

/** The notes compared (string and pitch), over the guitar's range; each in its soft and its loud layer where it has both. */
const NOTES = [
	'C2_s1',
	'F2_s1',
	'A2_s2',
	'D3_s3',
	'G3_s4',
	'B3_s5',
	'E4_s6',
	'G4_s6',
	'C5_s6',
	'G#5_s6'
];
/** The take fitted, and the one the fit is then checked on. */
const FITTED = '01';
const CHECKED = '03';

/** Seconds of each take compared, from just before its attack. */
const BEFORE = 0.02;
const SECONDS = 1.5;
/** The stretches of a note compared, in seconds from its attack: the pick, the body, the ring. */
const STRETCHES = [
	[0, 0.06],
	[0.06, 0.25],
	[0.25, 0.7],
	[0.7, 1.5]
];
/** Third-octave bands from 50 Hz to 10 kHz. */
const CENTRES = Array.from({ length: 24 }, (_, i) => 50 * 2 ** (i / 3));
/** A band this far below a stretch's strongest holds noise, not the note. */
const FLOOR = 45;

const FRAME = 2048;
const HOP = 512;
const HANN = Float64Array.from(
	{ length: FRAME },
	(_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME)
);

/** A fast Fourier transform in place, for a power of two of samples. */
function transform(re: Float64Array, im: Float64Array): void {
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
	for (let size = 2; size <= n; size *= 2) {
		const angle = (-2 * Math.PI) / size;
		for (let start = 0; start < n; start += size) {
			for (let k = 0; k < size / 2; k++) {
				const cos = Math.cos(angle * k);
				const sin = Math.sin(angle * k);
				const a = start + k;
				const b = a + size / 2;
				const tr = re[b] * cos - im[b] * sin;
				const ti = re[b] * sin + im[b] * cos;
				re[b] = re[a] - tr;
				im[b] = im[a] - ti;
				re[a] += tr;
				im[a] += ti;
			}
		}
	}
}

/** How much sound each band holds in each stretch of a take, in decibels: [stretch][band]. */
function bandLevels(audio: Float64Array | Float32Array, rate: number): number[][] {
	const sums = STRETCHES.map(() => new Float64Array(CENTRES.length));
	const counts = STRETCHES.map(() => 0);
	const re = new Float64Array(FRAME);
	const im = new Float64Array(FRAME);
	const edges = CENTRES.map((centre) => [
		Math.max(1, Math.round((centre * 2 ** (-1 / 6) * FRAME) / rate)),
		Math.max(2, Math.round((centre * 2 ** (1 / 6) * FRAME) / rate))
	]);
	for (let start = 0; start + FRAME <= audio.length; start += HOP) {
		const time = (start + FRAME / 2) / rate - BEFORE;
		const stretch = STRETCHES.findIndex(([from, to]) => time >= from && time < to);
		if (stretch < 0) continue;
		for (let i = 0; i < FRAME; i++) {
			re[i] = audio[start + i] * HANN[i];
			im[i] = 0;
		}
		transform(re, im);
		edges.forEach(([from, to], band) => {
			let power = 0;
			for (let bin = from; bin < to; bin++) power += re[bin] ** 2 + im[bin] ** 2;
			sums[stretch][band] += power;
		});
		counts[stretch]++;
	}
	return sums.map((bands, stretch) =>
		Array.from(bands, (power) => 10 * Math.log10(power / Math.max(1, counts[stretch]) + 1e-12))
	);
}

/** A take in both sets: the guitar's signal, and the band levels of the amp's recording. */
interface Pair {
	name: string;
	soft: boolean;
	rate: number;
	direct: Float64Array;
	target: number[][];
	/** The bands of each stretch that count: those where the recording holds the note. */
	counted: boolean[][];
}

/** A sample of a bank as one channel, from just before its attack. */
function take(bank: BasicSoundBank, name: string): { audio: Float64Array; rate: number } | null {
	const sample = bank.samples.find(
		(candidate) =>
			candidate.name.replace(/_L$/, '') === name && candidate.sampleType !== SampleTypes.rightSample
	);
	if (!sample) return null;
	let audio = sample.getAudioData();
	const partner = sample.linkedSample;
	if (partner && partner.sampleLength === sample.sampleLength) {
		const other = partner.getAudioData();
		audio = audio.map((value, i) => (value + other[i]) / 2);
	}
	const rate = sample.sampleRate;
	const start = Math.max(0, attackStart(audio, rate) - Math.round(BEFORE * rate));
	const length = Math.round((BEFORE + SECONDS) * rate);
	const cut = new Float64Array(length);
	cut.set(audio.subarray(start, start + length));
	return { audio: cut, rate };
}

function pairs(direct: BasicSoundBank, target: BasicSoundBank, number: string): Pair[] {
	const found: Pair[] = [];
	for (const note of NOTES) {
		for (const soft of [true, false]) {
			const name = `${note}${soft ? '_soft' : ''}_${number}`;
			const guitar = take(direct, name);
			const recording = take(target, name);
			if (!guitar || !recording) continue;
			const levels = bandLevels(recording.audio, recording.rate);
			found.push({
				name,
				soft,
				rate: guitar.rate,
				direct: guitar.audio,
				target: levels,
				counted: levels.map((bands) => bands.map((level) => level >= Math.max(...bands) - FLOOR))
			});
		}
	}
	return found;
}

/** An amp with these settings, its speaker left out: every band passes alike. */
const bare = (settings: AmpSettings): AmpSettings => ({
	...settings,
	lowCut: 10,
	highCut: 30000,
	steep: false,
	bands: BANDS.map(() => 0)
});

/** Each pair's take through an amp, as band levels: the soft layer's go in as the SoundFont plays them. */
function played(pairs: Pair[], settings: AmpSettings): number[][][] {
	return pairs.map((pair) => {
		const audio = pair.direct.slice();
		const gain = pair.soft ? 10 ** (SOFT_LAYER / 20) : 1;
		for (let i = 0; i < audio.length; i++) audio[i] *= gain;
		new Amp(pair.rate, settings).run(audio, audio.length);
		return bandLevels(audio, pair.rate);
	});
}

/**
 * How far band levels are from the recordings' once each take's level is set
 * free, and each band's too when `speaker` is: the root mean square of what
 * is left, in decibels, with the band offsets that were taken out.
 */
function distance(pairs: Pair[], levels: number[][][], speaker: boolean) {
	const takeOffset = pairs.map(() => 0);
	const bandOffset = CENTRES.map(() => 0);
	const each = (visit: (pair: number, band: number, difference: number) => void) => {
		pairs.forEach((pair, p) => {
			pair.target.forEach((bands, stretch) => {
				bands.forEach((level, band) => {
					if (pair.counted[stretch][band]) visit(p, band, level - levels[p][stretch][band]);
				});
			});
		});
	};
	for (let round = 0; round < (speaker ? 4 : 1); round++) {
		const sums = pairs.map(() => 0);
		const counts = pairs.map(() => 0);
		each((pair, band, difference) => {
			sums[pair] += difference - bandOffset[band];
			counts[pair]++;
		});
		pairs.forEach((_, p) => (takeOffset[p] = sums[p] / Math.max(1, counts[p])));
		if (!speaker) break;
		const bandSums = CENTRES.map(() => 0);
		const bandCounts = CENTRES.map(() => 0);
		each((pair, band, difference) => {
			bandSums[band] += difference - takeOffset[pair];
			bandCounts[band]++;
		});
		CENTRES.forEach((_, b) => (bandOffset[b] = bandSums[b] / Math.max(1, bandCounts[b])));
	}
	let squares = 0;
	let count = 0;
	each((pair, band, difference) => {
		squares += (difference - takeOffset[pair] - bandOffset[band]) ** 2;
		count++;
	});
	return { error: Math.sqrt(squares / count), bandOffset };
}

/** A setting the search moves: where it may go, and its first step. */
interface Knob {
	get(settings: AmpSettings): number;
	set(settings: AmpSettings, value: number): void;
	min: number;
	max: number;
	step: number;
	/** Moves in ratios (a frequency), not in differences. */
	ratio?: boolean;
}

const knob = (
	key: 'drive' | 'tight' | 'push' | 'gain' | 'bias' | 'smooth' | 'power' | 'sag',
	min: number,
	max: number,
	step: number,
	more: Partial<Knob> = {}
): Knob => ({
	get: (settings) => settings[key],
	set: (settings, value) => (settings[key] = value),
	min,
	max,
	step,
	...more
});

/**
 * What each sound's search may reach. The recordings are far more squashed
 * than an amp alone makes a guitar (a compressor ahead of it, most likely):
 * left free, the search asks for over a hundred decibels of gain, which holds
 * a palm mute at full level until it is cut off and turns a chord to noise.
 * So the gain stops at 46 dB, where it was 70: a run of palm mutes breathes as
 * real ones do, the highs of a muted low E sinking by about 5.6 dB before the
 * next, an open chord sounds the same, and a single note still rings for
 * seconds, which less gain would cut short (`run.js check` has both). A clean
 * amp, which must stay clean under a six-string chord, has no valve stage to
 * drive at all and a power stage far from its limit: its evenness comes from
 * that stage giving way (`sag`).
 */
const REACH: Record<
	Sound,
	{
		stages: number[];
		drive: [number, number];
		gain: [number, number];
		power: [number, number];
		sag: number;
	}
> = {
	jazz: { stages: [0], drive: [0, 0], gain: [0, 0], power: [-30, -12], sag: 8 },
	clean: { stages: [0], drive: [0, 0], gain: [0, 0], power: [-30, -12], sag: 8 },
	distortion: { stages: [2, 3], drive: [6, 16], gain: [6, 15], power: [-24, 6], sag: 4 }
};

/** The settings a search moves for a sound with a number of valve stages. */
function knobsOf(sound: Sound, stages: number): Knob[] {
	const reach = REACH[sound];
	const knobs = [knob('power', ...reach.power, 6), knob('sag', 0, reach.sag, reach.sag / 4)];
	if (stages === 0) return knobs;
	return [
		knob('drive', ...reach.drive, 8),
		knob('gain', ...reach.gain, 8),
		...knobs,
		knob('bias', 0, 0.9, 0.2),
		knob('tight', 30, 500, 1.6, { ratio: true }),
		knob('push', 0, 18, 4),
		knob('smooth', 1500, 18000, 1.6, { ratio: true })
	];
}

/** What a search finds: an amp's settings, its speaker left out, and how far its sound is from the recordings. */
interface Found {
	settings: AmpSettings;
	error: number;
}

/** The best settings for a sound with a number of valve stages: each knob in turn a step either way, the steps shrinking, from a few starts. */
function search(sound: Sound, pairs: Pair[], stages: number): Found {
	const error = (settings: AmpSettings) => distance(pairs, played(pairs, settings), true).error;
	const knobs = knobsOf(sound, stages);
	const reach = REACH[sound];
	const within = ([min, max]: [number, number], share: number) => min + (max - min) * share;
	// How far up its reach the gain starts, and the power stage's.
	const starts =
		stages === 0
			? [
					[0, 0.3],
					[0, 0.8]
				]
			: [
					[0.5, 0.5],
					[1, 0.5],
					[0.2, 0.8]
				];
	let best: Found | null = null;
	for (const [gain, power] of starts) {
		const fit = bare({
			drive: within(reach.drive, gain),
			tight: stages > 0 ? 120 : 30,
			push: 0,
			stages,
			gain: within(reach.gain, gain),
			bias: stages > 0 ? 0.2 : 0,
			smooth: 8000,
			power: within(reach.power, power),
			sag: 0,
			lowCut: 10,
			highCut: 30000,
			steep: false,
			bands: []
		});
		let current = error(fit);
		// Each size of step twice over: a knob's best place moves with the others.
		for (let scale = 1; scale >= 1 / 16; scale /= Math.SQRT2) {
			for (const moved of knobs) {
				for (const direction of [1, -1]) {
					const from = moved.get(fit);
					const to = moved.ratio
						? from * moved.step ** (scale * direction)
						: from + moved.step * scale * direction;
					if (to < moved.min || to > moved.max) continue;
					const trial = { ...fit };
					moved.set(trial, to);
					const found = error(trial);
					if (found < current - 1e-4) {
						moved.set(fit, to);
						current = found;
						break;
					}
				}
			}
		}
		console.log(`    ${stages} stages, start ${gain}/${power}: ${current.toFixed(2)} dB`);
		if (!best || current < best.error) best = { settings: fit, error: current };
	}
	return best!;
}

/** Solves a small system of linear equations (Gaussian elimination with pivoting). */
function solve(matrix: number[][], vector: number[]): number[] {
	const n = vector.length;
	const a = matrix.map((row, i) => [...row, vector[i]]);
	for (let column = 0; column < n; column++) {
		let pivot = column;
		for (let row = column + 1; row < n; row++) {
			if (Math.abs(a[row][column]) > Math.abs(a[pivot][column])) pivot = row;
		}
		[a[column], a[pivot]] = [a[pivot], a[column]];
		for (let row = column + 1; row < n; row++) {
			const factor = a[row][column] / a[column][column];
			for (let k = column; k <= n; k++) a[row][k] -= factor * a[column][k];
		}
	}
	const x = new Array<number>(n).fill(0);
	for (let row = n - 1; row >= 0; row--) {
		let sum = a[row][n];
		for (let k = row + 1; k < n; k++) sum -= a[row][k] * x[k];
		x[row] = sum / a[row][row];
	}
	return x;
}

const RATE = 48000;
const decibels = (gain: number) => 20 * Math.log10(gain);

/** The speaker settings whose response is nearest a wanted one (decibels at each of CENTRES, any level). */
function speakerFor(
	wanted: number[]
): Pick<AmpSettings, 'lowCut' | 'highCut' | 'steep' | 'bands'> & { error: number } {
	const centred = (values: number[]) => {
		const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
		return values.map((value) => value - mean);
	};
	let best:
		(Pick<AmpSettings, 'lowCut' | 'highCut' | 'steep' | 'bands'> & { error: number }) | null = null;
	for (const lowCut of [20, 40, 60, 80, 100, 130, 160]) {
		for (const highCut of [
			2500, 3000, 3500, 4000, 4500, 5000, 6000, 7000, 8500, 10000, 13000, 18000
		]) {
			for (const steep of [false, true]) {
				const cuts = CENTRES.map((centre) => {
					const low = decibels(new Biquad().highPass(RATE, lowCut).gainAt(RATE, centre));
					const high = decibels(new Biquad().lowPass(RATE, highCut).gainAt(RATE, centre));
					return low + (steep ? 2 : 1) * high;
				});
				const bands = BANDS.map(() => 0);
				const response = () =>
					CENTRES.map(
						(centre, c) =>
							cuts[c] +
							bands.reduce(
								(sum, gain, b) =>
									sum +
									decibels(new Biquad().peak(RATE, BANDS[b], BAND_Q, gain).gainAt(RATE, centre)),
								0
							)
					);
				// The bands lean on each other: correct them together, a few times over.
				for (let round = 0; round < 4; round++) {
					const now = response();
					const missing = centred(wanted.map((value, c) => value - now[c]));
					const slopes = BANDS.map((hertz, b) =>
						CENTRES.map(
							(centre) =>
								decibels(
									new Biquad().peak(RATE, hertz, BAND_Q, bands[b] + 1).gainAt(RATE, centre)
								) - decibels(new Biquad().peak(RATE, hertz, BAND_Q, bands[b]).gainAt(RATE, centre))
						)
					);
					const normal = BANDS.map((_, i) =>
						BANDS.map(
							(_, j) =>
								slopes[i].reduce((sum, slope, c) => sum + slope * slopes[j][c], 0) +
								(i === j ? 0.05 : 0)
						)
					);
					const right = BANDS.map((_, i) =>
						slopes[i].reduce((sum, slope, c) => sum + slope * missing[c], 0)
					);
					solve(normal, right).forEach((change, b) => {
						bands[b] = Math.max(-18, Math.min(18, bands[b] + change));
					});
				}
				const left = centred(wanted.map((value, c) => value - response()[c]));
				const error = Math.sqrt(left.reduce((sum, value) => sum + value ** 2, 0) / left.length);
				if (!best || error < best.error - 0.02) {
					best = {
						lowCut,
						highCut,
						steep,
						bands: bands.map((gain) => Math.round(gain * 10) / 10),
						error
					};
				}
			}
		}
	}
	return best!;
}

const rounded = (value: number, places: number) => Math.round(value * 10 ** places) / 10 ** places;

/** The search of a sound with a number of stages on the takes of a source: as kept by an earlier run, or made now and kept. */
function searched(
	sound: Sound,
	training: Pair[],
	stages: number,
	source: 'freepats' | 'rig' = 'freepats'
): Found {
	const file = path.join(SEARCHES, `${source}-${sound}-${stages}.json`);
	if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as Found;
	const found = search(sound, training, stages);
	mkdirSync(SEARCHES, { recursive: true });
	writeFileSync(file, JSON.stringify(found));
	return found;
}

async function fitted(sound: Sound, direct: BasicSoundBank): Promise<AmpSettings> {
	console.log(`${sound} (${TARGETS[sound]})`);
	const target = loadBank(await sourceFile(TARGETS[sound]));
	const training = pairs(direct, target, FITTED);
	console.log(`  ${training.length} takes compared`);
	let best: Found | null = null;
	for (const stages of REACH[sound].stages) {
		const found = searched(sound, training, stages);
		console.log(`  ${stages} stages: ${found.error.toFixed(2)} dB`);
		// One more stage must earn its keep.
		if (!best || found.error < best.error - 0.1) best = found;
	}
	const fit = best!.settings;
	const { bandOffset } = distance(training, played(training, fit), true);
	const speaker = speakerFor(bandOffset);
	const settings: AmpSettings = {
		drive: rounded(fit.drive, 1),
		tight: rounded(fit.tight, 0),
		push: rounded(fit.push, 1),
		stages: fit.stages,
		gain: rounded(fit.gain, 1),
		bias: rounded(fit.bias, 2),
		smooth: rounded(fit.smooth, 0),
		power: rounded(fit.power, 1),
		sag: rounded(fit.sag, 2),
		lowCut: speaker.lowCut,
		highCut: speaker.highCut,
		steep: speaker.steep,
		bands: speaker.bands
	};
	const checking = pairs(direct, target, CHECKED);
	console.log(
		`  valves ${best!.error.toFixed(2)} dB, speaker ${speaker.error.toFixed(2)} dB off its bands; ` +
			`whole amp ${distance(training, played(training, settings), false).error.toFixed(2)} dB on the takes fitted, ` +
			`${distance(checking, played(checking, settings), false).error.toFixed(2)} dB on other takes`
	);
	console.log(`  ${JSON.stringify(settings)}`);
	return settings;
}

/**
 * The overdriven sound: the distortion's amp and speaker with one stage less,
 * its gain down to where a note cleans up as it rings and a soft one stays nearly
 * clean, and more of the lows let in, which less gain leaves room for.
 */
const overdriven = (distortion: AmpSettings): AmpSettings => ({
	...distortion,
	stages: 2,
	drive: rounded(distortion.drive + 4, 1),
	gain: rounded(distortion.gain - 1, 1),
	tight: 80
});

// --- A measured cabinet --------------------------------------------------------

/** The sounds that play through the measured cabinet; the overdriven one does too, being made of the distortion's. */
const THROUGH_CABINET: Sound[] = ['clean', 'distortion'];

/** The pack's measurements of one Vintage 30 by one SM57, as its handbook lists them. */
const CABINET = ['1_Cookie_Monster', '12_World_Collider', '14_Cathode_Ray_Fleshburn'];

/** How much of each band a measured cabinet lets through, in decibels: the mean power of its impulse response's spectrum there. */
function responseOf(impulse: Float32Array, rate: number): number[] {
	let size = 1;
	while (size < impulse.length) size *= 2;
	const re = new Float64Array(size);
	const im = new Float64Array(size);
	re.set(impulse);
	transform(re, im);
	return CENTRES.map((centre) => {
		const from = Math.max(1, Math.round((centre * 2 ** (-1 / 6) * size) / rate));
		const to = Math.max(from + 1, Math.round((centre * 2 ** (1 / 6) * size) / rate));
		let power = 0;
		for (let bin = from; bin < to; bin++) power += re[bin] ** 2 + im[bin] ** 2;
		return 10 * Math.log10(power / (to - from) + 1e-20);
	});
}

/** The cabinet's response: its measurements' powers averaged, band by band. */
async function cabinet(): Promise<number[]> {
	const responses: number[][] = [];
	for (const name of CABINET) {
		const file = await sourceFile(
			'jester-brutal',
			`Jesters_Brutal_Pack_1.0/Impulses/48kHz/${name}.wav`
		);
		const { audio, sampleRate } = parseWav(readFileSync(file), file);
		responses.push(responseOf(audio, sampleRate));
	}
	return together(...responses);
}

/** Speaker responses heard together, as microphones mixed are: their powers averaged, band by band, each about its own middle. */
function together(...responses: number[][]): number[] {
	const centred = responses.map((values) => {
		const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
		return values.map((value) => value - mean);
	});
	return CENTRES.map((_, band) => {
		const power = centred.reduce((sum, values) => sum + 10 ** (values[band] / 10), 0);
		return 10 * Math.log10(power / centred.length);
	});
}

// --- A real rig ---------------------------------------------------------------

const RIG = path.join(CACHE, 'egipt', 'rig');
/** The dataset's bridge pickup: `DI` is the guitar's own signal, the others microphones at the amp's speaker. */
const RIG_FOLDER = 'EG-IPT/HB-bridge';
const MICS = { dyn: 'SM57', cond: 'C414', rib: 'ribbon' } as const;
type Mic = keyof typeof MICS;
/** The frets compared on each string: the set numbers a fret as twice it plus two. */
const RIG_FRETS = [0, 3, 5, 7, 10, 12, 15];
const RECIPE = JSON.parse(readFileSync(path.join(import.meta.dirname, 'tabster.json'), 'utf8')) as {
	loudness: number;
};

/**
 * The compared notes of one signal of the rig (`DI` or a microphone), by
 * note: kept under .sounds-cache/ at half their 96 kHz once read from the
 * dataset.
 */
async function rigTakes(signal: 'DI' | Mic): Promise<Map<string, Float32Array>> {
	const folder = path.join(RIG, signal);
	const done = path.join(folder, 'done');
	if (!existsSync(done)) {
		mkdirSync(folder, { recursive: true });
		const wanted = (name: string) =>
			RIG_FRETS.some((fret) => name.includes(`-${String(2 * fret + 2).padStart(2, '0')}_`));
		const read = await files(await directory(), `${RIG_FOLDER}/${signal}/ordinario`, wanted);
		for (const { name, bytes } of read) {
			const { audio, sampleRate } = parseWav(bytes, name);
			if (sampleRate !== 2 * RATE) throw new Error(`${name} is at ${sampleRate} Hz`);
			writeFileSync(path.join(folder, `${name}.wav`), wav(halved(audio), RATE));
		}
		writeFileSync(done, '');
	}
	const takes = new Map<string, Float32Array>();
	for (const file of readdirSync(folder).sort()) {
		if (!file.endsWith('.wav')) continue;
		const { audio } = parseWav(readFileSync(path.join(folder, file)), file);
		takes.set(file.replace(`_${signal}.wav`, ''), audio);
	}
	return takes;
}

/** The rig's notes as pairs: the guitar's signal at full level, as FreePats' takes are, and a microphone's recording of it. */
function rigPairs(direct: Map<string, Float32Array>, recorded: Map<string, Float32Array>): Pair[] {
	const cut = (audio: Float32Array) => {
		const start = Math.max(0, attackStart(audio, RATE) - Math.round(BEFORE * RATE));
		const out = new Float64Array(Math.round((BEFORE + SECONDS) * RATE));
		out.set(audio.subarray(start, start + out.length));
		return out;
	};
	const found: Pair[] = [];
	for (const [name, guitar] of direct) {
		const recording = recorded.get(name);
		if (!recording) continue;
		const signal = cut(guitar);
		const peak = signal.reduce((most, value) => Math.max(most, Math.abs(value)), 0);
		for (let i = 0; i < signal.length; i++) signal[i] /= peak;
		const levels = bandLevels(cut(recording), RATE);
		found.push({
			name,
			soft: false,
			rate: RATE,
			direct: signal,
			target: levels,
			counted: levels.map((bands) => bands.map((level) => level >= Math.max(...bands) - FLOOR))
		});
	}
	return found;
}

type Speaker = Pick<AmpSettings, 'lowCut' | 'highCut' | 'steep' | 'bands'>;

/** What a speaker lets through of each band, in decibels about its own middle. */
function heardThrough(speaker: Speaker): number[] {
	const levels = CENTRES.map((centre) => {
		const low = decibels(new Biquad().highPass(RATE, speaker.lowCut).gainAt(RATE, centre));
		const high = decibels(new Biquad().lowPass(RATE, speaker.highCut).gainAt(RATE, centre));
		return speaker.bands.reduce(
			(sum, gain, b) =>
				sum + decibels(new Biquad().peak(RATE, BANDS[b], BAND_Q, gain).gainAt(RATE, centre)),
			low + (speaker.steep ? 2 : 1) * high
		);
	});
	const mean = levels.reduce((sum, level) => sum + level, 0) / levels.length;
	return levels.map((level) => level - mean);
}

/**
 * A speaker's response with the bands its recordings do not give filled in.
 * A clean guitar holds next to nothing above 5 kHz, so no take says how the
 * speaker falls there, which is what a distorted sound is shaped by: there
 * (and under the lowest note) the response goes on as the measured cabinet's
 * does, from the nearest band the recordings give.
 */
function completed(offsets: number[], pairs: Pair[], cabinet: number[]): number[] {
	const known = CENTRES.map((_, band) =>
		pairs.some((pair) => pair.counted.some((bands) => bands[band]))
	);
	const first = known.indexOf(true);
	const last = known.lastIndexOf(true);
	return offsets.map((offset, band) => {
		const from = Math.min(last, Math.max(first, band));
		return offsets[from] + cabinet[band] - cabinet[from];
	});
}

/**
 * Fits the clean sound to the rig and writes each of its speakers as a
 * candidate for the sound bench: the app's SoundFont under another name, with
 * a table beside it of the amps that stand in (the clean one fitted, the
 * overdriven and distorted ones with the speaker alone changed) and of their
 * levels.
 */
async function rig(out: string): Promise<void> {
	const direct = await rigTakes('DI');
	const pairs = {} as Record<Mic, Pair[]>;
	for (const mic of Object.keys(MICS) as Mic[]) pairs[mic] = rigPairs(direct, await rigTakes(mic));
	console.log(`${pairs.dyn.length} notes of the rig compared`);
	const fit = searched('clean', pairs.dyn, 0, 'rig').settings;
	const measured = await cabinet();
	const offsets = {} as Record<Mic, number[]>;
	for (const mic of Object.keys(MICS) as Mic[]) {
		offsets[mic] = completed(
			distance(pairs[mic], played(pairs[mic], fit), true).bandOffset,
			pairs[mic],
			measured
		);
		console.log(
			`  ${MICS[mic]}: ${offsets[mic].map((value) => value.toFixed(0)).join(' ')} dB, from ${CENTRES[0]} Hz up by thirds of an octave`
		);
	}
	const speakers: [string, number[], Pair[]][] = [
		['rig-sm57', offsets.dyn, pairs.dyn],
		['rig-sm57-ribbon', together(offsets.dyn, offsets.rib), pairs.dyn],
		['rig-c414', offsets.cond, pairs.cond],
		['cab-v30', measured, pairs.dyn]
	];
	console.log(
		`  the app's clean sound is ${distance(pairs.dyn, played(pairs.dyn, AMPS.clean), false).error.toFixed(2)} dB off the SM57's recordings`
	);

	mkdirSync(out, { recursive: true });
	const soundFont = path.join(ROOT, 'static', SOUNDFONT);
	const bytes = new Uint8Array(readFileSync(soundFont));
	for (const [name, wanted, compared] of speakers) {
		const found = speakerFor(wanted);
		const speaker: Speaker = {
			lowCut: found.lowCut,
			highCut: found.highCut,
			steep: found.steep,
			bands: found.bands
		};
		const clean: AmpSettings = {
			...AMPS.clean,
			power: rounded(fit.power, 1),
			sag: rounded(fit.sag, 2),
			...speaker
		};
		const distortion: AmpSettings = { ...AMPS.distortion, ...speaker };
		const amps: Record<number, AmpSettings> = {
			27: clean,
			28: clean,
			29: overdriven(distortion),
			30: distortion
		};
		const trims: Record<number, number> = { ...TRIMS };
		for (const program of Object.keys(amps).map(Number)) {
			const loudness = measure(bytes, phrase(program), `Program ${program}`, amps);
			trims[program] = rounded(RECIPE.loudness - loudness, 1);
		}
		console.log(
			`${name}: speaker ${found.error.toFixed(2)} dB off its bands, clean sound ` +
				`${distance(compared, played(compared, clean), false).error.toFixed(2)} dB off the recordings`
		);
		console.log(`  ${JSON.stringify(speaker)}`);
		const now = heardThrough(AMPS.distortion);
		console.log(
			`  beside the app's distorted speaker: ${heardThrough(speaker)
				.map((level, band) => (level - now[band]).toFixed(0))
				.join(' ')} dB`
		);
		console.log(`  power ${clean.power}, sag ${clean.sag}; trims ${JSON.stringify(trims)}`);
		const file = path.join(out, `${name}.sf3`);
		rmSync(file, { force: true });
		linkSync(soundFont, file);
		writeFileSync(file.replace(/\.sf3$/, '.json'), JSON.stringify({ sounds: SOUNDS, trims, amps }));
	}
}

/** node scripts/sounds/run.js calibrate [<sound> ...] | search <sound> <stages> | rig <out-dir> */
export async function main(args: string[]): Promise<void> {
	await BasicSoundBank.ready;
	if (args[0] === 'rig') {
		if (!args[1]) throw new Error('usage: node scripts/sounds/run.js calibrate rig <out-dir>');
		await rig(path.resolve(args[1]));
		return;
	}
	const direct = loadBank(await sourceFile(DIRECT));
	if (args[0] === 'search') {
		const sound = args[1] as Sound;
		if (!(sound in TARGETS) || !/^\d$/.test(args[2] ?? ''))
			throw new Error('usage: node scripts/sounds/run.js calibrate search <sound> <stages>');
		const target = loadBank(await sourceFile(TARGETS[sound]));
		searched(sound, pairs(direct, target, FITTED), Number(args[2]));
		return;
	}
	const sounds = (args.length > 0 ? args : Object.keys(TARGETS)) as Sound[];
	const amps: Record<string, AmpSettings> = { ...AMPS };
	for (const sound of sounds) {
		if (!(sound in TARGETS))
			throw new Error(`no sound "${sound}": ${Object.keys(TARGETS).join(', ')}`);
		amps[sound] = await fitted(sound, direct);
	}
	const { error, ...speaker } = speakerFor(await cabinet());
	console.log(`cabinet: speaker ${error.toFixed(2)} dB off its bands`);
	console.log(`  ${JSON.stringify(speaker)}`);
	for (const sound of THROUGH_CABINET) amps[sound] = { ...amps[sound], ...speaker };
	amps.overdrive = overdriven(amps.distortion);
	const source = `// Written by scripts/sounds/calibrate.ts: do not edit.

import type { AmpSettings } from './amp';

/**
 * The amp sounds. Their valves are fitted to FreePats' recordings of its
 * electric guitar through an amp, but the overdriven one's, which are the
 * distortion's with the gain turned down. The jazz sound's speaker is the one
 * those recordings imply; the others play through a measured cabinet, a
 * Celestion Vintage 30 by a Shure SM57 (Jester's Brutal Pack, CC0).
 */
export const AMPS = ${JSON.stringify({ jazz: amps.jazz, clean: amps.clean, overdrive: amps.overdrive, distortion: amps.distortion })} satisfies Record<string, AmpSettings>;
`;
	writeFileSync(OUT, await format(source, { ...(await resolveConfig(OUT)), filepath: OUT }));
	console.log(`Wrote ${path.relative(ROOT, OUT)}`);
}
