import { getLibrary } from '#lib/server/library.js';
import { getAppearance } from '#lib/server/player-state.js';
import type { LayoutServerLoad } from './$types';

/** The saved theme and highlight colour, for the theme controls on every page. */
export const load: LayoutServerLoad = () => ({ appearance: getAppearance(getLibrary()) });
