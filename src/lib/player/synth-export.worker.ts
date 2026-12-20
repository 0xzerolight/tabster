// Renders the WAV and MP3 downloads off the page's thread (see synth-export.ts):
// the page posts `start` with the score, its settings and the mix, then
// `render` for each chunk, one request at a time. The worker fetches the
// files of the song's sounds itself (the service worker keeps them) and
// decodes the song's samples once more, apart from the player's.

import * as alphaTab from '@coderline/alphatab/core';
import { fetchBytes } from './sound-loader';
import { SOUNDS } from './sound-set';
import {
	songExporter,
	type SongExporter,
	type SynthRequest,
	type SynthResponse
} from './synth-export';

/** The worker's global scope (the project's types are the page's, not a worker's). */
const scope = self as unknown as {
	postMessage(message: SynthResponse, transfer: Transferable[]): void;
	onmessage: ((event: MessageEvent<SynthRequest>) => void) | null;
};
const post = (response: SynthResponse, transfer: Transferable[] = []) =>
	scope.postMessage(response, transfer);

let exporter: SongExporter | null = null;

async function handle(request: SynthRequest): Promise<void> {
	switch (request.type) {
		case 'start': {
			const soundFonts = await Promise.all(
				request.soundFiles.map((file) => fetchBytes(file, () => {}))
			);
			const settings = alphaTab.model.JsonConverter.jsObjectToSettings(request.settings);
			const score = alphaTab.model.JsonConverter.jsObjectToScore(request.score, settings);
			exporter = songExporter(score, settings, soundFonts, request.mix, SOUNDS, {
				trackSounds: request.trackSounds
			});
			post({ type: 'started' });
			return;
		}
		case 'render': {
			if (!exporter) throw new Error('The synthesizer was not started.');
			const rendered = exporter.render(request.milliseconds);
			if (!rendered) {
				exporter = null;
				post({ type: 'chunk', chunk: null });
				return;
			}
			const { samples, currentTime, endTime } = rendered;
			post({ type: 'chunk', chunk: { samples, currentTime, endTime } }, [samples.buffer]);
			return;
		}
	}
}

scope.onmessage = (event) => {
	handle(event.data).catch((error: unknown) => {
		exporter = null;
		post({ type: 'error', message: (error as Error).message || 'The audio could not be made.' });
	});
};
