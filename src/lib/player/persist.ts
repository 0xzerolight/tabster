// Debounced saves of the player's state to the server: changes within the
// delay merge into one PATCH, and PATCHes go out one at a time in order. A
// change the server did not take stays waiting: the next change or a flush
// sends it again, under whatever changed since.

export type SaveState = 'idle' | 'pending' | 'error';

export interface Saver<T> {
	/** Queues a change; it is sent after the delay, merged with later changes. */
	save(patch: Partial<T>): void;
	/**
	 * Sends what is waiting now, a change that failed before included.
	 * `keepalive` lets the request outlive the page, for when it is being
	 * closed or left.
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
	/** What the server does not have yet. */
	let waiting: Partial<T> | null = null;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let chain = Promise.resolve();
	let inFlight = 0;
	let failed = false;

	const take = () => {
		const patch = waiting;
		waiting = null;
		return patch;
	};
	const report = () => options.onstate?.(timer || inFlight ? 'pending' : failed ? 'error' : 'idle');

	function flush(keepalive = false): Promise<void> {
		if (timer) clearTimeout(timer);
		timer = null;
		if (!waiting) return chain;
		inFlight++;
		chain = chain.then(async () => {
			// An earlier PATCH of the chain may have taken it along already.
			const patch = take();
			try {
				if (!patch) return;
				let ok = false;
				try {
					const response = await send(url, {
						method: 'PATCH',
						headers: { 'content-type': 'application/json' },
						body: JSON.stringify(patch),
						keepalive
					});
					ok = response.ok;
				} catch {
					// No answer at all: offline, or the server is down.
				}
				failed = !ok;
				if (!ok) waiting = { ...patch, ...waiting };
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
			if (timer) clearTimeout(timer);
			timer = setTimeout(() => void flush(), delay);
			report();
		},
		flush
	};
}
