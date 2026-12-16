import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { contentDisposition, etagMatches, mediaResponse, parseId, parseRange } from './http';

describe('http helpers', () => {
	it('accepts only positive whole-number ids', () => {
		expect(parseId('1')).toBe(1);
		expect(parseId('9007199254740991')).toBe(9007199254740991);
		for (const id of [undefined, '', '0', '01', '-1', '1.0', '1e3', 'x', '9007199254740993']) {
			expect(parseId(id), String(id)).toBeNull();
		}
	});

	it('matches entity tags, weak and listed ones included', () => {
		expect(etagMatches('"a"', '"a"')).toBe(true);
		expect(etagMatches('W/"a"', '"a"')).toBe(true);
		expect(etagMatches('"b", "a"', '"a"')).toBe(true);
		expect(etagMatches('*', '"a"')).toBe(true);
		expect(etagMatches('"b"', '"a"')).toBe(false);
		expect(etagMatches(null, '"a"')).toBe(false);
	});

	it('gives non-ASCII filenames an ASCII fallback', () => {
		expect(contentDisposition('Für "Elise".gp')).toBe(
			`attachment; filename="F_r _Elise_.gp"; filename*=UTF-8''F%C3%BCr%20%22Elise%22.gp`
		);
	});
});

describe('parseRange', () => {
	it('reads one byte range of a file', () => {
		expect(parseRange('bytes=0-99', 1000)).toEqual({ start: 0, end: 99 });
		expect(parseRange('bytes=100-', 1000)).toEqual({ start: 100, end: 999 });
		expect(parseRange('bytes=-100', 1000)).toEqual({ start: 900, end: 999 });
		expect(parseRange('bytes=-5000', 1000)).toEqual({ start: 0, end: 999 });
		expect(parseRange('bytes=990-5000', 1000)).toEqual({ start: 990, end: 999 });
		expect(parseRange(' bytes=5-5 ', 1000)).toEqual({ start: 5, end: 5 });
	});

	it('ignores what it does not serve: no header, other units, several or malformed ranges', () => {
		for (const header of [
			null,
			'',
			'items=0-5',
			'bytes=0-5,10-20',
			'bytes=-',
			'bytes=9-3',
			'bytes=a-b'
		]) {
			expect(parseRange(header, 1000), String(header)).toBeNull();
		}
	});

	it('calls a range past the end unsatisfiable', () => {
		expect(parseRange('bytes=1000-', 1000)).toBe('unsatisfiable');
		expect(parseRange('bytes=2000-3000', 1000)).toBe('unsatisfiable');
		expect(parseRange('bytes=-0', 1000)).toBe('unsatisfiable');
		expect(parseRange('bytes=0-', 0)).toBe('unsatisfiable');
	});
});

describe('mediaResponse', () => {
	const dir = mkdtempSync(path.join(tmpdir(), 'tabster-media-'));
	afterAll(() => rmSync(dir, { recursive: true, force: true }));
	const bytes = new Uint8Array(1000).map((_, index) => index % 251);
	const file = path.join(dir, 'audio');
	writeFileSync(file, bytes);
	const media = { hash: 'a'.repeat(64), path: file, size: bytes.length, contentType: 'audio/wav' };
	const send = (headers: Record<string, string> = {}) =>
		mediaResponse(media, new Request('http://localhost/audio', { headers }));

	it('sends the whole file with its type, length and entity tag', async () => {
		const response = send();
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('audio/wav');
		expect(response.headers.get('content-length')).toBe('1000');
		expect(response.headers.get('accept-ranges')).toBe('bytes');
		expect(response.headers.get('etag')).toBe(`"${media.hash}"`);
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
	});

	it('sends a range as 206 with Content-Range', async () => {
		const response = send({ range: 'bytes=100-199' });
		expect(response.status).toBe(206);
		expect(response.headers.get('content-range')).toBe('bytes 100-199/1000');
		expect(response.headers.get('content-length')).toBe('100');
		expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes.subarray(100, 200));
		const tail = send({ range: 'bytes=-10' });
		expect(tail.headers.get('content-range')).toBe('bytes 990-999/1000');
		expect(new Uint8Array(await tail.arrayBuffer())).toEqual(bytes.subarray(990));
	});

	it('answers 416 past the end, 304 for a current copy, the whole file for a stale If-Range', async () => {
		const past = send({ range: 'bytes=1000-' });
		expect(past.status).toBe(416);
		expect(past.headers.get('content-range')).toBe('bytes */1000');
		expect(send({ 'if-none-match': `"${media.hash}"` }).status).toBe(304);
		const stale = send({ range: 'bytes=0-9', 'if-range': '"other"' });
		expect(stale.status).toBe(200);
		expect((await stale.arrayBuffer()).byteLength).toBe(1000);
		expect(send({ range: 'bytes=0-9', 'if-range': `"${media.hash}"` }).status).toBe(206);
	});
});
