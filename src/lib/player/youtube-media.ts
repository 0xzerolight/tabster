// A YouTube video as the media a tab plays against, through YouTube's IFrame
// Player API. Its script loads from YouTube the first time a video is
// chosen, never before; the browser tests serve a fake one in its place. The
// video shows in the element the page gives (YouTube asks for at least
// 200x200 pixels).

import { snapRate, type Media, type MediaEvents } from './media';

/** The IFrame Player API's script. */
export const IFRAME_API = 'https://www.youtube.com/iframe_api';

/** The parts of YouTube's player used here. */
interface YouTubePlayer {
	playVideo(): void;
	pauseVideo(): void;
	seekTo(seconds: number, allowSeekAhead: boolean): void;
	getCurrentTime(): number;
	getDuration(): number;
	getPlayerState(): number;
	getPlaybackRate(): number;
	setPlaybackRate(rate: number): void;
	getAvailablePlaybackRates(): number[];
	setVolume(volume: number): void;
	destroy(): void;
}

interface YouTubeEvent {
	data: number;
}

interface YouTubeApi {
	Player: new (
		element: HTMLElement,
		options: {
			width: string;
			height: string;
			videoId: string;
			playerVars: Record<string, string | number>;
			events: Record<string, (event: YouTubeEvent) => void>;
		}
	) => YouTubePlayer;
}

declare global {
	interface Window {
		YT?: YouTubeApi;
		onYouTubeIframeAPIReady?: () => void;
	}
}

/** YouTube's player states. */
const ENDED = 0;
const PLAYING = 1;
const PAUSED = 2;

let loading: Promise<YouTubeApi> | null = null;

/** Loads the IFrame Player API once; a failed load is tried again next time. */
function loadApi(): Promise<YouTubeApi> {
	if (window.YT?.Player) return Promise.resolve(window.YT);
	loading ??= new Promise((resolve, reject) => {
		const previous = window.onYouTubeIframeAPIReady;
		window.onYouTubeIframeAPIReady = () => {
			previous?.();
			if (window.YT) resolve(window.YT);
		};
		const script = document.createElement('script');
		script.src = IFRAME_API;
		script.async = true;
		script.onerror = () => {
			loading = null;
			script.remove();
			reject(new Error('YouTube could not be reached.'));
		};
		document.head.append(script);
	});
	return loading;
}

/** What YouTube's error codes mean for the owner. */
export function youtubeErrorMessage(code: number): string {
	switch (code) {
		case 2:
			return 'YouTube does not know this video id.';
		case 5:
			return 'YouTube cannot play this video in this browser.';
		case 100:
			return 'The YouTube video is gone: removed or made private.';
		case 101:
		case 150:
			return 'The video’s owner does not allow it to be played outside YouTube.';
		default:
			return `YouTube could not play the video (error ${code}).`;
	}
}

export class YouTubeMedia implements Media {
	#box: HTMLElement;
	#player: YouTubePlayer | null = null;
	#rates: number[] | null = null;
	#rate = 1;
	/**
	 * Rates asked of YouTube that it has not reported back yet, oldest first. It
	 * reports each change later, so a report of one of these is an echo, not
	 * the owner choosing a rate in YouTube's own menu.
	 */
	#requested: number[] = [];
	#volume = 1;
	/** Whether it was last asked to play (YouTube's state lags behind). */
	#playing = false;
	/** A seek asked for before the video started: seeking then would start it. */
	#pendingSeek: number | null = null;
	#destroyed = false;

	constructor(videoId: string, container: HTMLElement, events: MediaEvents) {
		// YouTube replaces the element it is given with its iframe.
		const box = document.createElement('div');
		box.className = 'youtube';
		const host = document.createElement('div');
		box.append(host);
		container.append(box);
		this.#box = box;
		loadApi().then(
			(api) => {
				if (this.#destroyed) return;
				const player = new api.Player(host, {
					width: '100%',
					height: '100%',
					videoId,
					playerVars: { autoplay: 0, playsinline: 1, rel: 0, origin: location.origin },
					events: {
						onReady: () => {
							if (this.#destroyed) return;
							this.#player = player;
							this.#rates = [...player.getAvailablePlaybackRates()].sort((a, b) => a - b);
							this.rate = this.#rate;
							this.volume = this.#volume;
							events.onready();
						},
						onStateChange: ({ data }) => {
							if (this.#destroyed) return;
							if (data === PLAYING) events.onplay();
							else if (data === PAUSED) events.onpause();
							else if (data === ENDED) events.onended();
						},
						onPlaybackRateChange: ({ data }) => {
							if (this.#destroyed) return;
							const echo = this.#requested.indexOf(data);
							if (echo >= 0) {
								this.#requested.splice(0, echo + 1);
								return;
							}
							this.#requested = [];
							if (data === this.#rate) return;
							this.#rate = data;
							events.onrate?.(data);
						},
						onError: ({ data }) => {
							if (!this.#destroyed) events.onerror(youtubeErrorMessage(data));
						}
					}
				});
			},
			(error: Error) => {
				if (!this.#destroyed) events.onerror(error.message);
			}
		);
	}

	get rates(): readonly number[] | null {
		return this.#rates;
	}

	get duration(): number {
		return (this.#player?.getDuration() ?? 0) * 1000;
	}

	get time(): number {
		return this.#pendingSeek ?? (this.#player?.getCurrentTime() ?? 0) * 1000;
	}

	get rate(): number {
		return this.#rate;
	}

	set rate(value: number) {
		this.#rate = snapRate(value, this.#rates);
		const player = this.#player;
		if (!player) return;
		// The rate it says it plays at is an old one while a request waits.
		const last = this.#requested.at(-1) ?? player.getPlaybackRate();
		if (last === this.#rate) return;
		this.#requested.push(this.#rate);
		player.setPlaybackRate(this.#rate);
	}

	get volume(): number {
		return this.#volume;
	}

	set volume(value: number) {
		this.#volume = Math.min(1, Math.max(0, value));
		this.#player?.setVolume(Math.round(this.#volume * 100));
	}

	play(): void {
		const player = this.#player;
		if (!player) return;
		this.#playing = true;
		if (this.#pendingSeek !== null) player.seekTo(this.#pendingSeek / 1000, true);
		this.#pendingSeek = null;
		player.playVideo();
	}

	pause(): void {
		this.#playing = false;
		this.#player?.pauseVideo();
	}

	seek(time: number): void {
		const player = this.#player;
		const target = Math.max(0, time);
		// A seek starts a cued or ended video; it waits for the next play then.
		if (player && (this.#playing || player.getPlayerState() === PAUSED)) {
			player.seekTo(target / 1000, true);
			this.#pendingSeek = null;
		} else {
			this.#pendingSeek = target;
		}
	}

	destroy(): void {
		this.#destroyed = true;
		this.#player?.destroy();
		this.#player = null;
		this.#box.remove();
	}
}
