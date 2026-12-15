// The player: one alphaTab instance and the state the page shows around it.
//
// `player.api` is the AlphaTabApi itself, a plain field (never reactive state:
// a reactive proxy would reach into alphaTab's internals). Use it for anything
// this class does not wrap; `player.score` is the loaded score. After changing
// the score (the editor), call `player.refresh()` to redraw and reload the
// synthesizer with the mixer, pitch and selection kept.
//
// The reactive fields (`status`, `state`, `preferences`, `tracks`, `mixer`,
// `selection`, `looping`, `selectionRects`) are what the page renders; change
// them only through the methods, which apply the change to alphaTab and save
// what is remembered on the server.

import * as alphaTab from '@coderline/alphatab';
import { noteName, tuningName } from '#lib/music.js';
import type { ScoreFormat } from '#lib/types.js';
import { barRange, containsBar, moveLoopEnd, rangeTicks, sameRange, type BarRange } from './loop';
import { applyNotation, nextNotation } from './notation';
import {
	clampWhole,
	DEFAULT_PREFERENCES,
	DEFAULT_TAB_STATE,
	PITCH_LIMITS,
	SPEED_LIMITS,
	VOLUME_LIMITS,
	ZOOM_LIMITS,
	type Layout,
	type Notation,
	type PlayerPreferences,
	type TabState
} from './state';

export type Score = alphaTab.model.Score;
export type Beat = alphaTab.model.Beat;

/** Where alphaTab loads its music font and SoundFont from (copied there by its Vite plugin). */
export const FONT_DIRECTORY = '/font/';
export const SOUNDFONT = '/soundfont/sonivox.sf2';

/** Count-in and metronome clicks are on/off toggles; this is their volume when on. */
const CLICK_VOLUME = 1;

export interface PlayerStatus {
	/** The notation: loading (file or first render), ready, or failed. */
	phase: 'loading' | 'ready' | 'error';
	/** The synthesizer: loading (SoundFont, MIDI), ready to play, or failed. */
	audio: 'loading' | 'ready' | 'error';
	/** SoundFont download progress, 0 to 1. */
	soundFont: number;
	/** What went wrong, for the page to show; null when nothing has. */
	error: string | null;
	playback: 'stopped' | 'playing' | 'paused';
	/** Playback position and length in milliseconds, at the current speed. */
	time: number;
	endTime: number;
	/** The bar under the cursor, from 0. */
	bar: number;
	barCount: number;
	/** Increases after every finished render, so a redraw can be awaited. */
	renderCount: number;
}

export interface TrackInfo {
	index: number;
	name: string;
	isPercussion: boolean;
	/** "Drums", or the tuning and capo: "Drop D, capo 2". */
	detail: string;
}

/** One track's mixer channel; volume in percent. */
export interface TrackMix {
	volume: number;
	mute: boolean;
	solo: boolean;
}

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

export interface PlayerOptions {
	/** The element alphaTab draws into. */
	element: HTMLElement;
	/** The scrolling element around it, scrolled to keep the cursor's line in view. */
	viewport: HTMLElement;
	/** The remembered per-tab state and global preferences to start from. */
	state: TabState;
	preferences: PlayerPreferences;
	/** Called with every change to remember; debounce in the caller (see persist.ts). */
	saveState: (patch: Partial<TabState>) => void;
	savePreferences: (patch: Partial<PlayerPreferences>) => void;
}

const isPercussion = (track: alphaTab.model.Track) =>
	track.staves.some((staff) => staff.isPercussion);

/** What the track picker says under a track's name. */
function trackDetail(track: alphaTab.model.Track): string {
	if (isPercussion(track)) return 'Drums';
	const staff = track.staves[0];
	// alphaTab lists strings from the highest; names read them from the lowest.
	const strings = [...(staff?.tuning ?? [])].reverse();
	const tuning = strings.length ? (tuningName(strings) ?? strings.map(noteName).join(' ')) : '';
	const capo = staff?.capo ? `capo ${staff.capo}` : '';
	return [tuning, capo].filter(Boolean).join(', ');
}

/** The shown track, as alphaTab's tick lookup takes it. */
function trackLookup(index: number): Set<number> {
	return new Set([index]);
}

/** Reads a tab file the way the server did: alphaTex by its parser, the rest by signature. */
export function parseScore(bytes: Uint8Array, format: ScoreFormat, settings: alphaTab.Settings) {
	return format === 'alphatex'
		? alphaTab.importer.ScoreLoader.loadAlphaTex(new TextDecoder().decode(bytes), settings)
		: alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
}

