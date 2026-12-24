import { getLibrary } from '#lib/server/library.js';
import { getAppearance } from '#lib/server/player-state.js';
import type { LayoutServerLoad } from './$types';

/**
 * For every page: the saved theme and highlight colour, and the largest file
 * the server takes, so that a larger one is refused before it is sent.
 */
export const load: LayoutServerLoad = () => {
	const library = getLibrary();
	return { appearance: getAppearance(library), maxFileBytes: library.maxFileBytes };
};
