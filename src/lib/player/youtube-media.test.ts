import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MediaEvents } from './media';
import { YouTubeMedia } from './youtube-media';

// A video through YouTube's player as YouTube runs it: what is asked of it
// takes effect, and is reported, only later. The browser test's stand-in
// (e2e/audio.e2e.ts) answers at once.

const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;
const CUED = 5;

/** How long YouTube takes to do what it is asked, in milliseconds. */
const LAG = 30;

interface Options {
	events: Record<string, (event: { data: number }) => void>;
}

class FakePlayer {
	static last: FakePlayer;
	#events: Options['events'];
	#state = CUED;
	#rate = 1;
	time = 0;
	destroyed = false;
	/** What it was asked for, in order. */
	asked: string[] = [];

	constructor(_element: unknown, options: Options) {
		FakePlayer.last = this;
		this.#events = options.events;
		setTimeout(() => this.#events.onReady({ data: 0 }), LAG);
	}

	/** The state changes, as YouTube reports it (its own controls do this too). */
	become(state: number): void {
		if (state === this.#state) return;
		this.#state = state;
		this.#events.onStateChange({ data: state });
	}

	/** The rate changes, by a request or in YouTube's own menu. */
	turn(rate: number): void {
		if (rate === this.#rate) return;
		this.#rate = rate;
		this.#events.onPlaybackRateChange({ data: rate });
	}

	getCurrentTime = () => this.time;
	getDuration = () => 60;
	getPlayerState = () => this.#state;
	getPlaybackRate = () => this.#rate;
	getAvailablePlaybackRates = () => [1, 0.5, 2, 1.25];
	setVolume = (volume: number) => void this.asked.push(`volume ${volume}`);

	setPlaybackRate(rate: number): void {
		this.asked.push(`rate ${rate}`);
		setTimeout(() => this.turn(rate), LAG);
	}

	seekTo(seconds: number): void {
		this.asked.push(`seek ${seconds}`);
		setTimeout(() => {
			this.time = seconds;
			// A seek starts a video that is not paused.
			if (this.#state !== PAUSED) this.become(PLAYING);
		}, LAG);
	}

	playVideo(): void {
		this.asked.push('play');
		setTimeout(() => this.become(PLAYING), LAG);
	}

	pauseVideo(): void {
		this.asked.push('pause');
		setTimeout(() => this.become(PAUSED), LAG);
	}

	destroy(): void {
		this.destroyed = true;
	}
}

const later = () => vi.advanceTimersByTimeAsync(LAG);

/** A video, ready to play, with what the page heard from it since. */
async function video() {
	const heard: string[] = [];
	const events: MediaEvents = {
		onready: () => heard.push('ready'),
		onplay: () => heard.push('play'),
		onpause: () => heard.push('pause'),
		onended: () => heard.push('ended'),
		onerror: (message) => heard.push(message),
		onrate: (rate) => heard.push(`rate ${rate}`)
	};
	const media = new YouTubeMedia('tabsterTest', { append: () => {} } as never, events);
	await vi.advanceTimersByTimeAsync(0);
	await later();
	expect(heard).toEqual(['ready']);
	heard.length = 0;
	const player = FakePlayer.last;
	player.asked.length = 0;
	return { media, player, heard };
}

beforeEach(() => {
	vi.useFakeTimers();
	const element = () => ({ append: () => {}, remove: () => {} });
	vi.stubGlobal('document', { createElement: element });
	vi.stubGlobal('window', { YT: { Player: FakePlayer } });
	vi.stubGlobal('location', { origin: 'http://localhost' });
});

afterEach(() => {
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('the rate of a YouTube video', () => {
	it('is the nearest one offered, and its late report is no choice of the owner', async () => {
		const { media, player, heard } = await video();
		expect(media.rates).toEqual([0.5, 1, 1.25, 2]);
		media.rate = 1.9;
		expect(media.rate).toBe(2);
		await later();
		expect(player.getPlaybackRate()).toBe(2);
		expect(heard).toEqual([]);
	});

	it('is the last one asked for after quick changes', async () => {
		const { media, player, heard } = await video();
		media.rate = 1.25;
		media.rate = 1;
		await later();
		expect(player.getPlaybackRate()).toBe(1);
		expect(media.rate).toBe(1);
		media.rate = 2;
		media.rate = 1;
		media.rate = 1.25;
		await later();
		expect(player.getPlaybackRate()).toBe(1.25);
		expect(media.rate).toBe(1.25);
		expect(heard).toEqual([]);
	});

	it('is asked for once', async () => {
		const { media, player } = await video();
		media.rate = 1;
		media.rate = 2;
		media.rate = 2;
		await later();
		media.rate = 2;
		expect(player.asked).toEqual(['rate 2']);
	});

	it('follows YouTube’s own menu, and can be set back', async () => {
		const { media, player, heard } = await video();
		media.rate = 2;
		await later();
		player.turn(0.5);
		expect(heard).toEqual(['rate 0.5']);
		expect(media.rate).toBe(0.5);
		media.rate = 2;
		await later();
		expect(player.getPlaybackRate()).toBe(2);
		expect(heard).toEqual(['rate 0.5']);
	});

	it('set before the video is ready is asked for once it is', async () => {
		const media = new YouTubeMedia(
			'tabsterTest',
			{ append: () => {} } as never,
			{ onready: () => {} } as MediaEvents
		);
		media.rate = 1.2;
		media.volume = 0.4;
		await vi.advanceTimersByTimeAsync(0);
		await later();
		expect(FakePlayer.last.asked).toEqual(['rate 1.25', 'volume 40']);
	});
});

describe('seeking a YouTube video', () => {
	it('waits for the first play, since a seek would start it', async () => {
		const { media, player, heard } = await video();
		media.seek(4000);
		media.seek(5500);
		await later();
		expect(player.asked).toEqual([]);
		expect(media.time).toBe(5500);
		media.play();
		await later();
		expect(player.asked).toEqual(['seek 5.5', 'play']);
		expect(media.time).toBe(5500);
		expect(heard).toEqual(['play']);
	});

	it('is done at once while it plays, before YouTube says it does, and while it is paused', async () => {
		const { media, player } = await video();
		media.play();
		media.seek(3000);
		expect(player.asked).toEqual(['play', 'seek 3']);
		await later();
		media.pause();
		await later();
		media.seek(1000);
		await later();
		expect(player.asked).toEqual(['play', 'seek 3', 'pause', 'seek 1']);
		expect(player.getPlayerState()).toBe(PAUSED);
		expect(media.time).toBe(1000);
	});

	it('right after a pause waits for the next play while YouTube still says it plays', async () => {
		const { media, player } = await video();
		media.play();
		await later();
		media.pause();
		media.seek(2000);
		expect(player.asked).toEqual(['play', 'pause']);
		expect(media.time).toBe(2000);
		await later();
		media.play();
		expect(player.asked).toEqual(['play', 'pause', 'seek 2', 'play']);
	});
});

describe('the end of a YouTube video', () => {
	it('is told as the end, not as a pause', async () => {
		const { media, player, heard } = await video();
		media.play();
		await later();
		player.become(ENDED);
		expect(heard).toEqual(['play', 'ended']);
	});

	it('stopped there, a seek back to the start does not start it again', async () => {
		const { media, player, heard } = await video();
		media.play();
		await later();
		player.become(ENDED);
		// YouTube leaves an ended video ended when it is paused.
		player.pauseVideo = () => {};
		media.pause();
		media.seek(0);
		await later();
		expect(player.asked).toEqual(['play']);
		expect(player.getPlayerState()).toBe(ENDED);
		expect(media.time).toBe(0);
		media.play();
		await later();
		expect(player.asked).toEqual(['play', 'seek 0', 'play']);
		expect(heard).toEqual(['play', 'ended', 'play']);
	});

	it('looping there, a seek back to the start goes on playing', async () => {
		const { media, player, heard } = await video();
		media.play();
		await later();
		player.become(ENDED);
		media.seek(0);
		media.play();
		await later();
		expect(player.asked).toEqual(['play', 'seek 0', 'play']);
		expect(player.getPlayerState()).toBe(PLAYING);
		expect(heard).toEqual(['play', 'ended', 'play']);
	});
});

it('a video let go is destroyed and tells nothing more', async () => {
	const { media, player, heard } = await video();
	media.play();
	media.destroy();
	await later();
	expect(player.destroyed).toBe(true);
	expect(heard).toEqual([]);
	expect(media.duration).toBe(0);
});
