import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import {
	createServer,
	request as httpRequest,
	type IncomingMessage,
	type ServerResponse
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { CLICKS, PACKS, SOUNDFONT } from '../src/lib/player/sound-set.ts';

// Offline use against the production build, with the service worker the
// other browser tests block. A tab opened once opens and plays without a
// network; a server that answers is never shown stale; changes made offline
// are not saved, and saving works again once the network is back.

test.use({ serviceWorkers: 'allow' });

const fixture = (name: string) =>
	readFileSync(new URL(`./fixtures/${name}.alphatex`, import.meta.url), 'utf8');

let counter = 0;
const unique = () => `o2e${Date.now().toString(36)}${(counter++).toString(36)}`;

async function upload(
	request: APIRequestContext,
	name = 'ode-to-joy'
): Promise<{ id: number; title: string }> {
	const text = fixture(name).replace(/\\title "([^"]*)"/, `\\title "$1 ${unique()}"`);
	const response = await request.post('/api/tabs', {
		multipart: {
			file: { name: `${name}.alphatex`, mimeType: 'text/plain', buffer: Buffer.from(text) }
		}
	});
	expect(response.status()).toBe(201);
	return (await response.json()) as { id: number; title: string };
}

/** A mono 16-bit WAV of a quiet tone, for an attached audio file. */
function wav(seconds: number, sampleRate = 8000): Buffer {
	const samples = Math.round(seconds * sampleRate);
	const buffer = Buffer.alloc(44 + samples * 2);
	buffer.write('RIFF', 0);
	buffer.writeUInt32LE(36 + samples * 2, 4);
	buffer.write('WAVEfmt ', 8);
	buffer.writeUInt32LE(16, 16);
	buffer.writeUInt16LE(1, 20);
	buffer.writeUInt16LE(1, 22);
	buffer.writeUInt32LE(sampleRate, 24);
	buffer.writeUInt32LE(sampleRate * 2, 28);
	buffer.writeUInt16LE(2, 32);
	buffer.writeUInt16LE(16, 34);
	buffer.write('data', 36);
	buffer.writeUInt32LE(samples * 2, 40);
	for (let index = 0; index < samples; index++) {
		const value = 0.1 * Math.sin((2 * Math.PI * 220 * index) / sampleRate);
		buffer.writeInt16LE(Math.round(value * 32767), 44 + index * 2);
	}
	return buffer;
}

const player = (page: Page) => page.locator('.player');
const number = async (page: Page, name: string) =>
	Number((await player(page).getAttribute(`data-${name}`)) ?? '');
const offlineNotice = (page: Page) => page.getByRole('status').filter({ hasText: 'Offline.' });

/** Waits until the player has drawn the tab and what plays is ready. */
async function ready(page: Page) {
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(player(page)).toHaveAttribute('data-audio', 'ready', { timeout: 15_000 });
}

/** Whether the service worker controls the page and has stored every one of `urls`. */
async function stored(page: Page, urls: string[]): Promise<boolean> {
	return page.evaluate(async (paths) => {
		if (!navigator.serviceWorker.controller) return false;
		// The worker writes a query one way (`+` for a space), as SvelteKit does.
		const key = (path: string) => {
			const url = new URL(path, location.href);
			url.search = new URLSearchParams(url.search).toString();
			return url.href;
		};
		const found = await Promise.all(paths.map((path) => caches.match(key(path))));
		return found.every(Boolean);
	}, urls);
}

/** The stored file whose path starts with `prefix`, in any cache. */
async function storedLike(page: Page, prefix: string): Promise<boolean> {
	return page.evaluate(async (start) => {
		for (const name of await caches.keys()) {
			const keys = await (await caches.open(name)).keys();
			if (keys.some((request) => new URL(request.url).pathname.startsWith(start))) return true;
		}
		return false;
	}, prefix);
}

/**
 * A reverse proxy before the server: it answers 502 itself while `down`,
 * passes the service worker off as the one of the app's version `release`, and
 * holds requests for the path `slow` back until `answer()`.
 */
async function startProxy(target: string) {
	const { hostname, port } = new URL(target);
	const held: (() => void)[] = [];
	const proxy = {
		origin: '',
		down: false,
		release: '',
		slow: '',
		answer: () => {
			proxy.slow = '';
			for (const pass of held.splice(0)) pass();
		}
	};
	const server = createServer((incoming, outgoing) => {
		if (proxy.slow && proxy.slow === incoming.url?.split('?')[0]) {
			held.push(() => handle(incoming, outgoing));
			return;
		}
		handle(incoming, outgoing);
	});
	const handle = (incoming: IncomingMessage, outgoing: ServerResponse) => {
		if (proxy.down) {
			outgoing.writeHead(502, { 'content-type': 'text/html' }).end('<h1>Bad Gateway</h1>');
			return;
		}
		const { method, url: path, headers } = incoming;
		if (proxy.release && path === '/service-worker.js') {
			void (async () => {
				const { version } = (await (await fetch(`${target}/_app/version.json`)).json()) as {
					version: string;
				};
				const script = await (await fetch(`${target}${path}`)).text();
				outgoing
					.writeHead(200, { 'content-type': 'text/javascript' })
					.end(script.replaceAll(version, proxy.release));
			})();
			return;
		}
		const onward = httpRequest({ hostname, port, method, path, headers }, (answer) => {
			outgoing.writeHead(answer.statusCode!, answer.headers);
			answer.pipe(outgoing);
		});
		onward.on('error', () => outgoing.destroy());
		incoming.pipe(onward);
	};
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	proxy.origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return Object.assign(proxy, {
		[Symbol.asyncDispose]: () =>
			new Promise<void>((done) => {
				server.close(() => done());
				server.closeAllConnections();
			})
	});
}

