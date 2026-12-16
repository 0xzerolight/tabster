import { json } from '@sveltejs/kit';
import { folderImportStatus, startFolderImport } from '#lib/server/folder-import.js';
import { apiError } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import type { RequestHandler } from './$types';

/**
 * `{ folder, job }`: the import folder (null when TABSTER_IMPORT_DIR is not
 * set) and the current or last import, with its file lists once finished.
 */
export const GET: RequestHandler = () =>
	json({ folder: getLibrary().importDir, job: folderImportStatus() });

/**
 * Starts importing the folder: 202 with `{ folder, job }`. 409 when no folder
 * is set, it does not exist, or an import is already running.
 */
export const POST: RequestHandler = async () => {
	const library = getLibrary();
	const started = await startFolderImport(library);
	if ('error' in started) return apiError(409, started.error);
	return json({ folder: library.importDir, job: started.job }, { status: 202 });
};
