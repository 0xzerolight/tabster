// What the browser keeps for offline use, as the header's "Offline copies" row
// shows and empties it.

import { holdsCopies } from './strategy';

/** The space Tabster takes in this browser, in bytes: the copies, the app itself and its sounds. */
export async function spaceUsed(): Promise<number> {
	return (await navigator.storage.estimate()).usage ?? 0;
}

/**
 * Removes the stored pages, data and audio; the app and its sounds stay. The
 * caches are emptied, not deleted: the worker reads which version is newer
 * from the order they were made in (`olderCaches`).
 */
export async function clearCopies(): Promise<void> {
	for (const name of (await caches.keys()).filter(holdsCopies)) {
		const cache = await caches.open(name);
		await Promise.all((await cache.keys()).map((key) => cache.delete(key)));
	}
}
