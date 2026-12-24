import { describe, expect, it } from 'vitest';
import { SoundLoader } from './sound-loader';

/** A loader whose fetches the test answers by hand, with what it handed the synthesizer. */
function harness() {
	/** The fetches not yet answered, oldest first. */
	const pending: {
		url: string;
		resolve: (bytes: Uint8Array) => void;
		reject: (error: Error) => void;
	}[] = [];
	const handed: [string, boolean][] = [];
	const failures: string[] = [];
	const progress: number[] = [];
	const fetched: string[] = [];
	const loader = new SoundLoader({
		fetch: (url, report) => {
			fetched.push(url);
			report(0.5);
			return new Promise((resolve, reject) => pending.push({ url, resolve, reject }));
		},
		load: (bytes, append) => handed.push([new TextDecoder().decode(bytes), append]),
		progress: (fraction) => progress.push(fraction),
		failed: (error) => failures.push(error.message)
	});
	/** The oldest unanswered fetch of a file. */
	const take = (url: string) =>
		pending.splice(
			pending.findIndex((fetch) => fetch.url === url),
			1
		)[0];
	const arrive = async (url: string) => {
		take(url).resolve(new TextEncoder().encode(url));
		await settle();
	};
	const fail = async (url: string) => {
		take(url).reject(new Error(`no ${url}`));
		await settle();
	};
	return { loader, handed, failures, progress, fetched, arrive, fail };
}

/** Lets the loader's hand-overs run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('SoundLoader', () => {
	it('hands the first file over as a replacement and the packs as additions, whichever arrives first', async () => {
		const { loader, handed, arrive } = harness();
		loader.need(['core', 'keys', 'strings']);
		await arrive('strings');
		await arrive('keys');
		expect(handed).toEqual([]);
		await arrive('core');
		expect(handed).toEqual([
			['core', false],
			['keys', true],
			['strings', true]
		]);
	});

	it('is complete once the synthesizer has loaded every file the song needs', async () => {
		const { loader, arrive } = harness();
		expect(loader.complete).toBe(false);
		loader.need(['core', 'keys']);
		await arrive('core');
		await arrive('keys');
		loader.loaded();
		// The synthesizer says "ready" after each file: not yet.
		expect(loader.complete).toBe(false);
		loader.loaded();
		expect(loader.complete).toBe(true);
	});

	it('fetches only what the synthesizer lacks when the song changes, and waits for it', async () => {
		const { loader, handed, fetched, arrive } = harness();
		loader.need(['core']);
		await arrive('core');
		loader.loaded();
		expect(loader.complete).toBe(true);

		loader.need(['core', 'keys']);
		expect(loader.complete).toBe(false);
		expect(fetched).toEqual(['core', 'keys']);
		await arrive('keys');
		loader.loaded();
		expect(handed).toEqual([
			['core', false],
			['keys', true]
		]);
		expect(loader.complete).toBe(true);

		// A song without the pack plays with what is loaded.
		loader.need(['core']);
		expect(loader.complete).toBe(true);
		expect(fetched).toEqual(['core', 'keys']);
	});

	it('keeps the order when a pack is asked for while the first file is still on its way', async () => {
		const { loader, handed, arrive } = harness();
		loader.need(['core']);
		loader.need(['core', 'keys']);
		await arrive('keys');
		expect(handed).toEqual([]);
		await arrive('core');
		expect(handed).toEqual([
			['core', false],
			['keys', true]
		]);
	});

	it('starts over for a new synthesizer, and drops what was fetched for the old one', async () => {
		const { loader, handed, fetched, arrive } = harness();
		loader.need(['core', 'keys']);
		await arrive('core');
		loader.reset();
		loader.need(['core', 'keys']);
		expect(fetched).toEqual(['core', 'keys', 'core', 'keys']);
		// The old synthesizer's pack arrives: the new one gets the files fetched for it.
		await arrive('keys');
		expect(handed).toEqual([]);
		await arrive('keys');
		await arrive('core');
		expect(handed).toEqual([
			['core', false],
			['keys', true]
		]);
		loader.loaded();
		loader.loaded();
		expect(loader.complete).toBe(true);
	});

	it('reports a file that cannot be fetched, hands nothing of its batch over and asks again with the next song', async () => {
		const { loader, handed, failures, fetched, arrive, fail } = harness();
		loader.need(['core', 'keys']);
		await arrive('core');
		await fail('keys');
		expect(failures).toEqual(['no keys']);
		expect(handed).toEqual([]);
		expect(loader.complete).toBe(false);

		loader.need(['core', 'keys']);
		expect(fetched).toEqual(['core', 'keys', 'core', 'keys']);
		await arrive('core');
		await arrive('keys');
		expect(handed).toEqual([
			['core', false],
			['keys', true]
		]);
	});

	it('tells how much of the files on their way has arrived', () => {
		const { loader, progress } = harness();
		loader.need(['core', 'keys']);
		// Each fetch reported half of its file.
		expect(progress.at(-1)).toBe(0.5);
		expect(loader.arrived).toBe(0.5);
	});

	it('tells when all of them have, and still does when the song asks again', async () => {
		const { loader, progress, arrive } = harness();
		loader.need(['core']);
		expect(progress.at(-1)).toBe(0.5);
		await arrive('core');
		// The synthesizer has yet to load it.
		expect(progress.at(-1)).toBe(1);
		loader.need(['core']);
		expect(loader.complete).toBe(false);
		expect(loader.arrived).toBe(1);
	});
});
