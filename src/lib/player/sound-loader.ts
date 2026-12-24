// Hands alphaTab's synthesizer the files of Tabster's sounds a song needs
// (sound-files.ts), in place of alphaTab's own loading of one SoundFont: the
// file every song loads first, replacing what the synthesizer had, then each
// pack added to it. alphaTab would load its one file with "replace" whenever
// it arrived, and throw away a pack that came before it.
//
// The synthesizer says "ready" after each file it loads and after each song
// (it decodes the song's samples then): it has everything only once it has
// loaded every file the song needs, which `complete` tells.

/** What the loader does through the page. */
export interface SoundLoaderIo {
	/** Fetches a file; `progress` hears how much of it has arrived, from 0 to 1. */
	fetch(url: string, progress: (fraction: number) => void): Promise<Uint8Array>;
	/** Hands a file to the synthesizer: `append` adds it to those it has, else it replaces them. */
	load(bytes: Uint8Array, append: boolean): void;
	/** How much of the files being fetched has arrived: 1 once all of it has. */
	progress(fraction: number): void;
	/** A file could not be fetched. */
	failed(error: Error): void;
}

export class SoundLoader {
	#io: SoundLoaderIo;
	/** The files the song needs. */
	#needed: readonly string[] = [];
	/** The files handed to the synthesizer, or on their way to it, in order. */
	#claimed: string[] = [];
	/** How many files the synthesizer was handed, and how many it said it loaded. */
	#handed = 0;
	#loaded = 0;
	/** Counts the synthesizers: files fetched for an earlier one are dropped. */
	#synthesizer = 0;
	/** Hand-overs wait for the ones before them, so files arrive in the order they were asked for. */
	#queue: Promise<void> = Promise.resolve();
	/** What has arrived of each file being fetched. */
	#arriving = new Map<string, number>();

	constructor(io: SoundLoaderIo) {
		this.#io = io;
	}

	/** A new synthesizer was made: it has no sounds yet. */
	reset(): void {
		this.#synthesizer++;
		this.#claimed = [];
		this.#handed = 0;
		this.#loaded = 0;
		this.#arriving.clear();
		// What is still on its way to the old one holds nothing up.
		this.#queue = Promise.resolve();
	}

	/**
	 * The files the song needs, the one every song loads first: those the
	 * synthesizer lacks are fetched together and handed over in this order.
	 */
	need(files: readonly string[]): void {
		this.#needed = files;
		const missing = files.filter((file) => !this.#claimed.includes(file));
		if (missing.length === 0) return;
		this.#claimed.push(...missing);
		const synthesizer = this.#synthesizer;
		const current = () => synthesizer === this.#synthesizer;
		for (const file of missing) this.#arriving.set(file, 0);
		const fetched = Promise.all(
			missing.map((file) =>
				this.#io.fetch(file, (fraction) => {
					if (!current()) return;
					this.#arriving.set(file, fraction);
					this.#io.progress(this.arrived);
				})
			)
		);
		// Not left unhandled while the queue is busy.
		fetched.catch(() => {});
		this.#queue = this.#queue.then(async () => {
			try {
				const all = await fetched;
				if (!current()) return;
				for (const bytes of all) this.#io.load(bytes, this.#handed++ > 0);
			} catch (error) {
				if (!current()) return;
				// Asked for again with the next song.
				this.#claimed = this.#claimed.filter((file) => !missing.includes(file));
				this.#io.failed(error as Error);
			} finally {
				if (current()) {
					for (const file of missing) this.#arriving.delete(file);
					this.#io.progress(this.arrived);
				}
			}
		});
	}

	/** The synthesizer loaded a file it was handed. */
	loaded(): void {
		this.#loaded++;
	}

	/** Whether the synthesizer has loaded every file the song needs. */
	get complete(): boolean {
		return (
			this.#needed.length > 0 &&
			this.#needed.every((file) => this.#claimed.includes(file)) &&
			this.#loaded === this.#claimed.length
		);
	}

	/** How much of the files being fetched has arrived, from 0 to 1 (nothing left to fetch). */
	get arrived(): number {
		const fractions = [...this.#arriving.values()];
		if (fractions.length === 0) return 1;
		return fractions.reduce((sum, fraction) => sum + fraction, 0) / fractions.length;
	}
}

/** Fetches a file's bytes, telling how much has arrived. */
export async function fetchBytes(
	url: string,
	progress: (fraction: number) => void
): Promise<Uint8Array> {
	const response = await fetch(url).catch(() => null);
	if (!response?.ok)
		throw new Error(`The sounds could not be loaded${response ? ` (${response.status})` : ''}.`);
	const total = Number(response.headers.get('content-length'));
	if (!response.body || !(total > 0)) return new Uint8Array(await response.arrayBuffer());
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let length = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) break;
		chunks.push(value);
		length += value.length;
		progress(Math.min(1, length / total));
	}
	const bytes = new Uint8Array(length);
	let at = 0;
	for (const chunk of chunks) {
		bytes.set(chunk, at);
		at += chunk.length;
	}
	return bytes;
}
