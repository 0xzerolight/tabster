// A guitar amplifier and its speaker, for the electric guitars: their samples
// are recorded straight from the guitar, and this is what makes them a sound.
// A whole track goes through one amp, as a guitar does, so the notes of a
// chord distort together (which is what a power chord's growl is) and a palm
// mute is a muted string driving the amp, not a filtered recording of one.
//
// The chain, in the order a signal meets it:
// - a gate, which closes on the hiss a quiet guitar would have amplified;
// - the lows thinned and a band pushed, which decide what the valves bite on;
// - the valve stages: each a curve (filters.ts) at twice the sample rate, with
//   the stage's own dulling of the highs after it;
// - the power stage: one more, gentler curve, which gives way a little under
//   a loud signal (its supply sags);
// - the speaker cabinet: nothing below its low cut or above its high cut, and
//   its response in bands between them.
//
// The numbers for each sound (voicing-data.ts) are fitted to recordings by
// scripts/sounds/calibrate.ts; how loud each program comes out is levelled
// after the amp (hook.ts). Nothing here depends on the size of the blocks it
// is given.
//
// Pure (no DOM, no alphaTab).

import { Biquad, Curve, OnePole, Oversampler } from './filters';

/** One amp sound. Gains are in decibels, frequencies in hertz. */
export interface AmpSettings {
	/** Gain into the amp. */
	drive: number;
	/** Below this the lows are thinned before the valves, which keeps a distorted sound tight. */
	tight: number;
	/** Lift of the band around `PUSH_HERTZ` before the valves. */
	push: number;
	/** How many valve stages distort in a row; none for a clean amp. */
	stages: number;
	/** Gain into each stage after the first. */
	gain: number;
	/** How far off centre the valves work, from 0: the two halves of a wave then clip differently. */
	bias: number;
	/** Above this each stage dulls what it puts out. */
	smooth: number;
	/** Gain into the power stage. */
	power: number;
	/** How much the power stage gives way under a loud signal, from 0. */
	sag: number;
	/** The speaker plays nothing below this. */
	lowCut: number;
	/** Nor above this, */
	highCut: number;
	/** falling off twice as steeply when set. */
	steep: boolean;
	/** The speaker's response at each of `BANDS`. */
	bands: readonly number[];
}

/** The band pushed before the valves: the mid hump of an overdrive pedal. */
export const PUSH_HERTZ = 720;
const PUSH_Q = 0.7;

/** The centres of the speaker's bands, two thirds of an octave apart, and how narrow each is. */
export const BANDS = [80, 125, 200, 315, 500, 800, 1250, 2000, 3150, 5000, 8000];
export const BAND_Q = 2.1;

/**
 * The gate: fully open above this level of the guitar's signal (below it, a
 * signal half as strong comes through an eighth as strong), and how fast it
 * closes, in seconds.
 */
const GATE_OPEN = 10 ** (-62 / 20);
const GATE_RELEASE = 0.025;
/** How fast the power stage's supply follows the signal down and back up, in seconds. */
const SAG_ATTACK = 0.01;
const SAG_RELEASE = 0.15;
/** Below this a stage's output holds no sound, only the offset its bias makes. */
const BLOCK_HERTZ = 40;

const gainOf = (decibels: number) => 10 ** (decibels / 20);
const perSample = (seconds: number, sampleRate: number) =>
	1 - Math.exp(-1 / (seconds * sampleRate));

/** One valve stage: its curve, then its output without its offset and its highs. */
interface Stage {
	curve: Curve;
	block: OnePole;
	smooth: OnePole;
	gain: number;
}

export class Amp {
	readonly #settings: AmpSettings;
	readonly #drive: number;
	readonly #before: Biquad[] = [];
	readonly #stages: Stage[] = [];
	readonly #over = new Oversampler();
	readonly #power = new Curve(0);
	readonly #powerGain: number;
	readonly #powerBlock: OnePole;
	readonly #speaker: Biquad[] = [];
	readonly #gateRelease: number;
	readonly #sagAttack: number;
	readonly #sagRelease: number;
	#gate = 0;
	#supply = 0;
	#doubled = new Float64Array(0);

