// Downloads made in the browser from the loaded score. To add a format, add
// an entry to EXPORTS; the download menu lists them in this order. The
// original file is not here: the server sends it (GET /api/tabs/[id]/file).

import * as alphaTab from '@coderline/alphatab';
import { withFileNotation } from './notation';
import type { TabPlayer } from './player.svelte';
import { encodeWav } from './wav';

export type ExportFormat = 'gp' | 'midi' | 'wav';

export interface ExportInfo {
	/** The menu entry. */
	label: string;
	extension: string;
	type: string;
	/** Whether the synthesizer must be ready (its SoundFont is used). */
	needsAudio: boolean;
	/** Makes the file; `progress` gets 0 to 1 for slow formats. */
	build: (player: TabPlayer, progress: (done: number) => void) => Promise<Uint8Array<ArrayBuffer>>;
}

/** The sample rate of WAV downloads. */
export const WAV_SAMPLE_RATE = 44100;

export const EXPORTS: Record<ExportFormat, ExportInfo> = {
	gp: {
		label: 'Guitar Pro',
		extension: 'gp',
		type: 'application/x-guitar-pro',
		needsAudio: false,
		build: (player) => {
			const score = requireScore(player);
			// The file keeps its own sync points, not an attached source's.
			const bytes = withFileNotation(score, () =>
				player.withFileSyncPoints(() =>
					new alphaTab.exporter.Gp7Exporter().export(score, player.api.settings)
				)
			);
			return Promise.resolve(new Uint8Array(bytes));
		}
	},
	midi: {
		label: 'MIDI',
		extension: 'mid',
		type: 'audio/midi',
		needsAudio: false,
		build: (player) => {
			const midi = new alphaTab.midi.MidiFile();
			midi.format = alphaTab.midi.MidiFileFormat.MultiTrack;
			const handler = new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true);
			new alphaTab.midi.MidiFileGenerator(
				requireScore(player),
				player.api.settings,
				handler
			).generate();
			return Promise.resolve(new Uint8Array(midi.toBinary()));
		}
	},
	wav: {
		label: 'WAV audio',
		extension: 'wav',
		type: 'audio/wav',
		needsAudio: true,
		build: async (player, progress) => {
			const options = audioExportOptions(player);
			const exporter = await player.api.exportAudio(options);
			const chunks: Float32Array[] = [];
			try {
				for (;;) {
					const chunk = await exporter.render(500);
					if (!chunk) break;
					chunks.push(chunk.samples);
					if (chunk.endTime > 0) progress(Math.min(1, chunk.currentTime / chunk.endTime));
				}
			} finally {
				exporter.destroy();
			}
			return encodeWav(chunks, { sampleRate: options.sampleRate, channels: 2 });
		}
	}
};

function requireScore(player: TabPlayer) {
	const score = player.score;
	if (!score) throw new Error('No tab is loaded.');
	return score;
}

/**
 * The whole song as the mixer has it: track volumes, mutes, solos, pitch
 * shift and master volume, without the metronome. The speed is the file's:
 * alphaTab's export has no speed option.
 */
export function audioExportOptions(player: TabPlayer): alphaTab.synth.AudioExportOptions {
	const options = new alphaTab.synth.AudioExportOptions();
	options.sampleRate = WAV_SAMPLE_RATE;
	options.masterVolume = player.preferences.masterVolume / 100;
	options.metronomeVolume = 0;
	const soloed = player.mixer.some((mix) => mix.solo);
	for (const track of player.tracks) {
		const mix = player.mixer[track.index];
		const audible = !mix.mute && (!soloed || mix.solo);
		options.trackVolume.set(track.index, audible ? mix.volume / 100 : 0);
		if (!track.isPercussion) options.trackTranspositionPitches.set(track.index, player.state.pitch);
	}
	return options;
}

/** Hands bytes to the browser as a download. */
export function saveFile(bytes: Uint8Array<ArrayBuffer>, filename: string, type: string): void {
	const url = URL.createObjectURL(new Blob([bytes], { type }));
	const link = document.createElement('a');
	link.href = url;
	link.download = filename;
	document.body.append(link);
	link.click();
	link.remove();
	// The download has started from the URL by now; give it a moment before freeing it.
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
