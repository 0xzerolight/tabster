// Saves of a source's sync points. Each goes out with the points it was made
// from, the last ones the server is known to have, so that the server can
// refuse it when another window has changed them since.

import type { AudioSource, SyncPoint } from '#lib/types.js';
import { createSaver, type Saver, type SaverOptions } from './persist';
import { sameSync } from './sync';

interface SyncSaverOptions extends Pick<SaverOptions, 'onstate' | 'fetch'> {
	/** The source's id. */
	id: number;
	/** The points the server is known to have, by source: read as a save goes out, set as it is answered. */
	saved: Map<number, SyncPoint[]>;
	/** Another window changed the points: the source as the server has it, nothing saved over it. */
	onconflict: (stored: AudioSource) => void;
}

export function createSyncSaver(
	url: string,
	{ id, saved, onconflict, onstate, fetch: send = (...args) => fetch(...args) }: SyncSaverOptions
): Saver<{ sync: SyncPoint[] }> {
	/** Lists sent without an answer: the server may have taken one of them. */
	let unanswered: SyncPoint[][] = [];

	return createSaver<{ sync: SyncPoint[] }>(url, {
		onstate,
		onconflict: (stored) => onconflict(stored as AudioSource),
		fetch: async (input, init) => {
			const { sync } = JSON.parse(init!.body as string) as { sync: SyncPoint[] };
			const post = () =>
				send(input, { ...init, body: JSON.stringify({ sync, from: saved.get(id) }) });
			const stored = async (response: Response) =>
				((await response.clone().json()) as AudioSource).sync;

			const earlier = unanswered;
			if (!earlier.some((list) => sameSync(list, sync))) unanswered = [...earlier, sync];
			let response = await post();
			if (response.status === 409) {
				saved.set(id, await stored(response));
				// Not another window's points but this one's, taken without an answer.
				if (earlier.some((list) => sameSync(list, saved.get(id)!))) response = await post();
			}
			if (response.ok || response.status === 409) {
				saved.set(id, await stored(response));
				unanswered = [];
			}
			return response;
		}
	});
}
