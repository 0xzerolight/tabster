import { describe, expect, it } from 'vitest';
import { isAllowedHost, isCrossSiteRequest } from './csrf';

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

	it('lets a submission through whose origin is the Host header, whatever the URL says', () => {
		// adapter-node builds the URL from ORIGIN; the page was opened by the LAN address.
		const built = new URL('https://tabs.example.com/api/tabs');
		const headers = { host: '192.168.1.20:3000', origin: 'http://192.168.1.20:3000' };
		expect(isCrossSiteRequest(new Request(built, { method: 'DELETE', headers }), built)).toBe(
			false
		);
		const shouted = { host: 'Tabster.LAN:3000', origin: 'http://tabster.lan:3000' };
		expect(
			isCrossSiteRequest(new Request(built, { method: 'DELETE', headers: shouted }), built)
		).toBe(false);
		const evil = { host: '192.168.1.20:3000', origin: 'https://evil.example' };
		expect(isCrossSiteRequest(new Request(built, { method: 'DELETE', headers: evil }), built)).toBe(
			true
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

describe('isAllowedHost', () => {
	it('answers IP addresses, localhost and names public DNS cannot hand out', () => {
		for (const host of [
			'192.168.1.20:3000',
			'127.0.0.1',
			'[::1]:3000',
			'[fe80::1]',
			'localhost:5173',
			'LOCALHOST',
			'tabster.localhost:3000',
			'nas',
			'nas:3000',
			'tabster.local',
			'tabster.lan:3000',
			'tabster.home.arpa',
			'tabster.internal',
			'tabster.test:4173',
			'tabster.local.'
		]) {
			expect(isAllowedHost(host, undefined), host).toBe(true);
		}
	});

	it('refuses public names a rebinding page could own, and missing or odd headers', () => {
		for (const host of [
			'attacker.example:4391',
			'attacker.example',
			'localhost.attacker.example',
			'tabster.local.attacker.example',
			'1.2.3.4.nip.io',
			'evil.example@127.0.0.1',
			'127.0.0.1/x',
			'',
			null
		]) {
			expect(isAllowedHost(host, undefined), String(host)).toBe(false);
		}
	});

	it("answers ORIGIN's host name, whatever the port, and only that public name", () => {
		const origin = 'https://Tabs.Example.com';
		expect(isAllowedHost('tabs.example.com', origin)).toBe(true);
		expect(isAllowedHost('tabs.example.com:8443', origin)).toBe(true);
		expect(isAllowedHost('192.168.1.20:3000', origin)).toBe(true);
		expect(isAllowedHost('attacker.example', origin)).toBe(false);
		expect(isAllowedHost('example.com', origin)).toBe(false);
	});
});