test('a tab opened once opens and plays offline, and saving waits for the network', async ({
	page,
	context,
	request
}) => {
	const tab = await upload(request);
	await page.goto(`/tab/${tab.id}`);
	await ready(page);
	await expect(page.getByRole('heading', { name: tab.title })).toBeVisible();

	// The worker takes over the page and stores it, the tab's file and what
	// alphaTab and the MP3 encoder load.
	await expect
		.poll(
			() =>
				stored(page, [
					`/tab/${tab.id}`,
					`/api/tabs/${tab.id}/file`,
					'/font/Bravura.woff2',
					CLICKS,
					SOUNDFONT
				]),
			{ timeout: 20_000 }
		)
		.toBe(true);
	expect(await storedLike(page, '/_app/immutable/workers/mp3.worker-')).toBe(true);

	// The server's copy changes; offline, the page shows the copy it stored.
	const renamed = `${tab.title} renamed`;
	expect((await request.patch(`/api/tabs/${tab.id}`, { data: { title: renamed } })).status()).toBe(
		200
	);
	await context.setOffline(true);
	await page.reload();
	await ready(page);
	await expect(page.getByRole('heading', { name: tab.title, exact: true })).toBeVisible();
	await expect(offlineNotice(page)).toContainText('changes cannot be saved');

	// The synth plays.
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(500);
	await page.getByRole('button', { name: 'Pause', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'paused');

	// The MP3 encoder's worker loads offline too.
	await page.getByRole('button', { name: 'More', exact: true }).click();
	await page
		.getByRole('dialog', { name: 'More' })
		.getByRole('button', { name: 'Download' })
		.click();
	const [file] = await Promise.all([
		page.waitForEvent('download'),
		page
			.getByRole('dialog', { name: 'Download' })
			.getByRole('button', { name: 'MP3 audio (.mp3)' })
			.click()
	]);
	const bytes = readFileSync(await file.path());
	expect(bytes.length).toBeGreaterThan(100_000);
	await page.keyboard.press('Escape');

	// A page never opened on this device says it needs the server.
	await page.goto('/tuner');
	await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
	await expect(page.getByText('/tuner has not been opened on this device before')).toBeVisible();
	await page.goto(`/tab/${tab.id}`);
	await ready(page);

	// A change made offline is not saved, and the player says so.
	const speed = async () =>
		((await (await request.get(`/api/tabs/${tab.id}/state`)).json()) as { speed: number }).speed;
	const unsaved = page.getByRole('alert').filter({ hasText: 'could not be saved' });
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '50%', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-save', 'error');
	await expect(unsaved).toBeVisible();
	await page.keyboard.press('Escape');
	expect(await speed()).toBe(100);

	// Online again, the change goes out by itself, and the page shows what the
	// server has by now, under the same player.
	await page.evaluate(() => (document.documentElement.dataset.first = 'yes'));
	// The browser brings the page back a moment before its service worker, so
	// both may fail at first; the change goes out again 3 s later, and the page
	// hears with it that the server is back.
	await context.setOffline(false);
	await expect(player(page)).toHaveAttribute('data-save', 'idle', { timeout: 20_000 });
	await expect(unsaved).toHaveCount(0);
	expect(await speed()).toBe(50);
	await expect(page.getByRole('heading', { name: renamed })).toBeVisible();
	await expect(page.locator('html[data-first]')).toHaveCount(1);
	await expect(player(page)).toHaveAttribute('data-speed', '50');

	// And the page is the server's copy again, where changes are saved.
	await page.reload();
	await ready(page);
	await expect(page.getByRole('heading', { name: renamed })).toBeVisible();
	await expect(offlineNotice(page)).toHaveCount(0);
	await page.getByRole('button', { name: 'Speed 50%' }).click();
	await page.getByRole('button', { name: '75%', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
	await expect.poll(speed).toBe(75);
});

test('going offline on an open page says so, and back online it goes', async ({
	page,
	context,
	request
}) => {
	const tab = await upload(request);
	await page.goto(`/tab/${tab.id}`);
	await ready(page);
	await expect(offlineNotice(page)).toHaveCount(0);
	await context.setOffline(true);
	await expect(offlineNotice(page)).toBeVisible();
	await context.setOffline(false);
	await expect(offlineNotice(page)).toHaveCount(0);
	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '125%', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-save', 'idle');
});

test('what was saved in the player and its editor is there offline', async ({
	page,
	context,
	request
}) => {
	const tab = await upload(request);
	const [path, file] = [`/tab/${tab.id}`, `/api/tabs/${tab.id}/file`];
	await page.goto(path);
	await ready(page);
	await expect
		.poll(() => stored(page, [path, file, CLICKS, SOUNDFONT]), { timeout: 20_000 })
		.toBe(true);
	/** The stored copy of the page, whose script holds its data. */
	const copy = () =>
		page.evaluate(async (url) => (await caches.match(url))!.text(), new URL(path, page.url()).href);

	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '50%', exact: true }).click();
	await page.keyboard.press('Escape');
	await expect.poll(copy).toContain('speed:50');
	const star = page.getByRole('button', { name: `Favourite ${tab.title}` });
	await star.click();
	await expect.poll(copy).toContain('favourite:true');

	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await page.keyboard.press('7');
	await expect(player(page)).toHaveAttribute('data-caret-fret', '7');
	await page.getByRole('button', { name: 'Save revision' }).click();
	await page.getByRole('button', { name: 'Save as revision 2' }).click();
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'off');
	const current = (await request.get(file)).headers().etag;
	const keptFile = () =>
		page.evaluate(async (url) => (await caches.match(url))!.headers.get('etag'), file);
	await expect.poll(keptFile).toBe(current);
	await expect.poll(copy).toContain('lastRevisionNumber:2');

	await context.setOffline(true);
	await page.reload();
	await ready(page);
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(player(page)).toHaveAttribute('data-speed', '50');
	await expect(star).toHaveAttribute('aria-pressed', 'true');
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await expect(player(page)).toHaveAttribute('data-caret-fret', '7');
	await context.setOffline(false);
});

