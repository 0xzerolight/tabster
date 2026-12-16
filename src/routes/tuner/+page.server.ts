import { getLibrary } from '#lib/server/library.js';
import { getTunerSettings } from '#lib/server/player-state.js';
import type { PageServerLoad } from './$types';

// The tuner's remembered settings. A tab's tuning comes in the URL
// (`?tuning=…&name=…`), read in the browser, so the page is the same for
// every tuning (and one cached copy serves them all offline).
export const load: PageServerLoad = () => ({ settings: getTunerSettings(getLibrary()) });
