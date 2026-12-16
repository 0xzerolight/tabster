import { listArtists } from '#lib/server/artists.js';
import { getLibrary } from '#lib/server/library.js';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => ({ artists: listArtists(getLibrary()) });
