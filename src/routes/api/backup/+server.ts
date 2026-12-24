import { createBackup } from '#lib/server/backup.js';
import { contentDisposition } from '#lib/server/http.js';
import { getLibrary } from '#lib/server/library.js';
import type { RequestHandler } from './$types';

/** The whole library as one .tar file: the database and every stored file. */
export const GET: RequestHandler = () => {
	const { size, body } = createBackup(getLibrary());
	const day = new Date().toISOString().slice(0, 10);
	return new Response(body, {
		headers: {
			'content-type': 'application/x-tar',
			'content-length': String(size),
			'content-disposition': contentDisposition(`tabster-backup-${day}.tar`),
			'cache-control': 'no-store'
		}
	});
};