export class TabPlayer {
	/** The alphaTab API. Plain, not reactive. */
	readonly api: alphaTab.AlphaTabApi;

	status = $state<PlayerStatus>({
		phase: 'loading',
		audio: 'loading',
		soundFont: 0,
		error: null,
		playback: 'stopped',
		time: 0,
		endTime: 0,
		bar: 0,
		barCount: 0,
		renderCount: 0
	});
	/** Remembered per tab. */
	state = $state<TabState>({ ...DEFAULT_TAB_STATE });
	/** Remembered for every tab. */
	preferences = $state<PlayerPreferences>({ ...DEFAULT_PREFERENCES });
	tracks = $state.raw<TrackInfo[]>([]);
	mixer = $state<TrackMix[]>([]);
	/** The selected bars, which playback is limited to; null for the whole song. */
	selection = $state.raw<BarRange | null>(null);
	/** Whether playback repeats the selection (or the song without one). */
	looping = $state(false);
	/** Where to draw the selection (or the bars being dragged over), relative to the element. */
	selectionRects = $state.raw<Rect[]>([]);

	#options: PlayerOptions;
	#unsubscribe: (() => void)[] = [];
	#trackLookup = trackLookup(0);
	/** The tracks `mixer` was last read for, in its order. */
	#mixed: alphaTab.model.Track[] = [];
	#drag: { beat: Beat; bar: number; range: BarRange | null } | null = null;

