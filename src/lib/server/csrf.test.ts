import { describe, expect, it } from 'vitest';
import { isCrossSiteRequest } from './csrf';

const url = new URL('http://192.168.1.20:3000/api/tabs');

function request(method: string, headers: Record<string, string>): Request {
	return new Request(url, { method, headers });
}

describe('isCrossSiteRequest', () => {
	it('lets same-host submissions through over plain http', () => {
		const form = { 'content-type': 'multipart/form-data; boundary=x' };
		expect(
			isCrossSiteRequest(request('POST', { ...form, origin: 'http://192.168.1.20:3000' }), url)
		).toBe(false);
		expect(isCrossSiteRequest(request('DELETE', { origin: 'http://192.168.1.20:3000' }), url)).toBe(
			false
		);
	});

	it('refuses submissions from another host, a null origin or another port', () => {
		const form = { 'content-type': 'multipart/form-data; boundary=x' };
		for (const origin of ['https://evil.example', 'null', 'http://192.168.1.20:4000']) {
			expect(isCrossSiteRequest(request('POST', { ...form, origin }), url), origin).toBe(true);
		}
		expect(isCrossSiteRequest(request('DELETE', { origin: 'https://evil.example' }), url)).toBe(
			true
		);
	});

	it('ignores safe methods, preflighted types and requests without an origin', () => {
		const evil = { origin: 'https://evil.example' };
		expect(isCrossSiteRequest(request('GET', evil), url)).toBe(false);
		expect(
			isCrossSiteRequest(request('PATCH', { ...evil, 'content-type': 'application/json' }), url)
		).toBe(false);
		expect(
			isCrossSiteRequest(
				request('POST', { 'content-type': 'multipart/form-data; boundary=x' }),
				url
			)
		).toBe(false);
	});
});