	constructor(sampleRate: number, settings: AmpSettings) {
		this.#settings = settings;
		this.#drive = gainOf(settings.drive);
		this.#before.push(new Biquad().highPass(sampleRate, settings.tight));
		if (settings.push !== 0)
			this.#before.push(new Biquad().peak(sampleRate, PUSH_HERTZ, PUSH_Q, settings.push));
		for (let i = 0; i < settings.stages; i++) {
			this.#stages.push({
				curve: new Curve(settings.bias),
				block: new OnePole(2 * sampleRate, BLOCK_HERTZ),
				smooth: new OnePole(2 * sampleRate, settings.smooth),
				// A valve stage turns its signal over, so the bias clips each half in turn.
				gain: i === 0 ? 1 : -gainOf(settings.gain)
			});
		}
		this.#powerGain = gainOf(settings.power);
		this.#powerBlock = new OnePole(2 * sampleRate, BLOCK_HERTZ);
		this.#speaker.push(new Biquad().highPass(sampleRate, settings.lowCut));
		settings.bands.forEach((decibels, i) => {
			if (decibels !== 0)
				this.#speaker.push(new Biquad().peak(sampleRate, BANDS[i], BAND_Q, decibels));
		});
		this.#speaker.push(new Biquad().lowPass(sampleRate, settings.highCut));
		if (settings.steep) this.#speaker.push(new Biquad().lowPass(sampleRate, settings.highCut));
		this.#gateRelease = perSample(GATE_RELEASE, sampleRate);
		this.#sagAttack = perSample(SAG_ATTACK, 2 * sampleRate);
		this.#sagRelease = perSample(SAG_RELEASE, 2 * sampleRate);
	}

	/** Plays `frames` samples of a guitar's signal through the amp, in place. */
	run(block: Float64Array, frames: number): void {
		const { stages, sag } = this.#settings;
		// The gate: it follows the signal's peaks, and closes as they sink below its level.
		let gate = this.#gate;
		const release = this.#gateRelease;
		const drive = this.#drive;
		for (let i = 0; i < frames; i++) {
			const level = Math.abs(block[i]);
			gate = level > gate ? level : gate + release * (level - gate);
			block[i] *= stages > 0 && gate < GATE_OPEN ? drive * (gate / GATE_OPEN) ** 2 : drive;
		}
		this.#gate = gate < 1e-18 ? 0 : gate;
		for (const filter of this.#before) filter.run(block, frames);

		if (this.#doubled.length < 2 * frames) this.#doubled = new Float64Array(2 * frames);
		const doubled = this.#doubled;
		this.#over.up(block, doubled, frames);
		for (const stage of this.#stages) {
			stage.curve.run(doubled, 2 * frames, stage.gain);
			stage.block.high(doubled, 2 * frames);
			stage.smooth.low(doubled, 2 * frames);
		}
		if (sag > 0) {
			let supply = this.#supply;
			const attack = this.#sagAttack;
			const recover = this.#sagRelease;
			for (let i = 0; i < 2 * frames; i++) {
				const level = Math.abs(doubled[i]);
				supply += (level > supply ? attack : recover) * (level - supply);
				doubled[i] /= 1 + sag * supply;
			}
			this.#supply = supply < 1e-18 ? 0 : supply;
		}
		this.#power.run(doubled, 2 * frames, this.#powerGain);
		this.#powerBlock.high(doubled, 2 * frames);
		this.#over.down(doubled, block, frames);

		for (const filter of this.#speaker) filter.run(block, frames);
	}

	/** Forgets every sound still in it. */
	clear(): void {
		this.#gate = 0;
		this.#supply = 0;
		this.#over.clear();
		this.#power.clear();
		this.#powerBlock.clear();
		for (const filter of [...this.#before, ...this.#speaker]) filter.clear();
		for (const stage of this.#stages) {
			stage.curve.clear();
			stage.block.clear();
			stage.smooth.clear();
		}
	}
}
