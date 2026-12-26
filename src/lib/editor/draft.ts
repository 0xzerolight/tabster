// Autosaving the editor's draft: after each change the score is exported (as
// Guitar Pro 7) and PUT to the server once changes stop for a moment. Only
// the latest score matters, so a change made while a save is in flight is
// sent after it, or beside it when the page may go before the answer comes; what
// becomes of the older one does not matter then. A save the network lost is retried; one that cannot work as
// it is (the score cannot be written, or the server refuses it) waits for the
// next change and says why. A tab that changed in another window or browser is
// the editor's to answer (`onconflict`). No DOM here.

import type { DraftConflict } from '#lib/types.js';

export type DraftState = 'none' | 'pending' | 'saved' | 'error';

export interface DraftSaverOptions {
	/** `PUT` target: /api/tabs/[id]/draft. */
	url: string;
	/** Headers for each save: who saves, and what it takes the tab to be. */
	headers?: () => Record<string, string>;
	/** Makes the file to send, of the score as it is when called: as a save starts, not on every change. */
	build: () => Promise<Uint8Array<ArrayBuffer>>;
	/** Quiet time after the last change before saving, in milliseconds. */
	delay?: number;
	/** Wait before retrying a failed save, in milliseconds. */
	retry?: number;
	/** 'saved' when the tab already has a draft on the server, else 'none'. */
	initial?: 'none' | 'saved';
	/** `problem` says why the last save failed when retrying alone will not help. */
	onstate?: (state: DraftState, problem: string | null) => void;
	/**
	 * The server has something this editor has not seen: true sends the save again
	 * at once (with new headers), false leaves it waiting.
	 */
	onconflict?: (conflict: DraftConflict) => boolean;
	fetch?: typeof fetch;
}

export interface DraftSaver {
	readonly state: DraftState;
	/** Whether the server lacks some change: waiting, in flight or failed. */
	readonly unsaved: boolean;
	/** Why the last save failed, in words, when it is not retried; null otherwise. */
	readonly problem: string | null;
	/** The score changed; it is saved after the delay (a later change pushes it back). */
	changed(): void;
	/**
	 * Saves a waiting change now, without waiting for a save in flight when `going`.
	 * Resolves true once the server has every change.
	 */
	flush(going?: boolean): Promise<boolean>;
	/**
	 * Drops any waiting change and lets the saves in flight finish, then reports
	 * `state` (after the draft was saved as a revision or discarded).
	 */
	settle(state: 'none' | 'saved'): Promise<void>;
	/** Stops the timers. */
	destroy(): void;
}

export const DRAFT_CONTENT_TYPE = 'application/x-guitar-pro';

export function createDraftSaver(options: DraftSaverOptions): DraftSaver {
	const delay = options.delay ?? 800;
	const retry = options.retry ?? 3000;
	const send = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
	let state: DraftState = options.initial ?? 'none';
	let problem: string | null = null;
	let dirty = false;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let chain = Promise.resolve();
	/** How many saves have begun: only the newest has a say in the state. */
	let begun = 0;

	const report = (next: DraftState, why: string | null = null) => {
		state = next;
		problem = why;
		options.onstate?.(next, why);
	};

	const stop = () => {
		if (timer) clearTimeout(timer);
		timer = null;
	};

	const schedule = (wait: number) => {
		stop();
		timer = setTimeout(() => void enqueue(), wait);
	};

	/** Retrying the same score cannot help: the next change or a flush tries again. */
	const fail = (why: string) => {
		dirty = true;
		report('error', why);
	};

	async function attempt(): Promise<void> {
		if (!dirty) return;
		dirty = false;
		const own = ++begun;
		// Taken with the score: what the tab is taken to be may be news by the time
		// the file is written, and this score was not made over that.
		const headers = { 'content-type': DRAFT_CONTENT_TYPE, ...options.headers?.() };
		let body: Uint8Array<ArrayBuffer>;
		try {
			body = await options.build();
		} catch (error) {
			if (own !== begun) return;
			fail(
				`The draft could not be written: ${(error as Error).message}. Undo the last change to save it again.`
			);
			return;
		}
		let response: Response;
		try {
			response = await send(options.url, { method: 'PUT', headers, body });
		} catch {
			if (own !== begun) return;
			// The network: the same request may well go through later.
			dirty = true;
			report('error');
			schedule(retry);
			return;
		}
		if (own !== begun) return;
		if (response.status === 409 && options.onconflict) {
			const conflict = (await response.json()) as DraftConflict;
			fail(conflict.message);
			if (options.onconflict(conflict)) await attempt();
			return;
		}
		if (!response.ok) {
			fail(`The server refused the draft: ${await refusal(response)}`);
			return;
		}
		if (!dirty) report('saved');
	}

	function enqueue(going = false): Promise<void> {
		stop();
		chain = going ? Promise.all([chain, attempt()]).then(() => {}) : chain.then(attempt);
		return chain;
	}

	return {
		get state() {
			return state;
		},
		get unsaved() {
			return dirty || state === 'pending' || state === 'error';
		},
		get problem() {
			return problem;
		},
		changed() {
			dirty = true;
			if (state !== 'error') report('pending');
			schedule(delay);
		},
		async flush(going) {
			await enqueue(going);
			return !dirty && state === 'saved';
		},
		settle(final) {
			stop();
			dirty = false;
			chain = chain.then(() => {
				stop();
				dirty = false;
				report(final);
			});
			return chain;
		},
		destroy: stop
	};
}

/** The server's `{ message }`, or its status. */
async function refusal(response: Response): Promise<string> {
	try {
		const body = (await response.json()) as { message?: unknown };
		if (typeof body.message === 'string') return body.message;
	} catch {
		// Not JSON: say what the status was.
	}
	return `it answered ${response.status}.`;
}
