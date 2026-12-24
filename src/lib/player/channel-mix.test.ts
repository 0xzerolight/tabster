import { beforeEach, describe, expect, it } from 'vitest';
import { DRUM_CHANNEL, DRUM_TRACKS } from './banks';
import { ChannelMix } from './channel-mix';

const track = (index: number, primaryChannel: number, secondaryChannel = primaryChannel) => ({
	index,
	playbackInfo: { primaryChannel, secondaryChannel }
});
const FULL = { volume: 100, mute: false, solo: false };

describe('the mixer on the synthesizer’s channels', () => {
	let told: string[];
	let solo: Set<number>;
	let mute: Set<number>;
	const setting = (name: string, channels: () => Set<number>) => (channel: number, on: boolean) => {
		told.push(`${name} ${channel} ${on}`);
		if (on) channels().add(channel);
		else channels().delete(channel);
	};
	const synth = {
		setChannelVolume: (channel: number, volume: number) =>
			void told.push(`volume ${channel} ${volume}`),
		setChannelMute: setting('mute', () => mute),
		setChannelSolo: setting('solo', () => solo)
	};
	beforeEach(() => {
		told = [];
		solo = new Set();
		mute = new Set();
	});

	it('sets what changed, on both of a track’s channels', () => {
		const mix = new ChannelMix();
		mix.tell(synth, track(0, 0, 1), { mute: true });
		mix.tell(synth, track(1, DRUM_CHANNEL), { volume: 40 });
		expect(told).toEqual(['mute 0 true', 'mute 1 true', `volume ${DRUM_TRACKS + 1} 0.4`]);
	});

	it('takes solo and mute back from the channels no track is on any more', () => {
		const mix = new ChannelMix();
		const [guitar, bass] = [track(0, 0, 1), track(1, 2, 3)];
		mix.tellAll(synth, [guitar, bass, track(2, DRUM_CHANNEL)], [FULL, FULL, FULL]);
		mix.tell(synth, track(2, DRUM_CHANNEL), { solo: true });
		mix.tell(synth, guitar, { mute: true });
		expect([...solo]).toEqual([DRUM_TRACKS + 2]);

		// The guitar is deleted: the drums are the second track now, still solo.
		told.length = 0;
		const left = [track(0, 2, 3), track(1, DRUM_CHANNEL)];
		mix.tellAll(synth, left, [FULL, { ...FULL, solo: true }]);
		expect([...solo]).toEqual([DRUM_TRACKS + 1]);
		expect([...mute]).toEqual([]);
		expect(told.slice(0, 6)).toEqual([
			`mute ${DRUM_TRACKS + 2} false`,
			`solo ${DRUM_TRACKS + 2} false`,
			'mute 0 false',
			'solo 0 false',
			'mute 1 false',
			'solo 1 false'
		]);

		// Said once; and the track that is solo is deleted.
		told.length = 0;
		mix.tellAll(synth, left.slice(0, 1), [FULL]);
		expect([...solo]).toEqual([]);
		expect(told).not.toContain('mute 0 false');
	});
});
