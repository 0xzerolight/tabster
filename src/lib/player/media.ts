// The real audio a tab plays against: an audio file in an <audio> element,
// or a YouTube video (youtube-media.ts). The player drives one through this
// interface, which its alphaTab external-media handler wraps; times are in
// milliseconds, as alphaTab counts them. Media objects are plain, never
// reactive state.

export interface MediaEvents {
	/** It can play and seek, and knows its duration. */
	onready(): void;
	/** It started playing: asked to, or from its own controls. */
	onplay(): void;
	/** It stopped: asked to, from its own controls, or refused to start. */
	onpause(): void;
	/** It reached its end, playing or by a seek, and stands still there. */
	onended(): void;
	/** It cannot play at all; the message says why, for the page to show. */
	onerror(message: string): void;
	/** Its rate changed from its own controls (YouTube's settings menu). */
	onrate?(rate: number): void;
}

export interface Media {
	/** Length in milliseconds; 0 until known. */
	readonly duration: number;
	/** Position in milliseconds. */
	readonly time: number;
	/** The playback rates it offers, ascending; null when it plays any rate. */
	readonly rates: readonly number[] | null;
	/** Playback rate, 1 = normal; the pitch stays. */
	rate: number;
	/** 0 to 1. */
	volume: number;
	play(): void;
	pause(): void;
	seek(time: number): void;
	destroy(): void;
}

/** The rate nearest to `rate` that the media offers (the rate itself when it offers any). */
export function snapRate(rate: number, rates: readonly number[] | null): number {
	if (!rates?.length) return rate;
	return rates.reduce((best, candidate) =>
		Math.abs(candidate - rate) < Math.abs(best - rate) ? candidate : best
	);
}

const MEDIA_ERRORS: Record<number, string> = {
	2: 'The audio file could not be loaded.',
	3: 'The audio file is damaged or cannot be decoded.',
	4: 'This browser cannot play this audio file.'
};

/** An audio file played by an <audio> element, streamed from `url` (the server answers ranges). */
export class AudioFileMedia implements Media {
	readonly rates = null;
	#element: HTMLAudioElement;
	#events: MediaEvents;
	#ready = false;
	#unlisten: () => void;

	constructor(url: string, events: MediaEvents) {
		const element = new Audio();
		element.preload = 'auto';
		element.preservesPitch = true;
		this.#element = element;
		this.#events = events;
		const listeners: [string, () => void][] = [
			[
				'loadedmetadata',
				() => {
					if (this.#ready) return;
					this.#ready = true;
					events.onready();
				}
			],
			// A pause and a play in quick succession: only the state it is in counts.
			['play', () => !element.paused && events.onplay()],
			// At its end the element pauses too, just before it says it ended.
			['pause', () => element.paused && !element.ended && events.onpause()],
			['ended', () => events.onended()],
			[
				'error',
				() => {
					const code = element.error?.code ?? 0;
					if (code !== 1) events.onerror(MEDIA_ERRORS[code] ?? 'The audio file cannot be played.');
				}
			]
		];
		for (const [name, listener] of listeners) element.addEventListener(name, listener);
		this.#unlisten = () => {
			for (const [name, listener] of listeners) element.removeEventListener(name, listener);
		};
		element.src = url;
	}

	get duration(): number {
		const duration = this.#element.duration;
		return Number.isFinite(duration) ? duration * 1000 : 0;
	}

	get time(): number {
		return this.#element.currentTime * 1000;
	}

	get rate(): number {
		return this.#element.playbackRate;
	}

	set rate(value: number) {
		this.#element.playbackRate = value;
	}

	get volume(): number {
		return this.#element.volume;
	}

	set volume(value: number) {
		this.#element.volume = Math.min(1, Math.max(0, value));
	}

	play(): void {
		this.#element.play().catch((error: unknown) => {
			// A pause or a new source interrupting the start is not a refusal.
			if ((error as Error | null)?.name !== 'AbortError') this.#events.onpause();
		});
	}

	pause(): void {
		this.#element.pause();
	}

	seek(time: number): void {
		this.#element.currentTime = Math.max(0, time) / 1000;
	}

	destroy(): void {
		this.#unlisten();
		this.#element.pause();
		this.#element.removeAttribute('src');
		this.#element.load();
	}
}