test('a setting for every tab is in the stored copy of each, not only where it was changed', async ({
	page,
	context,
	request
}) => {
	const setMetronome = (metronome: boolean) =>
		request.patch('/api/preferences/player', { data: { metronome } });
	await setMetronome(false);
	const [first, second] = [await upload(request), await upload(request)];
	const open = async (tab: { id: number }) => {
		await page.goto(`/tab/${tab.id}`);
		await ready(page);
	};
	for (const tab of [first, second]) {
		await open(tab);
		await expect
			.poll(() => stored(page, [`/tab/${tab.id}`, CLICKS, SOUNDFONT]), { timeout: 20_000 })
			.toBe(true);
	}
	const metronome = page.getByRole('button', { name: 'Metronome', exact: true });
	await metronome.click();
	const copy = () =>
		page.evaluate(async (url) => (await caches.match(url))!.text(), `/tab/${first.id}`);
	await expect.poll(copy).toContain('metronome:true');

	await context.setOffline(true);
	await open(first);
	await expect(metronome).toHaveAttribute('aria-pressed', 'true');
	await context.setOffline(false);
	await setMetronome(false);
});

test('the theme, the highlight colour and the tuner’s settings are in the stored pages offline', async ({
	page,
	context,
	request
}) => {
	const reset = async () => {
		await request.patch('/api/preferences/appearance', {
			data: { theme: 'system', accent: 'blue' }
		});
		await request.patch('/api/preferences/tuner', { data: { reference: 440 } });
	};
	await reset();
	await page.goto('/my');
	await expect.poll(() => stored(page, ['/my']), { timeout: 20_000 }).toBe(true);
	await page.goto('/tuner');
	await expect.poll(() => stored(page, ['/tuner'])).toBe(true);
	const copy = (path: string) =>
		page.evaluate(async (url) => (await caches.match(url))!.text(), path);

	const pitch = page.getByLabel('Reference pitch (A4) in hertz');
	await pitch.fill('442');
	await pitch.press('Enter');
	await expect.poll(() => copy('/tuner')).toContain('reference:442');
	await page.getByRole('button', { name: 'Appearance', exact: true }).click();
	const menu = page.getByRole('dialog', { name: 'Appearance' });
	await menu.getByRole('button', { name: 'Dark', exact: true }).click();
	await menu.getByRole('button', { name: 'Rust', exact: true }).click();
	for (const path of ['/my', '/tuner']) {
		await expect.poll(() => copy(path)).toContain('data-theme="dark" data-accent="rust"');
	}

	await context.setOffline(true);
	const html = page.locator('html[data-theme="dark"][data-accent="rust"]');
	await page.goto('/my');
	await expect(page.getByRole('heading', { name: 'My tabs' })).toBeVisible();
	await expect(html).toHaveCount(1);
	await page.goto('/tuner');
	await expect(pitch).toHaveValue('442');
	await expect(html).toHaveCount(1);
	await context.setOffline(false);
	await reset();
});

test('a new title and a favourite mark are in the stored lists offline', async ({
	page,
	context,
	request
}) => {
	const tab = await upload(request);
	const playlist = (await (
		await request.post('/api/playlists', { data: { name: unique() } })
	).json()) as { id: number };
	await request.post(`/api/playlists/${playlist.id}/tabs`, { data: { tabId: tab.id } });
	const library = `/?q=${encodeURIComponent(tab.title)}`;
	const lists = [library, '/my', `/tab/${tab.id}/revisions`];
	for (const path of lists) {
		await page.goto(path);
		await expect.poll(() => stored(page, [path]), { timeout: 20_000 }).toBe(true);
	}
	await page.goto(`/tab/${tab.id}`);
	await ready(page);
	const star = page.getByRole('button', { name: `Favourite ${tab.title}` });
	await star.click();
	const renamed = `${tab.title} renamed`;
	await page.evaluate(
		([url, title]) =>
			fetch(url, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ title })
			}),
		[`/api/tabs/${tab.id}`, renamed]
	);
	for (const path of lists) {
		const copy = () =>
			page.evaluate(async (url) => {
				const key = new URL(url, location.href);
				key.search = new URLSearchParams(key.search).toString();
				return (await caches.match(key.href))!.text();
			}, path);
		await expect.poll(copy, path).toContain(renamed);
	}

	await context.setOffline(true);
	for (const path of lists.slice(0, 2)) {
		await page.goto(path);
		await expect(page.getByRole('link', { name: renamed }).first()).toBeVisible();
		await expect(star.first()).toHaveAttribute('aria-pressed', 'true');
	}
	await page.goto(lists[2]);
	await expect(page).toHaveTitle(`Revisions · ${renamed} · Tabster`);
	await context.setOffline(false);
});

