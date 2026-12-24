// One change to many tabs of the library: which rows are selected, and the
// requests sent one after another to the endpoint that changes one tab.

import type { ApiError, LibraryItem } from '#lib/types.js';

/** What the library's selection bar offers. */
export type BulkAction = 'details' | 'difficulty' | 'playlist' | 'delete';

/** A change the library's selection bar makes to each selected tab. */
export interface BulkTask {
	/** Said while it runs ("Deleting"). */
	doing: string;
	/** Said once it is done, after the number of tabs ("deleted"). */
	did: string;
	/** Changes one tab; an answer that is not ok is a failure. */
	change: (tab: LibraryItem) => Promise<Response>;
}

/** How far a run is: `done` tabs changed, `failed` ones named with the reason. */
export interface BulkProgress {
	total: number;
	done: number;
	failed: { id: number; title: string; reason: string }[];
}

/**
 * The selection after a row's checkbox was set to `on`. With `from`, the row
 * ticked before it (Shift held), every row between the two gets that state.
 */
export function tick(
	selected: readonly number[],
	shown: readonly number[],
	id: number,
	on: boolean,
	from: number | null
): number[] {
	const end = shown.indexOf(id);
	const start = from === null ? -1 : shown.indexOf(from);
	const range = start === -1 ? [id] : shown.slice(Math.min(start, end), Math.max(start, end) + 1);
	return on
		? [...selected, ...range.filter((other) => !selected.includes(other))]
		: selected.filter((other) => !range.includes(other));
}

/** The value all of them have, or null when they differ. */
export function sharedValue(values: readonly string[]): string | null {
	return values.every((value) => value === values[0]) ? (values[0] ?? null) : null;
}

/** What went wrong, in the server's words. */
export async function failureReason(response: Response): Promise<string> {
	const body = (await response.json().catch(() => null)) as ApiError | null;
	return body?.message ?? `The server answered ${response.status}.`;
}

/**
 * Changes each tab, one request at a time in the order given, and goes on past
 * those that fail. `onstep` hears of the start and of every tab after it.
 */
export async function inTurn<Item extends Pick<LibraryItem, 'id' | 'title'>>(
	items: readonly Item[],
	change: (item: Item) => Promise<Response>,
	onstep: (progress: BulkProgress) => void
): Promise<BulkProgress> {
	let progress: BulkProgress = { total: items.length, done: 0, failed: [] };
	onstep(progress);
	for (const item of items) {
		let reason: string | null;
		try {
			const response = await change(item);
			reason = response.ok ? null : await failureReason(response);
		} catch {
			reason = 'The server could not be reached.';
		}
		progress =
			reason === null
				? { ...progress, done: progress.done + 1 }
				: { ...progress, failed: [...progress.failed, { id: item.id, title: item.title, reason }] };
		onstep(progress);
	}
	return progress;
}
