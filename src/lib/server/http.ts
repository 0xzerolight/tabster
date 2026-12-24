// Small helpers shared by the JSON endpoints.

import { json } from '@sveltejs/kit';
import { createReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import { ArchiveError } from './archive';

/** A route's `[id]` as a tab or revision id; null unless it is a positive integer. */
export function parseId(value: string | undefined): number | null {
	if (!value || !/^[1-9]\d{0,15}$/.test(value)) return null;
	const id = Number(value);
	return Number.isSafeInteger(id) ? id : null;
}

/** An error answer: `{ message }` with the status. */
export function apiError(status: number, message: string): Response {
	return json({ message }, { status });
}

/** Whether the request's Content-Type is the given media type, ignoring parameters. */
export function hasContentType(request: Request, type: string): boolean {
	const header = request.headers.get('content-type') ?? '';
	return header.split(';')[0].trim().toLowerCase() === type;
}

/** Whether an If-None-Match header names this entity tag (or is `*`). */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
	if (!ifNoneMatch) return false;
	return ifNoneMatch
		.split(',')
		.map((tag) => tag.trim().replace(/^W\//, ''))
		.some((tag) => tag === '*' || tag === etag);
}

/** `attachment` with an ASCII fallback name and the UTF-8 name (RFC 6266). */
export function contentDisposition(filename: string): string {
	const fallback = filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
	const encoded = encodeURIComponent(filename).replace(
		/['()*]/g,
		(char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
	);
	return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * The request's JSON body, or the error answer to send: 415 when it is not
 * application/json, 400 when it does not parse.
 */
export async function readJson(request: Request): Promise<{ body: unknown } | Response> {
	if (!hasContentType(request, 'application/json')) {
		return apiError(415, 'Send the body as application/json.');
	}
	try {
		return { body: await request.json() };
	} catch {
		return apiError(400, 'The body is not valid JSON.');
	}
}

/**
 * Runs a removal that archives its files: its result, or a 500 answer with
 * the reason when a file could not be archived (and nothing was removed).
 */
export async function archiving<T>(remove: () => T | Promise<T>): Promise<T | Response> {
	try {
		return await remove();
	} catch (error) {
		if (error instanceof ArchiveError) return apiError(500, error.message);
		throw error;
	}
}

/** A JSON object's field that must be a positive whole number (an id); null otherwise. */
export function idField(body: unknown, field: string): number | null {
	if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
	const value = (body as Record<string, unknown>)[field];
	return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** A stored tab file as the file endpoints send it. */
export interface FileToSend {
	/** Its content hash, the entity tag. */
	hash: string;
	bytes: NonSharedBuffer;
	filename: string;
	contentType: string;
}

/**
 * A tab file as an attachment. The content hash is the ETag, so a browser
 * revalidates cheaply (304) and picks up a new revision at once.
 */
export function fileResponse(file: FileToSend, request: Request): Response {
	const etag = `"${file.hash}"`;
	const headers = { etag, 'cache-control': 'no-cache' };
	if (etagMatches(request.headers.get('if-none-match'), etag)) {
		return new Response(null, { status: 304, headers });
	}
	return new Response(file.bytes, {
		headers: {
			...headers,
			'content-type': file.contentType,
			'content-length': String(file.bytes.length),
			'content-disposition': contentDisposition(file.filename),
			'x-content-type-options': 'nosniff'
		}
	});
}

/** A byte range of a file, both ends included. */
export interface ByteRange {
	start: number;
	end: number;
}

/**
 * Reads a Range header for a file of `size` bytes: one range of the `bytes`
 * unit ("bytes=0-99", "bytes=100-", "bytes=-100"). Null means send the whole
 * file: no header, another unit, several ranges or a malformed one (RFC 9110
 * lets a server ignore those). "unsatisfiable" when the range lies past the
 * end of the file.
 */
export function parseRange(
	header: string | null,
	size: number
): ByteRange | 'unsatisfiable' | null {
	if (!header) return null;
	const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
	if (!match) return null;
	const [, first, last] = match;
	if (first === '' && last === '') return null;
	if (first === '') {
		const suffix = Number(last);
		if (suffix === 0 || size === 0) return 'unsatisfiable';
		return { start: Math.max(0, size - suffix), end: size - 1 };
	}
	const start = Number(first);
	if (last !== '' && Number(last) < start) return null;
	if (start >= size) return 'unsatisfiable';
	return { start, end: last === '' ? size - 1 : Math.min(Number(last), size - 1) };
}

/** A stored media file as the streaming endpoints send it. */
export interface MediaToSend {
	/** Its content hash, the entity tag. */
	hash: string;
	path: string;
	size: number;
	contentType: string;
}

/**
 * A media file, in whole or (for a Range request) in part, so the browser
 * can seek in audio without fetching all of it: 200, 206 with Content-Range,
 * 416 for a range past the end, 304 when the browser's copy is current. An
 * If-Range that names another entity tag gets the whole file.
 */
export function mediaResponse(file: MediaToSend, request: Request): Response {
	const etag = `"${file.hash}"`;
	const headers: Record<string, string> = {
		etag,
		'cache-control': 'no-cache',
		'accept-ranges': 'bytes'
	};
	if (etagMatches(request.headers.get('if-none-match'), etag)) {
		return new Response(null, { status: 304, headers });
	}
	const ifRange = request.headers.get('if-range');
	const range =
		ifRange && ifRange.trim() !== etag ? null : parseRange(request.headers.get('range'), file.size);
	if (range === 'unsatisfiable') {
		return new Response(null, {
			status: 416,
			headers: { ...headers, 'content-range': `bytes */${file.size}` }
		});
	}
	const { start, end } = range ?? { start: 0, end: file.size - 1 };
	const length = end - start + 1;
	const body =
		length > 0
			? (Readable.toWeb(createReadStream(file.path, { start, end })) as ReadableStream<Uint8Array>)
			: null;
	return new Response(body, {
		status: range ? 206 : 200,
		headers: {
			...headers,
			'content-type': file.contentType,
			'content-length': String(length),
			...(range ? { 'content-range': `bytes ${start}-${end}/${file.size}` } : {}),
			'x-content-type-options': 'nosniff'
		}
	});
}
