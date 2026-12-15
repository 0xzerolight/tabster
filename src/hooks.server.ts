import type { ServerInit } from '@sveltejs/kit/hooks';
import { TABSTER_DATA_DIR } from '$app/env/private';
import { initLibrary } from '#lib/server/library.js';

// Opens the database (migrating it) and the blob directory before the first request.
export const init: ServerInit = () => {
	initLibrary(TABSTER_DATA_DIR);
};
