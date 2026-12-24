// The editor's draft as a Guitar Pro file, written in a worker (draft.worker.ts)
// from a copy of the score: for a long song that takes a good part of a second,
// in which the page would not answer.

import type { Settings } from '@coderline/alphatab';
import { gp7Request, writeGp7, type Gp7Request } from '#lib/player/gp7.js';
import type { Score } from './model';

/** What the worker answers: the file, or why there is none. */
export type DraftFileAnswer = { bytes: Uint8Array<ArrayBuffer> } | { problem: string };

export class DraftFile {
	#worker: Worker | null = null;
	#answer: ((answer: DraftFileAnswer | null) => void) | null = null;

	/** Loads the worker, ahead of the first draft. */
	start(): Worker {
		if (this.#worker) return this.#worker;
		const worker = new Worker(new URL('./draft.worker.ts', import.meta.url), { type: 'module' });
		worker.onmessage = (event: MessageEvent<DraftFileAnswer>) => this.#settle(event.data);
		worker.onerror = (event) => {
			event.preventDefault();
			this.#worker = null;
			this.#settle(null);
		};
		return (this.#worker = worker);
	}

	/** The score as it is now; edits made while the file is written are not in it. One at a time. */
	async write(score: Score, settings: Settings): Promise<Uint8Array<ArrayBuffer>> {
		const request = gp7Request(score, settings);
		const answer = await this.#ask(request);
		// The worker could not be loaded: a server updated since the page was opened
		// has other files. The draft must not depend on that.
		if (!answer) return writeGp7(request);
		if ('problem' in answer) throw new Error(answer.problem);
		return answer.bytes;
	}

	close(): void {
		this.#worker?.terminate();
		this.#worker = null;
	}

	/** Null when the worker is gone. */
	#ask(request: Gp7Request): Promise<DraftFileAnswer | null> {
		return new Promise((resolve) => {
			this.#answer = resolve;
			this.start().postMessage(request);
		});
	}

	#settle(answer: DraftFileAnswer | null): void {
		this.#answer?.(answer);
		this.#answer = null;
	}
}
