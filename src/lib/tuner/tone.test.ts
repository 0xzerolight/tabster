import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReferenceTone } from './tone';

/** An AudioParam that writes down what it is told. */
const param = () => {
	const events: [string, number, number][] = [];
	return {
		events,
		setValueAtTime: (value: number, time: number) => events.push(['set', value, time]),
		linearRampToValueAtTime: (value: number, time: number) => events.push(['ramp', value, time])
	};
};

class FakeOscillator {
	frequency = { value: 0 };
	onended: (() => void) | null = null;
	setPeriodicWave = vi.fn();
	connect = (next: unknown) => next;
	start = vi.fn();
	stop = vi.fn();
}

class FakeContext {
	currentTime = 5;
	destination = {};
	oscillators: FakeOscillator[] = [];
	gains: { gain: ReturnType<typeof param>; connect: (next: unknown) => unknown }[] = [];
	resume = vi.fn(() => Promise.resolve());
	close = vi.fn(() => Promise.resolve());
	createPeriodicWave = vi.fn(() => ({}));
	createOscillator() {
		const oscillator = new FakeOscillator();
		this.oscillators.push(oscillator);
		return oscillator;
	}
	createGain() {
		const node = { gain: param(), connect: (next: unknown) => next };
		this.gains.push(node);
		return node;
	}
}

describe('createReferenceTone', () => {
	let contexts: FakeContext[];

	beforeEach(() => {
		contexts = [];
		vi.stubGlobal(
			'AudioContext',
			class extends FakeContext {
				constructor() {
					super();
					contexts.push(this);
				}
			}
		);
	});
	afterEach(() => vi.unstubAllGlobals());

	it('plays the frequency, faded in and out', () => {
		const tone = createReferenceTone(() => {});
		expect(contexts).toHaveLength(0);
		tone.play(196);
		const [context] = contexts;
		expect(context.resume).toHaveBeenCalled();
		const [oscillator] = context.oscillators;
		expect(oscillator.frequency.value).toBe(196);
		expect(oscillator.start).toHaveBeenCalledWith(5);

		const events = context.gains[0].gain.events;
		expect(events.map(([kind]) => kind)).toEqual(['set', 'ramp', 'set', 'ramp']);
		expect(events[0]).toEqual(['set', 0, 5]);
		expect(events[1][2]).toBeGreaterThan(5);
		expect(events[2][1]).toBe(events[1][1]);
		expect(events[3][1]).toBe(0);
		// It stops only once it is silent.
		expect(oscillator.stop.mock.calls[0][0]).toBeGreaterThan(events[3][2]);
	});

	it('tells when the last tone has ended, not one another replaced', () => {
		const ended = vi.fn();
		const tone = createReferenceTone(ended);
		tone.play(196);
		tone.play(247);
		const [context] = contexts;
		expect(contexts).toHaveLength(1);
		const [first, second] = context.oscillators;
		expect(first.stop).toHaveBeenCalledTimes(2);
		first.onended!();
		expect(ended).not.toHaveBeenCalled();
		second.onended!();
		expect(ended).toHaveBeenCalledOnce();
	});

	it('fades out when stopped early', () => {
		const ended = vi.fn();
		const tone = createReferenceTone(ended);
		tone.stop();
		tone.play(196);
		const [context] = contexts;
		context.currentTime = 6;
		tone.stop();
		const [oscillator] = context.oscillators;
		const events = context.gains[1].gain.events;
		expect(events[0]).toEqual(['set', 1, 6]);
		expect(events[1][1]).toBe(0);
		expect(oscillator.stop.mock.calls[1][0]).toBeGreaterThan(events[1][2]);
		// Already fading: another tone does not bring it back up.
		tone.play(247);
		expect(events).toHaveLength(2);
		context.oscillators[1].onended!();
		expect(ended).toHaveBeenCalledOnce();
	});

	it('closes its audio context', () => {
		const tone = createReferenceTone(() => {});
		tone.close();
		tone.play(196);
		tone.close();
		expect(contexts[0].close).toHaveBeenCalledOnce();
	});
});