test('a deleted tab, a new one, a new revision and changes of a playlist are in the stored lists offline', async ({
	page,
	context,
	request
}) => {
	const token = unique();
	const names = ['First', 'Second', 'Third'].map((name) => `${name} ${token}`);
	const text = (title: string) =>
		fixture('ode-to-joy').replace(/\\title "[^"]*"/, `\\title "${title}"`);
	const [first, second] = [await upload(request), await upload(request)];
	for (const [index, { id }] of [first, second].entries()) {
		await request.patch(`/api/tabs/${id}`, { data: { title: names[index] } });
	}
	const playlist = (await (
		await request.post('/api/playlists', { data: { name: `Old ${token}` } })
	).json()) as { id: number };
	for (const { id } of [first, second]) {
		await request.post(`/api/playlists/${playlist.id}/tabs`, { data: { tabId: id } });
	}
	const [library, my] = [`/?q=${token}`, '/my'];
	const [opened, revisions] = [
		`/tab/${first.id}?playlist=${playlist.id}`,
		`/tab/${first.id}/revisions`
	];
	const file = `/api/tabs/${first.id}/file`;
	for (const path of [library, my, revisions, opened]) {
		await page.goto(path);
		await expect.poll(() => stored(page, [path]), { timeout: 20_000 }).toBe(true);
	}
	await ready(page);
	await expect.poll(() => stored(page, [file])).toBe(true);
	const copy = (path: string) =>
		page.evaluate(async (url) => (await caches.match(url))!.text(), new URL(path, page.url()).href);
	/** Sends a change through the page, so through the worker; as JSON, or a tab file. */
	const change = async (method: string, url: string, body?: { json: object } | { file: string }) =>
		expect(
			await page.evaluate(
				async ([method, url, body]) => {
					const form = new FormData();
					if (body && 'file' in body) form.append('file', new File([body.file], 'tab.alphatex'));
					const sent =
						body && 'json' in body
							? {
									headers: { 'content-type': 'application/json' },
									body: JSON.stringify(body.json)
								}
							: { body: body && form };
					return (await fetch(url, { method, ...sent })).ok;
				},
				[method, url, body] as const
			)
		).toBe(true);

	await change('PATCH', `/api/playlists/${playlist.id}`, { json: { name: `New ${token}` } });
	for (const path of [my, opened]) {
		await expect.poll(() => copy(path), path).toContain(`New ${token}`);
	}
	// The next tab of the playlist is named on the page of the one before it.
	names[1] = `Renamed ${token}`;
	await change('PATCH', `/api/tabs/${second.id}`, { json: { title: names[1] } });
	await expect.poll(() => copy(opened)).toContain(names[1]);
	await change('POST', `/api/tabs/${first.id}/revisions`, { file: text(`Again ${token}`) });
	await expect.poll(() => copy(file)).toContain(`Again ${token}`);
	await expect.poll(() => copy(revisions)).toContain('lastRevisionNumber:2');
	await change('POST', '/api/tabs', { file: text(names[2]) });
	await expect.poll(() => copy(library)).toContain(names[2]);
	await change('DELETE', `/api/tabs/${second.id}`);
	for (const path of [library, my, opened]) {
		await expect.poll(() => copy(path), path).not.toContain(names[1]);
	}

	await context.setOffline(true);
	const link = (name: string) => page.getByRole('link', { name }).first();
	await page.goto(library);
	await expect(link(names[2])).toBeVisible();
	await expect(link(names[0])).toBeVisible();
	await expect(page.getByText(names[1])).toHaveCount(0);
	await page.goto(my);
	await page.getByRole('button', { name: `New ${token}` }).click();
	await expect(link(names[0])).toBeVisible();
	await page.goto(opened);
	await ready(page);
	await expect(player(page)).toHaveAttribute('data-revision', '2');
	await expect(page.getByText('1 of 1')).toBeVisible();
	await context.setOffline(false);
});

test('what is changed as the window closes is saved, and is there offline', async ({
	page,
	context,
	request
}) => {
	const tab = await upload(request);
	const path = `/tab/${tab.id}`;
	await page.goto(path);
	await ready(page);
	await expect.poll(() => stored(page, [path, CLICKS, SOUNDFONT]), { timeout: 20_000 }).toBe(true);
	const other = await context.newPage();
	await other.goto('/tuner');

	await page.getByRole('button', { name: 'Speed 100%' }).click();
	await page.getByRole('button', { name: '50%', exact: true }).click();
	await page.close({ runBeforeUnload: true });
	const saved = async () =>
		((await (await request.get(`/api/tabs/${tab.id}/state`)).json()) as { speed: number }).speed;
	await expect.poll(saved).toBe(50);
	const copy = () => other.evaluate(async (url) => (await caches.match(url))!.text(), path);
	await expect.poll(copy).toContain('speed:50');
});