	constructor(options: PlayerOptions) {
		this.#options = options;
		this.state = { ...options.state };
		this.preferences = { ...options.preferences };
		const { element, viewport } = options;

		this.api = new alphaTab.AlphaTabApi(element, {
			core: { fontDirectory: FONT_DIRECTORY, logLevel: alphaTab.LogLevel.Warning },
			// One track is shown at a time and the track picker names it.
			notation: {
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- alphaTab's settings, not state
				elements: new Map([[alphaTab.NotationElement.TrackNames, false]])
			},
			display: {
				layoutMode: this.#layoutMode(this.preferences.layout),
				scale: this.preferences.zoom / 100
			},
			player: {
				playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
				soundFont: SOUNDFONT,
				scrollElement: viewport,
				scrollMode: alphaTab.ScrollMode.Continuous,
				// Clicks and drags are handled here: clicks seek, drags select whole bars.
				enableSeekToClick: false,
				enablePlaybackRangeSelection: false
			}
		});
		const api = this.api;
		const on = <T>(emitter: alphaTab.IEventEmitterOfT<T>, handler: (value: T) => void) =>
			this.#unsubscribe.push(emitter.on(handler));
		const onEvent = (emitter: alphaTab.IEventEmitter, handler: () => void) =>
			this.#unsubscribe.push(emitter.on(handler));

		on(api.soundFontLoad, (event) => {
			if (event.total > 0) this.status.soundFont = Math.min(1, event.loaded / event.total);
		});
		onEvent(api.playerReady, () => {
			this.status.audio = 'ready';
			this.status.soundFont = 1;
			this.#applyPlayback();
		});
		on(api.midiLoaded, () => this.#applyMix());
		on(api.playerStateChanged, (event) => {
			this.status.playback =
				event.state === alphaTab.synth.PlayerState.Playing
					? 'playing'
					: event.stopped
						? 'stopped'
						: 'paused';
		});
		on(api.playerPositionChanged, (event) => {
			this.status.time = Math.round(event.currentTime);
			this.status.endTime = Math.round(event.endTime);
			this.status.bar = this.#barAt(event.currentTick);
		});
		onEvent(api.postRenderFinished, () => {
			this.status.phase = 'ready';
			this.status.renderCount++;
			this.#drawSelection();
		});
		on(api.error, (error) => {
			if (this.status.phase === 'loading') this.status.phase = 'error';
			else if (this.status.audio === 'loading') this.status.audio = 'error';
			this.status.error = error.message || 'alphaTab could not load or play this tab.';
		});
		on(api.beatMouseDown, (beat) => this.#dragStart(beat));
		on(api.beatMouseMove, (beat) => this.#dragMove(beat));
		on(api.beatMouseUp, (beat) => this.#dragEnd(beat));

		// A drag released outside the notation never reaches beatMouseUp.
		const release = () => this.#dragEnd(null);
		const doubleClick = () => {
			if (this.status.audio === 'ready') this.api.play();
		};
		window.addEventListener('mouseup', release);
		element.addEventListener('dblclick', doubleClick);
		this.#unsubscribe.push(
			() => window.removeEventListener('mouseup', release),
			() => element.removeEventListener('dblclick', doubleClick)
		);
	}

	/** The loaded score; null until `load`. */
	get score(): Score | null {
		return this.api.score;
	}

	/** Parses the file and draws the remembered track; a file alphaTab cannot read becomes an error. */
	load(bytes: Uint8Array, format: ScoreFormat): void {
		let score: Score;
		try {
			score = parseScore(bytes, format, this.api.settings);
		} catch {
			this.fail('alphaTab could not read this file.');
			return;
		}
		this.#readScore(score);
		applyNotation(score, this.state.notation);
		this.api.renderScore(score, [this.state.track]);
	}

	/** Shows a loading failure instead of the notation. */
	fail(message: string): void {
		this.status.phase = 'error';
		this.status.error = message;
	}

	/**
	 * Redraws after the score was changed in place and regenerates the audio;
	 * the mixer, pitch and selection are applied again once the audio is ready.
	 * `hints` lets alphaTab redraw only from the first changed bar. After tracks
	 * were added, removed or changed, `track` is the one to show: the whole
	 * score is drawn again and each track keeps its own mixer settings.
	 */
	refresh(hints?: alphaTab.rendering.RenderHints, track?: number): void {
		const score = this.score;
		if (!score) return;
		const shown = this.api.tracks[0] ?? null;
		this.#readScore(score);
		if (track !== undefined && score.tracks[track] && track !== this.state.track) {
			this.state.track = track;
			this.#trackLookup = trackLookup(track);
			this.#options.saveState({ track });
		}
		if (this.selection && this.selection.end >= this.status.barCount) this.select(null);
		applyNotation(score, this.state.notation);
		const target = score.tracks[this.state.track];
		if (track !== undefined || target !== shown) this.api.renderTracks([target]);
		else this.api.render(hints);
		this.api.loadMidiForScore();
	}

	destroy(): void {
		for (const unsubscribe of this.#unsubscribe) unsubscribe();
		this.#unsubscribe = [];
		this.api.destroy();
	}

	// Transport

	playPause(): void {
		if (this.status.audio === 'ready') this.api.playPause();
	}

	stop(): void {
		if (this.status.audio === 'ready') this.api.stop();
	}

	/** Backspace: to the start of the selection, or of the song. */
	toLoopStart(): void {
		this.#seekTick(this.selection ? this.#rangeTicks(this.selection).startTick : 0);
	}

	/** Moves the cursor to a beat's start. */
	seekToBeat(beat: Beat): void {
		const tick = this.api.tickCache?.getBeatStart(beat);
		if (tick !== undefined) this.#seekTick(tick);
	}

	/** Left/Right: the cursor to the previous or next beat of the shown track. */
	moveCursor(direction: -1 | 1): void {
		const found = this.api.tickCache?.findBeat(this.#trackLookup, this.api.tickPosition);
		if (!found) return;
		const target =
			direction > 0 ? (found.nextBeat?.beat ?? found.beat.nextBeat) : found.beat.previousBeat;
		if (target) this.seekToBeat(target);
	}

	// Tracks and mixer

	/** Shows one track; the others keep playing. */
	showTrack(index: number): void {
		const score = this.score;
		if (!score || index === this.state.track || !score.tracks[index]) return;
		this.state.track = index;
		this.#trackLookup = trackLookup(index);
		this.#options.saveState({ track: index });
		this.api.renderTracks([score.tracks[index]]);
	}

	setTrackVolume(index: number, percent: number): void {
		const mix = this.mixer[index];
		const track = this.score?.tracks[index];
		if (!mix || !track) return;
		mix.volume = clampWhole(percent, VOLUME_LIMITS);
		this.api.changeTrackVolume([track], mix.volume / 100);
	}

	setMute(index: number, mute: boolean): void {
		const mix = this.mixer[index];
		const track = this.score?.tracks[index];
		if (!mix || !track) return;
		mix.mute = mute;
		this.api.changeTrackMute([track], mute);
	}

	setSolo(index: number, solo: boolean): void {
		const mix = this.mixer[index];
		const track = this.score?.tracks[index];
		if (!mix || !track) return;
		mix.solo = solo;
		this.api.changeTrackSolo([track], solo);
	}

	// Speed, pitch, clicks, volume

	setSpeed(percent: number): void {
		this.state.speed = clampWhole(percent, SPEED_LIMITS);
		this.api.playbackSpeed = this.state.speed / 100;
		this.#options.saveState({ speed: this.state.speed });
	}

	setPitch(semitones: number): void {
		this.state.pitch = clampWhole(semitones, PITCH_LIMITS);
		this.#applyPitch();
		this.#options.saveState({ pitch: this.state.pitch });
	}

	setMetronome(on: boolean): void {
		this.preferences.metronome = on;
		this.api.metronomeVolume = on ? CLICK_VOLUME : 0;
		this.#options.savePreferences({ metronome: on });
	}

	setCountIn(on: boolean): void {
		this.preferences.countIn = on;
		this.api.countInVolume = on ? CLICK_VOLUME : 0;
		this.#options.savePreferences({ countIn: on });
	}

	setMasterVolume(percent: number): void {
		this.preferences.masterVolume = clampWhole(percent, VOLUME_LIMITS);
		this.api.masterVolume = this.preferences.masterVolume / 100;
		this.#options.savePreferences({ masterVolume: this.preferences.masterVolume });
	}

	// View

	setNotation(notation: Notation): void {
		if (notation === this.state.notation) return;
		this.state.notation = notation;
		this.#options.saveState({ notation });
		const score = this.score;
		if (!score) return;
		applyNotation(score, notation);
		this.api.render();
	}

	/** Shift+N: Tab and Sheet swap. */
	toggleNotation(): void {
		this.setNotation(nextNotation(this.state.notation));
	}

	setLayout(layout: Layout): void {
		if (layout === this.preferences.layout) return;
		this.preferences.layout = layout;
		this.#options.savePreferences({ layout });
		this.api.settings.display.layoutMode = this.#layoutMode(layout);
		this.#rerender();
	}

	setZoom(percent: number): void {
		const zoom = clampWhole(percent, ZOOM_LIMITS);
		if (zoom === this.preferences.zoom) return;
		this.preferences.zoom = zoom;
		this.#options.savePreferences({ zoom });
		this.api.settings.display.scale = zoom / 100;
		this.#rerender();
	}

	/** alphaTab's print view of the shown track, on A4 pages. */
	print(): void {
		if (this.status.phase !== 'ready') return;
		this.api.print(undefined, { display: { layoutMode: alphaTab.LayoutMode.Page } });
	}

	// Selection and loop

	/**
	 * Limits playback to whole bars (null: the whole song) and moves the cursor
	 * to the first. A new selection turns looping on, as a drag on Songsterr does.
	 */
	select(range: BarRange | null): void {
		const changed = !sameRange(range, this.selection);
		this.selection = range;
		this.#applyRange();
		if (range && changed) {
			if (!this.looping) this.setLooping(true);
			this.#seekTick(this.#rangeTicks(range).startTick);
		}
		this.#drawSelection();
	}

	setLooping(on: boolean): void {
		this.looping = on;
		this.api.isLooping = on;
	}

	/** Shift+Right/Left: the selection's right edge, one bar at a time. */
	moveLoopEnd(delta: number): void {
		const range = moveLoopEnd(this.selection, this.status.bar, delta, this.status.barCount);
		if (!range || sameRange(range, this.selection)) return;
		const fresh = this.selection === null;
		this.selection = range;
		this.#applyRange();
		if (fresh) {
			if (!this.looping) this.setLooping(true);
			this.#seekTick(this.#rangeTicks(range).startTick);
		}
		this.#drawSelection();
	}

	// Internals

	#layoutMode(layout: Layout): alphaTab.LayoutMode {
		return layout === 'horizontal' ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page;
	}

	#rerender(): void {
		this.api.updateSettings();
		if (this.score) this.api.render();
	}

	/** The bar playing at a tick (playedBeatChanged does not fire on seeks while paused). */
	#barAt(tick: number): number {
		return this.api.tickCache?.findBeat(this.#trackLookup, tick)?.masterBar.masterBar.index ?? 0;
	}

	#seekTick(tick: number): void {
		this.api.tickPosition = tick;
	}

	#rangeTicks(range: BarRange) {
		const score = this.score;
		const cache = this.api.tickCache;
		return rangeTicks(range, (bar) => {
			const lookup = score && cache ? cache.getMasterBar(score.masterBars[bar]) : null;
			return lookup ? { start: lookup.start, end: lookup.end } : { start: 0, end: 0 };
		});
	}

	#applyRange(): void {
		if (!this.selection || !this.api.tickCache) {
			this.api.playbackRange = null;
			return;
		}
		const ticks = this.#rangeTicks(this.selection);
		const range = new alphaTab.synth.PlaybackRange();
		range.startTick = ticks.startTick;
		range.endTick = ticks.endTick;
		this.api.playbackRange = range;
	}

