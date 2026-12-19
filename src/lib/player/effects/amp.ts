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
//   the stage's own dulling of the highs after it. A sound with `CLEANER_FROM`
//   stages runs them at four times the rate, and takes off what each curve
//   adds above hearing: some of that has folded back from above the rate, as
//   tones of no note, and the next stage would mix those down among the
//   note's own, loud enough to hear over a high one;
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
/** The valve stages from which a sound's valves work at four times the sample rate, not twice. */
const CLEANER_FROM = 3;
/** Above this nothing is heard: what such a sound's stages leave of each curve's output. */
const HEARD = 20000;

const gainOf = (decibels: number) => 10 ** (decibels / 20);
const perSample = (seconds: number, sampleRate: number) =>
	1 - Math.exp(-1 / (seconds * sampleRate));

/** One valve stage: its curve, then its output without what is above hearing (see the top), its offset and its highs. */
interface Stage {
	curve: Curve;
	heard: Biquad | null;
	block: OnePole;
	smooth: OnePole;
	gain: number;
}

export class Amp {
	readonly #settings: AmpSettings;
	readonly #drive: number;
	readonly #before: Biquad[] = [];
	readonly #stages: Stage[] = [];
	/** Twice the sample rate and back, and for four times it, twice that. */
	readonly #over = new Oversampler();
	readonly #further: Oversampler | null;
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
	#fourfold = new Float64Array(0);

	constructor(sampleRate: number, settings: AmpSettings) {
		this.#settings = settings;
		this.#drive = gainOf(settings.drive);
		this.#before.push(new Biquad().highPass(sampleRate, settings.tight));
		if (settings.push !== 0)
			this.#before.push(new Biquad().peak(sampleRate, PUSH_HERTZ, PUSH_Q, settings.push));
		this.#further = settings.stages >= CLEANER_FROM ? new Oversampler() : null;
		// The rate the valves work at: what follows a curve is made for it.
		const rate = (this.#further ? 4 : 2) * sampleRate;
		for (let i = 0; i < settings.stages; i++) {
			this.#stages.push({
				curve: new Curve(settings.bias),
				heard: this.#further ? new Biquad().lowPass(rate, HEARD) : null,
				block: new OnePole(rate, BLOCK_HERTZ),
				smooth: new OnePole(rate, settings.smooth),
				// A valve stage turns its signal over, so the bias clips each half in turn.
				gain: i === 0 ? 1 : -gainOf(settings.gain)
			});
		}
		this.#powerGain = gainOf(settings.power);
		this.#powerBlock = new OnePole(rate, BLOCK_HERTZ);
		this.#speaker.push(new Biquad().highPass(sampleRate, settings.lowCut));
		settings.bands.forEach((decibels, i) => {
			if (decibels !== 0)
				this.#speaker.push(new Biquad().peak(sampleRate, BANDS[i], BAND_Q, decibels));
		});
		this.#speaker.push(new Biquad().lowPass(sampleRate, settings.highCut));
		if (settings.steep) this.#speaker.push(new Biquad().lowPass(sampleRate, settings.highCut));
		this.#gateRelease = perSample(GATE_RELEASE, sampleRate);
		this.#sagAttack = perSample(SAG_ATTACK, rate);
		this.#sagRelease = perSample(SAG_RELEASE, rate);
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
		const further = this.#further;
		if (further && this.#fourfold.length < 4 * frames)
			this.#fourfold = new Float64Array(4 * frames);
		const valves = further ? this.#fourfold : doubled;
		const count = further ? 4 * frames : 2 * frames;
		if (further) further.up(doubled, valves, 2 * frames);
		for (const stage of this.#stages) {
			stage.curve.run(valves, count, stage.gain);
			stage.heard?.run(valves, count);
			stage.block.high(valves, count);
			stage.smooth.low(valves, count);
		}
		if (sag > 0) {
			let supply = this.#supply;
			const attack = this.#sagAttack;
			const recover = this.#sagRelease;
			for (let i = 0; i < count; i++) {
				const level = Math.abs(valves[i]);
				supply += (level > supply ? attack : recover) * (level - supply);
				valves[i] /= 1 + sag * supply;
			}
			this.#supply = supply < 1e-18 ? 0 : supply;
		}
		this.#power.run(valves, count, this.#powerGain);
		this.#powerBlock.high(valves, count);
		if (further) further.down(valves, doubled, 2 * frames);
		this.#over.down(doubled, block, frames);

		for (const filter of this.#speaker) filter.run(block, frames);
	}

	/** Forgets every sound still in it. */
	clear(): void {
		this.#gate = 0;
		this.#supply = 0;
		this.#over.clear();
		this.#further?.clear();
		this.#power.clear();
		this.#powerBlock.clear();
		for (const filter of [...this.#before, ...this.#speaker]) filter.clear();
		for (const stage of this.#stages) {
			stage.curve.clear();
			stage.heard?.clear();
			stage.block.clear();
			stage.smooth.clear();
		}
	}
}