test('two windows opened from their copies both show what is new once one hears the server', async ({
	page,
	context,
	request,
	baseURL
}) => {
	const tab = await upload(request);
	const path = `/tab/${tab.id}`;
	await using proxy = await startProxy(baseURL!);
	await page.goto(proxy.origin + path);
	await ready(page);
	await expect.poll(() => stored(page, [path]), { timeout: 20_000 }).toBe(true);
	proxy.down = true;
	const title = `${tab.title} renamed`;
	expect((await request.patch(`/api/tabs/${tab.id}`, { data: { title } })).status()).toBe(200);
	await page.goto(proxy.origin + path);
	await ready(page);
	await expect(offlineNotice(page)).toBeVisible();
	await expect(page.getByRole('heading', { name: tab.title, exact: true })).toBeVisible();

	proxy.down = false;
	const other = await context.newPage();
	await other.goto(proxy.origin);
	await expect(offlineNotice(page)).toHaveCount(0);
	await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
});

test('behind a proxy, a stopped server leaves the stored copy, not the proxy’s error', async ({
	page,
	request,
	baseURL
}) => {
	const tab = await upload(request);
	await using proxy = await startProxy(baseURL!);
	const address = `${proxy.origin}/tab/${tab.id}`;
	await page.goto(address);
	await ready(page);
	await expect
		.poll(() => stored(page, [`/tab/${tab.id}`, `/api/tabs/${tab.id}/file`, CLICKS, SOUNDFONT]), {
			timeout: 20_000
		})
		.toBe(true);

	proxy.down = true;
	const answer = await page.goto(address);
	expect(answer?.status()).toBe(200);
	await ready(page);
	await expect(page.getByRole('heading', { name: tab.title, exact: true })).toBeVisible();
	await expect(offlineNotice(page)).toContainText('changes cannot be saved');

	proxy.down = false;
	await page.goto(address);
	await ready(page);
	await expect(offlineNotice(page)).toHaveCount(0);
});

test('a page opened from its stored copy says so, though it asks for nothing after that', async ({
	page,
	baseURL
}) => {
	await using proxy = await startProxy(baseURL!);
	await page.goto(proxy.origin);
	await expect.poll(() => stored(page, ['/']), { timeout: 20_000 }).toBe(true);

	proxy.down = true;
	expect((await page.goto(proxy.origin))?.status()).toBe(200);
	await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
	await expect(offlineNotice(page)).toContainText('changes cannot be saved');

	proxy.down = false;
	await page.goto(proxy.origin);
	await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
	await expect(offlineNotice(page)).toHaveCount(0);
});

test('a page opened from its copy on a slow network loads itself again when the answer is another', async ({
	page,
	request,
	baseURL
}) => {
	// The network has its time (`PATIENCE`) three times over.
	test.setTimeout(60_000);
	const tab = await upload(request);
	const path = `/tab/${tab.id}`;
	await using proxy = await startProxy(baseURL!);
	await page.goto(proxy.origin + path);
	await ready(page);
	await expect.poll(() => stored(page, [path]), { timeout: 20_000 }).toBe(true);
	const heading = (title: string) => page.getByRole('heading', { name: title, exact: true });
	const rename = async (title: string) => {
		const response = await request.patch(`/api/tabs/${tab.id}`, { data: { title } });
		expect(response.status()).toBe(200);
		return title;
	};
	/** Opens the page while its answer is held back; marks the document that shows. */
	const openSlowly = async (shown: string) => {
		proxy.slow = path;
		await page.goto(proxy.origin + path);
		await ready(page);
		await expect(heading(shown)).toBeVisible();
		await page.evaluate(() => (document.documentElement.dataset.first = 'yes'));
	};
	const first = page.locator('html[data-first]');

	const second = await rename(`${tab.title} second`);
	await openSlowly(tab.title);
	proxy.answer();
	await expect(heading(second)).toBeVisible();
	await expect(first).toHaveCount(0);
	await ready(page);

	/** When the server sent the copy that is stored. */
	const sent = () =>
		page.evaluate(
			async (url) => (await caches.match(url))?.headers.get('date'),
			proxy.origin + path
		);
	/** Lets the answer come: it is stored, and the worker has told the page what there is to tell. */
	const answered = async () => {
		const before = await sent();
		proxy.answer();
		await expect.poll(sent).not.toBe(before);
		await page.evaluate(async () => {
			const { serviceWorker } = navigator;
			const told = new Promise((done) =>
				serviceWorker.addEventListener('message', done, { once: true })
			);
			serviceWorker.controller!.postMessage({ type: 'reachable' });
			await told;
		});
	};

	// The same page again: nothing happens.
	await openSlowly(second);
	await answered();
	await expect(first).toHaveCount(1);

	// With the editor open the page stays as it is.
	const third = await rename(`${tab.title} third`);
	await openSlowly(second);
	await page.keyboard.press('e');
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	await answered();
	await expect(first).toHaveCount(1);
	await expect(player(page)).toHaveAttribute('data-editor', 'on');
	// Closed, it gives way to the newer page.
	await page.keyboard.press('e');
	await expect(heading(third)).toBeVisible();
	await expect(first).toHaveCount(0);
});

