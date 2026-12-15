// Autosaving the editor's draft: after each change the score is exported (as
// Guitar Pro 7) and PUT to the server once changes stop for a moment. Only
// the latest score matters, so a change made while a save is in flight is
// sent after it; a failed save is retried. No DOM here.

export type DraftState = 'none' | 'pending' | 'saved' | 'error';

export interface DraftSaverOptions {
	/** `PUT` target: /api/tabs/[id]/draft. */
	url: string;
	/** Makes the file to send. Called when the save goes out, not on every change. */
	build: () => Uint8Array<ArrayBuffer>;
	/** Quiet time after the last change before saving, in milliseconds. */
	delay?: number;
	/** Wait before retrying a failed save, in milliseconds. */
	retry?: number;
	/** 'saved' when the tab already has a draft on the server, else 'none'. */
	initial?: 'none' | 'saved';
	onstate?: (state: DraftState) => void;
	fetch?: typeof fetch;
}

export interface DraftSaver {
	readonly state: DraftState;
	/** Whether the server lacks some change: waiting, in flight or failed. */
	readonly unsaved: boolean;
	/** The score changed; it is saved after the delay (a later change pushes it back). */
	changed(): void;
	/** Saves a waiting change now. Resolves true once the server has every change. */
	flush(): Promise<boolean>;
	/**
	 * Drops any waiting change and lets a save in flight finish, then reports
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
	let dirty = false;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let chain = Promise.resolve();

	const report = (next: DraftState) => {
		state = next;
		options.onstate?.(next);
	};

	const stop = () => {
		if (timer) clearTimeout(timer);
		timer = null;
	};

	const schedule = (wait: number) => {
		stop();
		timer = setTimeout(() => void enqueue(), wait);
	};

	async function attempt(): Promise<void> {
		if (!dirty) return;
		dirty = false;
		try {
			const body = options.build();
			const response = await send(options.url, {
				method: 'PUT',
				headers: { 'content-type': DRAFT_CONTENT_TYPE },
				body
			});
			if (!response.ok) throw new Error(`the server answered ${response.status}`);
			if (!dirty) report('saved');
		} catch {
			dirty = true;
			report('error');
			schedule(retry);
		}
	}

	function enqueue(): Promise<void> {
		stop();
		chain = chain.then(attempt);
		return chain;
	}

	return {
		get state() {
			return state;
		},
		get unsaved() {
			return dirty || state === 'pending' || state === 'error';
		},
		changed() {
			dirty = true;
			if (state !== 'error') report('pending');
			schedule(delay);
		},
		async flush() {
			await enqueue();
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
