import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listen } from './microphone';

describe('listen', () => {
	const stop = vi.fn();
	const track = Object.assign(new EventTarget(), { stop });

	beforeEach(() => {
		stop.mockClear();
		vi.stubGlobal('navigator', {
			mediaDevices: { getUserMedia: () => Promise.resolve({ getTracks: () => [track] }) }
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('lets the microphone go when no audio context opens', async () => {
		vi.stubGlobal(
			'AudioContext',
			class {
				constructor() {
					throw new Error('no context');
				}
			}
		);
		await expect(
			listen(
				() => {},
				() => {}
			)
		).rejects.toThrow('no context');
		expect(stop).toHaveBeenCalledOnce();
	});

	it('lets the microphone and the context go when the stream cannot be read', async () => {
		const close = vi.fn(() => Promise.resolve());
		vi.stubGlobal(
			'AudioContext',
			class {
				close = close;
				createMediaStreamSource() {
					throw new Error('no source');
				}
			}
		);
		await expect(
			listen(
				() => {},
				() => {}
			)
		).rejects.toThrow('no source');
		expect(stop).toHaveBeenCalledOnce();
		expect(close).toHaveBeenCalledOnce();
	});

	it('says when the microphone goes away', async () => {
		vi.stubGlobal('requestAnimationFrame', () => 1);
		vi.stubGlobal('cancelAnimationFrame', () => {});
		vi.stubGlobal(
			'AudioContext',
			class {
				sampleRate = 48000;
				close = () => Promise.resolve();
				resume = () => Promise.resolve();
				createMediaStreamSource = () => ({ connect: () => {}, disconnect: () => {} });
				createAnalyser = () => ({ fftSize: 2048 });
			}
		);
		const onended = vi.fn();
		await listen(() => {}, onended);
		expect(onended).not.toHaveBeenCalled();
		track.dispatchEvent(new Event('ended'));
		expect(onended).toHaveBeenCalledOnce();
	});
});