	/** Track list, mixer channels (kept by index) and bar count from a new or changed score. */
	#readScore(score: Score): void {
		this.tracks = score.tracks.map((track) => ({
			index: track.index,
			name: track.name.trim() || `Track ${track.index + 1}`,
			isPercussion: isPercussion(track),
			detail: trackDetail(track)
		}));
		// In the same score (edited), a track keeps its mixer settings when
		// tracks before it come or go; a newly loaded score keeps them by position.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a lookup, not state
		const mixes = new Map(this.#mixed.map((track, index) => [track, this.mixer[index]]));
		const edited = score.tracks.some((track) => mixes.has(track));
		this.mixer = score.tracks.map(
			(track, index) =>
				(edited ? mixes.get(track) : this.mixer[index]) ?? { volume: 100, mute: false, solo: false }
		);
		this.#mixed = [...score.tracks];
		this.status.barCount = score.masterBars.length;
		if (this.state.track >= score.tracks.length) this.state.track = 0;
		this.#trackLookup = trackLookup(this.state.track);
	}

	/** Speed, clicks and volume: settings of the synthesizer, applied once it is ready. */
	#applyPlayback(): void {
		this.api.playbackSpeed = this.state.speed / 100;
		this.api.masterVolume = this.preferences.masterVolume / 100;
		this.api.metronomeVolume = this.preferences.metronome ? CLICK_VOLUME : 0;
		this.api.countInVolume = this.preferences.countIn ? CLICK_VOLUME : 0;
		this.api.isLooping = this.looping;
		this.#applyMix();
	}

	/** Per-track volume, mute, solo and pitch: reset whenever alphaTab loads new MIDI. */
	#applyMix(): void {
		const score = this.score;
		if (!score) return;
		for (const track of score.tracks) {
			const mix = this.mixer[track.index];
			if (!mix) continue;
			this.api.changeTrackVolume([track], mix.volume / 100);
			this.api.changeTrackMute([track], mix.mute);
			this.api.changeTrackSolo([track], mix.solo);
		}
		this.#applyPitch();
		this.#applyRange();
	}

	#applyPitch(): void {
		const score = this.score;
		if (!score) return;
		const pitched = score.tracks.filter((track) => !isPercussion(track));
		this.api.changeTrackTranspositionPitch(pitched, this.state.pitch);
	}

	#dragStart(beat: Beat): void {
		this.#drag = { beat, bar: beat.voice.bar.index, range: null };
	}

	#dragMove(beat: Beat): void {
		const drag = this.#drag;
		if (!drag || beat === drag.beat) return;
		const range = barRange(drag.bar, beat.voice.bar.index);
		if (sameRange(range, drag.range)) return;
		drag.range = range;
		this.selectionRects = this.#rects(range);
	}

	/** A click seeks (and drops a selection it lands outside); a drag selects its bars. */
	#dragEnd(beat: Beat | null): void {
		const drag = this.#drag;
		this.#drag = null;
		if (!drag) return;
		if (drag.range) {
			this.select(drag.range);
			return;
		}
		if (!beat) return;
		if (this.selection && !containsBar(this.selection, beat.voice.bar.index)) this.select(null);
		this.seekToBeat(beat);
	}

	#drawSelection(): void {
		this.selectionRects = this.selection ? this.#rects(this.selection) : [];
	}

	/** One rectangle per line of the notation that the bars cover. */
	#rects(range: BarRange): Rect[] {
		const lookup = this.api.boundsLookup;
		if (!lookup) return [];
		const rects: Rect[] = [];
		for (let bar = range.start; bar <= range.end; bar++) {
			const bounds = lookup.findMasterBarByIndex(bar)?.visualBounds;
			if (!bounds) continue;
			const last = rects.at(-1);
			if (
				last &&
				last.y === bounds.y &&
				last.h === bounds.h &&
				Math.abs(last.x + last.w - bounds.x) < 1
			) {
				last.w = bounds.x + bounds.w - last.x;
			} else {
				rects.push({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
			}
		}
		return rects;
	}
}
