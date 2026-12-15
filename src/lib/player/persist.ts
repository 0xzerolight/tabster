// Debounced saves of the player's state to the server: changes within the
// delay merge into one PATCH, and PATCHes go out one at a time in order.

export type SaveState = 'idle' | 'pending' | 'error';

export interface Saver<T> {
	/** Queues a change; it is sent after the delay, merged with later changes. */
	save(patch: Partial<T>): void;
	/**
	 * Sends what is queued now. `keepalive` lets the request outlive the page,
	 * for when it is being closed or left.
	 */
	flush(keepalive?: boolean): Promise<void>;
}

export interface SaverOptions {
	delay?: number;
	/** Told whether changes are waiting or being sent, and about failures. */
	onstate?: (state: SaveState) => void;
	fetch?: typeof fetch;
}

export function createSaver<T>(url: string, options: SaverOptions = {}): Saver<T> {
	const delay = options.delay ?? 400;
	const send = options.fetch ?? ((...args: Parameters<typeof fetch>) => fetch(...args));
	let queued: Partial<T> | null = null;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let chain = Promise.resolve();
	let inFlight = 0;
	let failed = false;

	const report = () =>
		options.onstate?.(queued || inFlight ? 'pending' : failed ? 'error' : 'idle');

	function flush(keepalive = false): Promise<void> {
		if (timer) clearTimeout(timer);
		timer = null;
		if (!queued) return chain;
		const body = JSON.stringify(queued);
		queued = null;
		inFlight++;
		chain = chain.then(async () => {
			try {
				const response = await send(url, {
					method: 'PATCH',
					headers: { 'content-type': 'application/json' },
					body,
					keepalive
				});
				failed = !response.ok;
			} catch {
				failed = true;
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
			queued = { ...queued, ...patch };
			if (timer) clearTimeout(timer);
			timer = setTimeout(() => void flush(), delay);
			report();
		},
		flush
	};
}