test('a tab opened within the app from old data loads itself again, so its sync points are the newest', async ({
	page,
	request,
	baseURL
}) => {
	const tab = await upload(request);
	const attached = await request.post(`/api/tabs/${tab.id}/audio`, {
		multipart: { file: { name: 'take.wav', mimeType: 'audio/wav', buffer: wav(30) }, label: 'Take' }
	});
	const audio = `/api/tabs/${tab.id}/audio/${((await attached.json()) as { id: number }).id}`;
	/** Another device moves where bar 1 starts. */
	const sync = async (time: number) => {
		const data = { sync: [{ bar: 0, occurrence: 0, time }] };
		expect((await request.patch(audio, { data })).status()).toBe(200);
	};
	await sync(100);
	const source = audio.replace(/.*\//, 'audio:');
	await request.patch(`/api/tabs/${tab.id}/state`, { data: { source } });
	const [search, data] = [
		`/?q=${encodeURIComponent(tab.title)}`,
		`/tab/${tab.id}/__data.json`
	] as const;
	await using proxy = await startProxy(baseURL!);
	const link = page.getByRole('link', { name: tab.title });
	await page.goto(proxy.origin + search);
	await expect.poll(() => stored(page, [search]), { timeout: 20_000 }).toBe(true);
	await link.click();
	await ready(page);
	await expect.poll(() => stored(page, [data]), { timeout: 20_000 }).toBe(true);
	await page.goto(proxy.origin + search);

	await sync(5000);
	proxy.slow = data;
	await link.click();
	// The copy opens once the network has had its four seconds (`PATIENCE`).
	await expect(player(page)).toBeVisible({ timeout: 10_000 });
	await ready(page);
	await page.evaluate(() => (document.documentElement.dataset.first = 'yes'));
	proxy.answer();
	await expect(page.locator('html[data-first]')).toHaveCount(0);
	await ready(page);
	await page.getByRole('button', { name: 'Sync', exact: true }).click();
	const start = page.getByRole('spinbutton', { name: 'Bar 1 starts at (seconds)' });
	await expect(start).toHaveValue('5.000');
});

test('an update of the app keeps the tabs opened before it for offline use', async ({
	page,
	context,
	request,
	baseURL
}) => {
	const [first, second] = [await upload(request), await upload(request)];
	await using proxy = await startProxy(baseURL!);
	const at = (tab: { id: number }) => `${proxy.origin}/tab/${tab.id}`;
	for (const tab of [first, second]) {
		await page.goto(at(tab));
		await ready(page);
		await expect.poll(() => stored(page, [`/tab/${tab.id}`]), { timeout: 20_000 }).toBe(true);
	}
	const cacheNames = () => page.evaluate(() => caches.keys());
	const before = (await cacheNames()).filter((name) => /^(build|pages)-/.test(name));
	expect(before).toHaveLength(2);

	// The server is updated; the library is the one page opened before leaving home.
	proxy.release = 'the-next-one';
	await page.goto(proxy.origin);
	const waiting = () =>
		page.evaluate(
			async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state ?? null
		);
	await expect.poll(waiting, { timeout: 20_000 }).toBe('installed');
	// The new version takes over once the app is closed.
	await page.goto('about:blank');
	await context.setOffline(true);

	for (const tab of [first, second]) {
		await page.goto(at(tab));
		await ready(page);
		await expect(page.getByRole('heading', { name: tab.title, exact: true })).toBeVisible();
	}
	const after = await cacheNames();
	expect(after).toEqual(expect.arrayContaining(['build-the-next-one', 'pages-the-next-one']));
	expect(after.filter((name) => before.includes(name))).toEqual([]);
	await page.goto(proxy.origin);
	await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
});

test('offline, moving within the app opens what was opened before', async ({
	page,
	context,
	request
}) => {
	const tab = await upload(request);
	const search = `/?q=${encodeURIComponent(tab.title)}`;
	await page.goto(search);
	await expect.poll(() => stored(page, [search]), { timeout: 20_000 }).toBe(true);
	await page.getByRole('link', { name: tab.title }).click();
	await ready(page);
	await expect
		.poll(() => stored(page, [`/tab/${tab.id}`, `/tab/${tab.id}/__data.json`]), {
			timeout: 20_000
		})
		.toBe(true);

	await context.setOffline(true);
	// Back to the library within the app: its data comes from the worker.
	await page.goBack();
	await expect(page.getByRole('link', { name: tab.title })).toBeVisible();
	await expect(offlineNotice(page)).toBeVisible();
	// A link loads the whole stored page.
	await page.getByRole('link', { name: tab.title }).click();
	await ready(page);
	await expect(page.getByRole('heading', { name: tab.title, exact: true })).toBeVisible();
	// A page never opened on this device is not there (the player has no app header: from the library).
	await page.goBack();
	await page.getByRole('link', { name: 'Tuner' }).click();
	await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
	await context.setOffline(false);
});

test('the header shows what the offline copies take, and clears them', async ({
	page,
	context,
	request
}) => {
	const tab = await upload(request);
	const copies = [`/tab/${tab.id}`, `/api/tabs/${tab.id}/file`, '/'];
	await page.goto(`/tab/${tab.id}`);
	await ready(page);
	await expect
		.poll(() => stored(page, [...copies.slice(0, 2), CLICKS, SOUNDFONT]), { timeout: 20_000 })
		.toBe(true);
	await page.goto('/');
	await expect.poll(() => stored(page, copies)).toBe(true);

	const appearance = page.getByRole('button', { name: 'Appearance', exact: true });
	const row = page.getByRole('group', { name: 'Offline copies' });
	const megabytes = async () =>
		Number(/([\d.]+) MB/.exec((await row.getByRole('status').textContent()) ?? '')?.[1]);
	await appearance.click();
	// The SoundFont alone is about 37 MB.
	await expect.poll(megabytes).toBeGreaterThan(25);

	// In a window a little too low for it the menu ends inside, though the row's
	// text comes after the menu has opened.
	const bottom = async () => {
		const box = (await page.getByRole('dialog', { name: 'Appearance' }).boundingBox())!;
		return box.y + box.height;
	};
	const low = Math.floor(await bottom());
	await appearance.click();
	await page.setViewportSize({ width: 1280, height: low });
	await appearance.click();
	await expect.poll(megabytes).toBeGreaterThan(25);
	expect(await bottom()).toBeLessThanOrEqual(low - 8);
	await page.setViewportSize({ width: 1280, height: 720 });

	// Away from the server they are all there is: nothing would bring them back.
	const clear = row.getByRole('button', { name: 'Clear' });
	const hint = row.getByText('Can be cleared once Tabster can be reached again');
	await context.setOffline(true);
	await expect(hint).toBeVisible();
	await expect(clear).toBeDisabled();
	await context.setOffline(false);
	await expect(hint).toHaveCount(0);
	await clear.click();
	await expect(row.getByRole('status')).toContainText('Cleared');

	// The app and its sounds stay, and what is opened from now on is kept.
	for (const copy of copies) expect(await stored(page, [copy]), copy).toBe(false);
	expect(await stored(page, [CLICKS, SOUNDFONT, '/font/Bravura.woff2'])).toBe(true);
	await page.goto(`/tab/${tab.id}`);
	await ready(page);
	await context.setOffline(true);
	await page.reload();
	await ready(page);
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
	await context.setOffline(false);
});

test('installing the app asks the browser to keep its offline copies', async ({ page }) => {
	await page.addInitScript(() => {
		navigator.storage.persist = () => {
			document.documentElement.dataset.persist = 'asked';
			return Promise.resolve(true);
		};
	});
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
	// Not asked for a page in a browser tab; the page may still be starting to listen.
	await expect(page.locator('html')).not.toHaveAttribute('data-persist');
	await expect(async () => {
		await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
		await expect(page.locator('html')).toHaveAttribute('data-persist', 'asked', { timeout: 500 });
	}).toPass();
});

test('an attached audio file that played once plays offline, answered by ranges', async ({
	page,
	context,
	request
}) => {
	const tab = await upload(request);
	const response = await request.post(`/api/tabs/${tab.id}/audio`, {
		multipart: { file: { name: 'take.wav', mimeType: 'audio/wav', buffer: wav(30) }, label: 'Take' }
	});
	expect(response.status()).toBe(201);
	const audio = (await response.json()) as { id: number };
	expect(
		(
			await request.patch(`/api/tabs/${tab.id}/state`, { data: { source: `audio:${audio.id}` } })
		).status()
	).toBe(200);
	const href = `/api/tabs/${tab.id}/audio/${audio.id}/file`;

	// The first visit happens before the worker controls the page; the second
	// plays the file through it, which stores a full copy.
	await page.goto(`/tab/${tab.id}`);
	await ready(page);
	await expect.poll(() => stored(page, [`/tab/${tab.id}`]), { timeout: 20_000 }).toBe(true);
	await page.reload();
	await ready(page);
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	await expect.poll(() => stored(page, [href]), { timeout: 20_000 }).toBe(true);

	await context.setOffline(true);
	await page.reload();
	await ready(page);
	await expect(player(page)).toHaveAttribute('data-audio-source', `audio:${audio.id}`);
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'media-time')).toBeGreaterThan(1000);
	// Seeking far into the file asks for a range from the stored copy.
	const seeked = await page.evaluate(async (url) => {
		const answer = await fetch(url, { headers: { range: 'bytes=1000-1999' } });
		return { status: answer.status, length: (await answer.arrayBuffer()).byteLength };
	}, href);
	expect(seeked).toEqual({ status: 206, length: 1000 });
});

