// The mixer on the synthesizer's channels: each track's volume, mute and solo
// on the channels it sounds on (banks.ts). alphaTab's API knows but one
// channel for all drum tracks.

import type * as alphaTab from '@coderline/alphatab';
import { channelsOf } from './banks';
import type { TrackMix } from './state';

type Synth = Pick<
	alphaTab.synth.IAlphaSynth,
	'setChannelVolume' | 'setChannelMute' | 'setChannelSolo'
>;
type Track = Parameters<typeof channelsOf>[0];

export class ChannelMix {
	/**
	 * The channels told to be mute or solo. The synthesizer keeps that when the
	 * song changes, also for a channel no track is on any more: one still solo
	 * there silences every track.
	 */
	readonly #told = new Set<number>();

	/** Tells the synthesizer what is set of one track's mix. */
	tell(synth: Synth, track: Track, { volume, mute, solo }: Partial<TrackMix>): void {
		for (const channel of channelsOf(track)) {
			if (volume !== undefined) synth.setChannelVolume(channel, volume / 100);
			if (mute !== undefined) synth.setChannelMute(channel, mute);
			if (solo !== undefined) synth.setChannelSolo(channel, solo);
			if (mute || solo) this.#told.add(channel);
		}
	}

	/** Tells it the whole mixer, for the tracks there are now: a channel none of them is on is free again. */
	tellAll(synth: Synth, tracks: readonly Track[], mixer: readonly TrackMix[]): void {
		const used = new Set(tracks.flatMap((track) => [...channelsOf(track)]));
		for (const channel of this.#told) {
			if (used.has(channel)) continue;
			synth.setChannelMute(channel, false);
			synth.setChannelSolo(channel, false);
			this.#told.delete(channel);
		}
		for (const track of tracks) {
			const mix = mixer[track.index];
			if (mix) this.tell(synth, track, mix);
		}
	}
}
