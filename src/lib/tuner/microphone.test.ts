import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listen } from './microphone';

describe('listen', () => {
	const stop = vi.fn();

	beforeEach(() => {
		stop.mockClear();
		vi.stubGlobal('navigator', {
			mediaDevices: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop }] }) }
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
		await expect(listen(() => {})).rejects.toThrow('no context');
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
		await expect(listen(() => {})).rejects.toThrow('no source');
		expect(stop).toHaveBeenCalledOnce();
		expect(close).toHaveBeenCalledOnce();
	});
});