test('a pack of sounds a tab needed is kept, and the tab plays offline', async ({
	page,
	context,
	request
}) => {
	// Frère Jacques has a piano, whose sounds are a pack beside the SoundFont.
	const tab = await upload(request, 'frere-jacques');
	const pack = PACKS.find((each) => each.programs.includes(0))!.file;
	await page.goto(`/tab/${tab.id}`);
	await ready(page);
	// Fetched before the worker took the page over, and handed to it.
	await expect
		.poll(() => stored(page, [`/tab/${tab.id}`, CLICKS, SOUNDFONT, pack]), { timeout: 20_000 })
		.toBe(true);

	await context.setOffline(true);
	await page.reload();
	await ready(page);
	await page.getByRole('button', { name: 'Play', exact: true }).click();
	await expect(player(page)).toHaveAttribute('data-playback', 'playing');
	await expect.poll(() => number(page, 'time')).toBeGreaterThan(500);
});

test('over plain http at another address there is no offline use and no install, and a note says so', async ({
	page,
	request,
	baseURL
}) => {
	const note = page.getByText('Offline use and installing need HTTPS or localhost.');
	const tab = await upload(request);
	// tabster.test is mapped to this server (playwright.config.ts): not a secure context.
	const insecure = `http://tabster.test:${new URL(baseURL!).port}`;
	await page.goto(`${insecure}/`);
	await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
	expect(
		await page.evaluate(() => ({ secure: isSecureContext, worker: 'serviceWorker' in navigator }))
	).toEqual({ secure: false, worker: false });
	await expect(page.getByRole('button', { name: 'Install app' })).toHaveCount(0);
	await page.getByRole('button', { name: 'Appearance', exact: true }).click();
	await expect(page.getByRole('dialog', { name: 'Appearance' })).toBeVisible();
	await expect(page.getByText('Offline copies')).toHaveCount(0);
	await page.keyboard.press('Escape');
	await expect(note).toBeVisible();

	// On a phone the note has a line of its own: the theme button stays at the top right.
	await page.setViewportSize({ width: 390, height: 844 });
	const themeButton = (await page
		.getByRole('button', { name: 'Appearance', exact: true })
		.boundingBox())!;
	const tuner = (await page.getByRole('link', { name: 'Tuner' }).boundingBox())!;
	expect(themeButton.x + themeButton.width).toBeGreaterThan(370);
	expect(themeButton.y).toBeLessThan(tuner.y + tuner.height);
	expect((await note.boundingBox())!.y).toBeGreaterThanOrEqual(themeButton.y + themeButton.height);

	// There the player has the whole screen: the note stays out of its way.
	await page.goto(`${insecure}/tab/${tab.id}`);
	await expect(player(page)).toHaveAttribute('data-status', 'ready');
	await expect(note).toBeHidden();
	await page.setViewportSize({ width: 1280, height: 720 });

	// Dismissed, it stays away.
	await page.goto(`${insecure}/`);
	await page.getByRole('button', { name: 'Dismiss the note on offline use' }).click();
	await expect(note).toHaveCount(0);
	await page.reload();
	await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
	await expect(note).toHaveCount(0);

	// A secure context (an IP address of this machine) never shows it.
	await page.goto('/');
	await expect(page.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
	await expect(note).toHaveCount(0);
});

test('a deleted tab, audio or share leaves no stored copy to open offline', async ({
	page,
	context,
	request
}) => {
	const tab = await upload(request);
	const attached = await request.post(`/api/tabs/${tab.id}/audio`, {
		multipart: { file: { name: 'take.wav', mimeType: 'audio/wav', buffer: wav(5) }, label: 'Take' }
	});
	expect(attached.status()).toBe(201);
	const audio = (await attached.json()) as { id: number };
	await request.patch(`/api/tabs/${tab.id}/state`, { data: { source: `audio:${audio.id}` } });
	const shared = await request.post(`/api/tabs/${tab.id}/share`);
	const { token } = (await shared.json()) as { token: string };
	const audioFile = `/api/tabs/${tab.id}/audio/${audio.id}/file`;

	// Through the worker: the tab, its audio file, its share link and the shared page.
	await page.goto(`/tab/${tab.id}`);
	await ready(page);
	await expect.poll(() => stored(page, [`/tab/${tab.id}`]), { timeout: 20_000 }).toBe(true);
	await page.reload();
	await ready(page);
	await page.evaluate((url) => fetch(url), `/api/tabs/${tab.id}/share`);
	await page.goto(`/s/${token}`);
	await ready(page);
	await expect
		.poll(
			() =>
				stored(page, [
					`/tab/${tab.id}`,
					`/api/tabs/${tab.id}/file`,
					audioFile,
					`/api/tabs/${tab.id}/share`,
					`/s/${token}`,
					`/s/${token}/file`
				]),
			{ timeout: 20_000 }
		)
		.toBe(true);

	/** Deletes through the page, so through the worker. */
	const remove = (url: string) =>
		page.evaluate(async (path) => (await fetch(path, { method: 'DELETE' })).status, url);
	const kept = (paths: string[]) =>
		page.evaluate(async (list) => {
			const found = await Promise.all(
				list.map((path) => caches.match(new URL(path, location.href).href))
			);
			return list.filter((_, index) => found[index]);
		}, paths);

	expect(await remove(`/api/tabs/${tab.id}/audio/${audio.id}`)).toBe(204);
	expect(await kept([audioFile])).toEqual([]);
	expect(await remove(`/api/tabs/${tab.id}/share`)).toBe(204);
	expect(await kept([`/api/tabs/${tab.id}/share`, `/s/${token}`, `/s/${token}/file`])).toEqual([]);
	expect(await remove(`/api/tabs/${tab.id}`)).toBe(204);
	expect(
		await kept([`/tab/${tab.id}`, `/tab/${tab.id}/__data.json`, `/api/tabs/${tab.id}/file`])
	).toEqual([]);

	// Offline, the deleted tab does not open.
	await context.setOffline(true);
	await page.goto(`/tab/${tab.id}`);
	await expect(page.getByRole('heading', { name: 'You are offline' })).toBeVisible();
	await context.setOffline(false);
});
