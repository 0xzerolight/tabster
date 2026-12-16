// Encodes an MP3 off the page's thread (see mp3.ts): the page posts `start`,
// the rendered chunks as they come and `finish`; each chunk is acknowledged
// once encoded, so the page can show progress, and the file comes back at the
// end. Messages are handled strictly in order, the first waiting for LAME to load.

import {
	concatBytes,
	createMp3Encoder,
	type Mp3Encoder,
	type Mp3Request,
	type Mp3Response
} from './mp3';

/** The worker's global scope (the project's types are the page's, not a worker's). */
const scope = self as unknown as {
	postMessage(message: Mp3Response, transfer: Transferable[]): void;
	onmessage: ((event: MessageEvent<Mp3Request>) => void) | null;
};
const post = (response: Mp3Response, transfer: Transferable[] = []) =>
	scope.postMessage(response, transfer);

let encoder: Mp3Encoder | null = null;
let parts: Uint8Array[] = [];
let encoded = 0;
let failed = false;
let queue = Promise.resolve();

async function handle(request: Mp3Request): Promise<void> {
	switch (request.type) {
		case 'start':
			encoder = await createMp3Encoder(request.sampleRate);
			parts = [];
			encoded = 0;
			return;
		case 'chunk':
			if (!encoder) throw new Error('The MP3 encoder was not started.');
			parts.push(encoder.encode(request.samples));
			post({ type: 'encoded', chunks: ++encoded });
			return;
		case 'finish': {
			if (!encoder) throw new Error('The MP3 encoder was not started.');
			parts.push(encoder.finish());
			encoder = null;
			const bytes = concatBytes(parts);
			parts = [];
			post({ type: 'done', bytes }, [bytes.buffer]);
			return;
		}
	}
}

scope.onmessage = (event) => {
	const request = event.data;
	queue = queue.then(async () => {
		if (failed) return;
		try {
			await handle(request);
		} catch (error) {
			failed = true;
			post({ type: 'error', message: (error as Error).message || 'MP3 encoding failed.' });
		}
	});
};
