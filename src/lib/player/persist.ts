// Debounced saves of the player's state to the server: changes within the
// delay merge into one PATCH, and PATCHes go out one at a time in order. A
// change the server did not take stays waiting: the next change or a flush
// sends it again, under whatever changed since. Where nothing answered for the
// server (it is stopped, or the network is gone) it is also sent again every few
// seconds, until the page is left: a later visit may have changed the same.

import { unreachable } from '#lib/offline/unreachable.js';

/** 'conflict': the last change was refused for what the server has instead (`onconflict`). */
export type SaveState = 'idle' | 'pending' | 'error' | 'conflict';

export interface Saver<T> {
	/** Queues a change; it is sent after the delay, merged with later changes. */
	save(patch: Partial<T>): void;
	/**
	 * Sends what is waiting now, a change that failed before included.
	 * `keepalive` lets the request outlive the page, for when it is being
	 * closed or left; what fails then is not sent again by itself.
	 */
	flush(keepalive?: boolean): Promise<void>;
}

export interface SaverOptions {
	delay?: number;
	/** Wait before sending again what an unreachable server did not take, in milliseconds. */
	retry?: number;
	/**
	 * Told whether changes are waiting or being sent, and about failures: 'error'
	 * stands until the server has taken what failed.
	 */
	onstate?: (state: SaveState) => void;
	/**
	 * Given what the server has instead when it refuses a change as made from
	 * something older (409): that change is dropped, and with it any made since.
	 * Without this a 409 is a failure like any other.
	 */
	onconflict?: (stored: unknown) => void;
	fetch?: typeof fetch;
}

export function createSaver<T>(url: string, options: SaverOptions = {}): Saver<T> {
	const delay = options.delay ?? 400;
	const retry = options.retry ?? 3000;
	const send = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
	/** What the server does not have yet. */
	let waiting: Partial<T> | null = null;
	/** Until the next send: the quiet time after a change, or the wait before a retry. */
	let timer: ReturnType<typeof setTimeout> | null = null;
	let chain = Promise.resolve();
	let inFlight = 0;
	let failed = false;
	let refused = false;
	/** The page is being closed or left. */
	let left = false;

	const take = () => {
		const patch = waiting;
		waiting = null;
		return patch;
	};
	const report = () =>
		options.onstate?.(
			failed ? 'error' : timer || inFlight ? 'pending' : refused ? 'conflict' : 'idle'
		);
	const stop = () => {
		if (timer) clearTimeout(timer);
		timer = null;
	};
	const schedule = (wait: number) => {
		stop();
		timer = setTimeout(() => void flush(), wait);
	};

	function flush(keepalive = false): Promise<void> {
		stop();
		left = keepalive;
		if (!waiting) return chain;
		inFlight++;
		chain = chain.then(async () => {
			// An earlier PATCH of the chain may have taken it along already.
			const patch = take();
			try {
				if (!patch) return;
				let ok = false;
				let answered = false;
				refused = false;
				try {
					const response = await send(url, {
						method: 'PATCH',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(patch),
						keepalive
					});
					ok = response.ok;
					answered = !unreachable(response.status);
					if (response.status === 409 && options.onconflict) {
						const stored: unknown = await response.json();
						waiting = null;
						ok = refused = true;
						options.onconflict(stored);
					}
				} catch {
					// No answer at all: offline, or the server is down.
				}
				failed = !ok;
				if (!ok) waiting = { ...patch, ...waiting };
				if (!waiting) stop();
				else if (!ok && !answered && !left && !timer) schedule(retry);
			} finally {
				inFlight--;
				report();
			}
		});
		report();
		return chain;
	}

	return {
		save(patch) {
			waiting = { ...waiting, ...patch };
			schedule(delay);
			report();
		},
		flush
	};
}
