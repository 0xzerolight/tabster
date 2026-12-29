// The player: one alphaTab instance and the state the page shows around it.
//
// `player.api` is the AlphaTabApi itself, a plain field (never reactive state:
// a reactive proxy would reach into alphaTab's internals). Use it for anything
// this class does not wrap; `player.score` is the loaded score. After changing
// the score (the editor), call `player.refresh()` to redraw and reload the
// synthesizer with the mixer, pitch and selection kept.
//
// The reactive fields (`status`, `state`, `preferences`, `tracks`, `mixer`,
// `selection`, `looping`, `selectionRects`, `chordLabels`, `overlay`, `pitchPlace`,
// `sources`, `source`) are what the page renders; change them only through the methods, which apply the change
// to alphaTab and save what is remembered on the server.
//
// What plays is the synthesizer or real audio (`setSource`): an attached file
// or YouTube video, or the audio a Guitar Pro 8 file carries. Real audio runs
// alphaTab in external-media mode: a Media (media.ts) plays, alphaTab follows
// its position through the sync points (sync.ts) and drives it for play,
// pause, seek, speed and volume. alphaTab plays one source at a time; the
// score carries the playing source's sync points (the file's own otherwise,
// so exports and drafts never pick up an attached source's).
//
// The notation is alphaTab's with the app's look (paper.ts, notation.ts), and
// three things drawn over it by the page: the rhythm row under a tab staff and
// the song's words (`overlay`, overlay.ts), and the pitch button over the start
// of the first line (`pitchPlace`, pitch-place.ts).

import * as alphaTab from '@coderline/alphatab';
import { instrumentName } from '#lib/music.js';
import { decodeText } from '#lib/text-encoding.js';
import type { AudioKind, AudioSource, ScoreFormat, SyncPoint } from '#lib/types.js';
import { planSwitches, trackActivity } from './autoswitch';
import { CHORD_ROOM, CHORD_TEXT, chordRooms, placeChords, type ChordLabel } from './chord-labels';
import { detectChords, suggestedChords, trackChords, type ChordMark } from './chords';
import { cursorHandler, staffSpan } from './cursor';
import { narrowEmptyBars, widenBars } from './empty-bars';
import { watchLabels } from './labels';
import { lineStep } from './lines';
import {
	barRange,
	containsBar,
	moveLoopEnd,
	rangeTicks,
	sameRange,
	withinRange,
	type BarRange
} from './loop';
import { AudioFileMedia, snapRate, type Media, type MediaEvents } from './media';
import { LYRICS, lyricLines, lyricStaff } from './lyrics';
import { applyDynamics, applyNotation, hasTablature, nextNotation, printCopy } from './notation';
import { NO_OVERLAY, readOverlay, roomUnder, showsRhythmRow, type Overlay } from './overlay';
import {
	applyLettering,
	applyPaperColours,
	HIDDEN_ELEMENTS,
	lightPaperColours,
	sameColours,
	type PaperColours
} from './paper';
import { pitchPlace, pitchRoom, type PitchPlace } from './pitch-place';
import { PREVIEW_SECONDS, previewMidi, samplesOf } from './preview';
import { openingProgram } from './program';
import { isKit, leaveDrumChannel, type TrackSound } from './banks';
import { ChannelMix } from './channel-mix';
import { kitsOf, programsOf, rewriteMidi, soundsOf, usualSound, type TrackSounds } from './realism';
import { Postponed } from './postponed';
import { NotationScroll } from './scroll';
import { sectionsOf, type Section } from './sections';
import { EVERY_SONG, soundFilesFor } from './sound-files';
import { fetchBytes, SoundLoader } from './sound-loader';
import { SOUNDS } from './sound-set';
import { TouchGestures, type Point } from './touch';
import {
	audioKey,
	clampWhole,
	CHORDS_CAPO_LIMITS,
	DEFAULT_PREFERENCES,
	DEFAULT_TAB_STATE,
	PITCH_LIMITS,
	SPEED_LIMITS,
	trackKey,
	trackPlaces,
	TRAINER_LIMITS,
	VOLUME_LIMITS,
	wantedSource,
	ZOOM_LIMITS,
	type Layout,
	type Notation,
	type PlayerPreferences,
	type TrackMix,
	type SourceKey,
	type TabState,
	type TrainerSettings
} from './state';
import {
	flatSyncPoints,
	nearestBarStart,
	placePoint,
	playedBars,
	sameFlatPoints,
	type FlatPoint,
	type PlayedBar
} from './sync';
import { afterRepeat, type Training } from './trainer';

export type Score = alphaTab.model.Score;
export type Beat = alphaTab.model.Beat;
type Note = alphaTab.model.Note;

/** Where alphaTab loads its music font from (copied there by its Vite plugin). */
export const FONT_DIRECTORY = '/font/';

/** The room around the notation, sideways and above and below: it runs nearly edge to edge. */
const NOTATION_PADDING = [20, 16];

/**
 * How long typing in the editor must pause before the edited song's MIDI is
 * made (about 0.1 s of work for a long song, several times that on a phone):
 * longer than the time between two keys of steady typing.
 */
const MIDI_PAUSE = 300;

/** How long a note by itself (`preview`) is given to sound: its MIDI, and the time until that starts. */
const PREVIEW_TIME = PREVIEW_SECONDS * 1000 + 250;

export interface PlayerStatus {
	/** The notation: loading (file or first render), ready, or failed. */
	phase: 'loading' | 'ready' | 'error';
	/** The synthesizer: loading (SoundFont, MIDI), ready to play, or failed. */
	audio: 'loading' | 'ready' | 'error';
	/** The song's MIDI: as the score is, or waiting for typing in the editor to pause (`renewMidi`). */
	midi: 'current' | 'waiting';
	/** SoundFont download progress: 1 once it is over, and only the decoding is left. */
	soundFont: number;
	/** What went wrong, for the page to show; null when nothing has. */
	error: string | null;
	/** Why the sounds could not be fetched (`retrySounds` asks for them again); null when they were. */
	soundsError: string | null;
	playback: 'stopped' | 'playing' | 'paused';
	/** Playback position and length in milliseconds, at the current speed. */
	time: number;
	endTime: number;
	/** The bar under the cursor, from 0. */
	bar: number;
	barCount: number;
	/** The tempo the file writes at the cursor, in beats a minute; 0 until a score is loaded. */
	tempo: number;
	/** Increases after every finished render, so a redraw can be awaited. */
	renderCount: number;
	/** Real audio's position in milliseconds and its playback rate (0 and 1 with the synth). */
	mediaTime: number;
	mediaRate: number;
}

/** A source the player can play. */
export interface SourceOption {
	key: SourceKey;
	label: string;
	kind: 'synth' | 'builtin' | AudioKind;
	/** The attached source; null for the synth and the file's own audio. */
	audio: AudioSource | null;
}

const SYNTH: SourceOption = { key: 'synth', label: 'Synth', kind: 'synth', audio: null };
const BUILTIN: SourceOption = {
	key: 'builtin',
	label: 'Audio in the file',
	kind: 'builtin',
	audio: null
};

/** How often real audio's position is handed to alphaTab while it plays. */
const POSITION_INTERVAL = 50;

export interface TrackInfo {
	index: number;
	name: string;
	isPercussion: boolean;
	/** Its instrument and capo: "Drums", "Overdriven Guitar, capo 2". */
	detail: string;
	/** The open strings as MIDI notes from the lowest; empty without strings. */
	tuning: number[];
	/** The sound its name or tuning asks for in place of its program's own (realism.ts `usualSound`), if any. */
	sound: TrackSound | null;
}

export interface Rect {
	x: number;
	y: number;
	w: number;
	h: number;
}

/** What the mixer is set to for a track, of the score now or gone from it. */
interface MixEntry {
	/** As `keyOf` names it, */
	key: string;
	/** and itself, for as long as its score is the one loaded. */
	track: alphaTab.model.Track | null;
	/** Where it is among them all. */
	place: number;
	mix: TrackMix;
}

const DEFAULT_MIX: TrackMix = { volume: 100, mute: false, solo: false };
const isDefault = ({ volume, mute, solo }: TrackMix) =>
	volume === DEFAULT_MIX.volume && !mute && !solo;

export interface PlayerOptions {
	/** The element alphaTab draws into. */
	element: HTMLElement;
	/** The scrolling element around it, scrolled to keep the cursor's line in view. */
	viewport: HTMLElement;
	/** The remembered per-tab state and global preferences to start from. */
	state: TabState;
	preferences: PlayerPreferences;
	/** The theme's colours to draw with, and the text font's family list (see paper.ts). */
	paper: PaperColours;
	font: string;
	/** Called with every change to remember; debounce in the caller (see persist.ts). */
	saveState: (patch: Partial<TabState>) => void;
	savePreferences: (patch: Partial<PlayerPreferences>) => void;
	/** Audio attached to the tab. */
	audio: AudioSource[];
	/** Where an attached file is served. */
	audioHref: (audio: AudioSource) => string;
	/** Makes the Media for an attached YouTube video (loaded only when one is chosen). */
	youtube: (videoId: string, events: MediaEvents) => Media;
	/** Saves an attached source's sync points; null where nothing is saved. */
	saveSync: ((audioId: number, sync: SyncPoint[]) => void) | null;
	/** The bar to open at (0-based), in place of the first remembered bar to loop. */
	startBar?: number;
	/** The song played to its end: not a loop, not a selection of bars. */
	onended?: () => void;
}

const isPercussion = (track: alphaTab.model.Track) =>
	track.staves.some((staff) => staff.isPercussion);

/** What a track's remembered settings find it by (state.ts). */
const keyOf = (track: alphaTab.model.Track) =>
	trackKey(track.name, isPercussion(track) ? 'kit' : track.playbackInfo.program);

/** A fretted track's open strings from the lowest (alphaTab lists them from the highest). */
function trackTuning(track: alphaTab.model.Track): number[] {
	const staff = track.staves[0];
	return isPercussion(track) || !staff || !hasTablature(staff) ? [] : [...staff.tuning].reverse();
}

/** What the track picker calls the sounds that no program names. */
const SOUND_NAMES: Record<TrackSound, string> = {
	twelve: '12-string guitar',
	unison: 'Mandolin',
	ukulele: 'Ukulele',
	standard: 'Standard kit',
	jazz: 'Jazz kit',
	brush: 'Brush kit'
};

/** What the track picker says beside a track's name: the instrument it starts as, and its capo. */
function trackDetail(track: alphaTab.model.Track, sound: TrackSound | null): string {
	const program = openingProgram(track);
	const instrument =
		sound && (isKit(sound) || soundsOf(program, SOUNDS).includes(sound))
			? SOUND_NAMES[sound]
			: instrumentName(program, isPercussion(track), track.name);
	const capo = track.staves[0]?.capo;
	return capo ? `${instrument}, capo ${capo}` : instrument;
}

/** The shown track, as alphaTab's tick lookup takes it. */
function trackLookup(index: number): Set<number> {
	return new Set([index]);
}

/** Reads a tab file the way the server did: alphaTex by its parser, the rest by signature. */
export function parseScore(bytes: Uint8Array, format: ScoreFormat, settings: alphaTab.Settings) {
	const score =
		format === 'alphatex'
			? alphaTab.importer.ScoreLoader.loadAlphaTex(decodeText(bytes), settings)
			: alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes, settings);
	leaveDrumChannel(score);
	return score;
}

/**
 * Has alphaTab leave out what it hears of a drawing once a newer one is on its
 * way. It reads where the bars and beats were put into the score as that is by
 * then: edited faster than it is drawn, it may have lost some of them. The
 * newest drawing is always heard of last. This reaches into alphaTab's worker
 * renderer; one without a worker draws at once.
 */
function dropOldDrawings(api: alphaTab.AlphaTabApi): void {
	interface WorkerRenderer {
		_lastScoreId: number;
		_handleWorkerMessage?: (event: MessageEvent<{ scoreId?: number }>) => void;
	}
	const { instance } = (api as unknown as { _renderer: { instance: WorkerRenderer } })._renderer;
	const handle = instance._handleWorkerMessage;
	if (!handle) return;
	instance._handleWorkerMessage = (event) => {
		if ((event.data.scoreId ?? Infinity) >= instance._lastScoreId) handle.call(instance, event);
	};
}

export class TabPlayer {
	/** The alphaTab API. Plain, not reactive. */
	readonly api: alphaTab.AlphaTabApi;

	status = $state<PlayerStatus>({
		phase: 'loading',
		audio: 'loading',
		midi: 'current',
		soundFont: 0,
		error: null,
		soundsError: null,
		playback: 'stopped',
		time: 0,
		endTime: 0,
		bar: 0,
		barCount: 0,
		tempo: 0,
		renderCount: 0,
		mediaTime: 0,
		mediaRate: 1
	});
	/** Remembered per tab. `state.track` is the track chosen; `shown` the one drawn. */
	state = $state<TabState>({ ...DEFAULT_TAB_STATE });
	/** The track drawn: the chosen one, or while auto-switch stands in for it, another. */
	shown = $state(0);
	/**
	 * Play was asked for (by the reader, or the page for a playlist's next song)
	 * before the sounds were there: it starts by itself once they are (`#start`).
	 */
	starting = $state(false);
	/**
	 * Whether the notation scrolls with the cursor during playback. Off from
	 * the moment the reader scrolls by hand until Play or a jump of the cursor.
	 */
	followsScroll = $state(true);
	/** Remembered for every tab. */
	preferences = $state<PlayerPreferences>({ ...DEFAULT_PREFERENCES });
	tracks = $state.raw<TrackInfo[]>([]);
	mixer = $state<TrackMix[]>([]);
	/** The song's sections, as its file marks them; empty when it marks none. */
	sections = $state.raw<Section[]>([]);
	/** The selected bars, which playback is limited to; null for the whole song. */
	selection = $state.raw<BarRange | null>(null);
	/** Whether playback repeats the selection (or the song without one). */
	looping = $state(false);
	/** The speed trainer while it is on ("Speed up while looping", `train`); null while off. */
	training = $state.raw<Training | null>(null);
	/** Where to draw the selection (or the bars being dragged over), relative to the element. */
	selectionRects = $state.raw<Rect[]>([]);
	/** What can play: the synth, the file's own audio if it has some, and the attached sources. */
	sources = $state.raw<SourceOption[]>([SYNTH]);
	/** What plays now (`state.source` is what was chosen). */
	source = $state<SourceKey>('synth');
	/** While set (the editor is open) the synth plays, whatever was chosen. */
	synthOnly = $state(false);
	/** Why the chosen source is not playing, for the page to show; null when it is. */
	sourceNotice = $state<string | null>(null);
	/** Speeds in percent that the playing media offers; null when any speed works. */
	speeds = $state.raw<number[] | null>(null);
	/** The bars in playing order, repeats included (for the sync editor). */
	played = $state.raw<PlayedBar[]>([]);
	/** Detected chord names to draw above the shown track ("Detect chords"); empty while off or the editor is open. */
	chordLabels = $state.raw<ChordLabel[]>([]);
	/** The rhythm row and the words to draw over the notation as last drawn. */
	overlay = $state.raw<Overlay>(NO_OVERLAY);
	/** Where the pitch button goes on the notation as last drawn; null until it is. */
	pitchPlace = $state.raw<PitchPlace | null>(null);

	#options: PlayerOptions;
	#unsubscribe: (() => void)[] = [];
	#trackLookup = trackLookup(0);
	/** The tracks `mixer` was last read for, in its order. */
	#mixed: alphaTab.model.Track[] = [];
	/**
	 * The tracks `mixer` is for, as `keyOf` names them: null for a list saved
	 * before these were kept, which goes by index.
	 */
	#listed: string[] | null = null;
	/**
	 * The mixer's settings for tracks that are not in the score now, each with
	 * its place among all of them: an undo or the saved revision brings a
	 * deleted track back, a draft the ones added in it.
	 */
	#gone: MixEntry[] = [];
	/** The press on the notation; `note` sounds when it ends as a click. */
	#drag: { beat: Beat; bar: number; range: BarRange | null; note?: Note } | null = null;
	#audio: AudioSource[] = [];
	/** The audio bytes the loaded file carries (Guitar Pro 8), if any. */
	#builtinAudio: Uint8Array | null = null;
	/** The loaded file's own sync points, put back whenever an attached source stops playing. */
	#fileSync: FlatPoint[] = [];
	/** The real audio playing, and whether it is ready; alphaTab's player and whether it is. */
	#media: Media | null = null;
	#mediaReady = false;
	#mediaUrl: string | null = null;
	#playerReady = false;
	/** Hands the synthesizer the files of the sounds the song needs. */
	#sounds: SoundLoader;
	/** Those files, the ones every song loads first. */
	#soundFiles: string[] = [...EVERY_SONG];
	#ticker: ReturnType<typeof setInterval> | null = null;
	/** Set while alphaTab must leave the playing media alone (new sync points mid-play). */
	#holdMedia = false;
	/** The source that failed to play; the synth stands in until another is chosen. */
	#failed: SourceKey | null = null;
	/** The cursor to restore once a new source is ready. */
	#resumeTick: number | null = null;
	/**
	 * The cursor put back after alphaTab was told other bars (`moveLoopEnd`) or
	 * given new MIDI (`#reloadMidi`). Until alphaTab says it is there, it
	 * reports the first of those bars, or the start.
	 */
	#putBackTick: number | null = null;
	/** Where the song plays, for a pause to stay there (`#stay`). */
	#playingTick = 0;
	/** An edited song's MIDI, made once typing pauses (`renewMidi`), */
	#edited = new Postponed(() => this.#reloadMidi(), MIDI_PAUSE);
	/** and the beat the cursor goes to then: the one asked for last (the editor's caret). */
	#waitingBeat: Beat | null = null;
	/** When the note last sounded by itself (`preview`) is over, by `performance.now()`. */
	#previewOver = 0;
	/** A note that sounds once the synthesizer has its samples. */
	#waitingNote: Note | null = null;
	/** What the synthesizer has the samples of (preview.ts `samplesOf`). */
	#samples: ReadonlySet<string> | null = null;
	/** The bars, in ticks, that alphaTab was told to play since it was last handed MIDI (`#applyRange`). */
	#toldRange: { startTick: number; endTick: number } | null = null;
	/** The colours alphaTab draws with. */
	#paper: PaperColours;
	/** The score's detected chords, worked out when first shown after a load or an edit. */
	#detected: ChordMark[] | null = null;
	/** Auto-switch's track for each bar, worked out when first needed for the chosen track. */
	#plan: number[] | null = null;
	/** Scrolls the notation to the cursor. */
	#scroll: NotationScroll;
	/** The mixer as the synthesizer was told it. */
	#channels = new ChannelMix();
	/** While set (the editor is open), the chosen track stays drawn. */
	#holdTrack = false;
	/** Set by `load` until the song's MIDI is there: the cursor has yet to go to the remembered bars. */
	#opened = false;
	/** The bar the song opens at, until it is drawn and the cursor is there, whichever comes first. */
	#openAt: number | null = null;
	/** Set by `destroy`: a file or a choice that comes later (the page was left) does nothing. */
	#destroyed = false;
	/** Measures what the page draws over the notation (see `#textWidth`). */
	#ruler: CanvasRenderingContext2D | null = null;
	/** The room left under a tab staff for its rhythm row (`#leaveRoom`), at 100% zoom. */
	#room = 0;
	/** alphaTab's own room under a line of the notation, and under the last one. */
	#linePadding: { between: number; last: number };

	constructor(options: PlayerOptions) {
		this.#options = options;
		this.state = { ...options.state };
		this.preferences = { ...options.preferences };
		// What the tab was left with: its mixer, its bars to play and whether they repeat.
		this.mixer = (this.state.mixer ?? []).map((mix) => ({ ...mix }));
		this.#listed = this.state.tracks ?? null;
		this.selection = this.state.loop ? { ...this.state.loop } : null;
		this.looping = this.state.looping ?? false;
		this.#audio = options.audio;
		this.sources = this.#sourceOptions();
		this.#paper = options.paper;
		const { element, viewport } = options;
		const initial = this.#targetSource();

		const settings = new alphaTab.Settings();
		settings.fillFromJson({
			core: { fontDirectory: FONT_DIRECTORY, logLevel: alphaTab.LogLevel.Warning },
			notation: {
				// The page draws the rhythm under a tab staff itself (rhythm.ts).
				rhythmMode: alphaTab.TabRhythmMode.Hidden,
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- alphaTab's settings, not state
				elements: new Map(HIDDEN_ELEMENTS.map((hidden) => [hidden, false]))
			},
			display: {
				layoutMode: this.#layoutMode(this.preferences.layout),
				scale: this.preferences.zoom / 100,
				padding: NOTATION_PADDING,
				firstNotationStaffPaddingTop: this.#chordRoom()
			},
			player: {
				playerMode:
					initial === 'synth'
						? alphaTab.PlayerMode.EnabledSynthesizer
						: alphaTab.PlayerMode.EnabledExternalMedia,
				// No SoundFont of alphaTab's own loading: `#sounds` hands over the song's.
				scrollElement: viewport,
				// `#scroll` scrolls to the cursor.
				scrollMode: alphaTab.ScrollMode.Off,
				// Clicks and drags are handled here: clicks seek, drags select whole bars.
				enableSeekToClick: false,
				enablePlaybackRangeSelection: false
			}
		});
		applyPaperColours(settings.display.resources, options.paper);
		applyLettering(settings.display.resources, options.font);
		this.#linePadding = {
			between: settings.display.systemPaddingBottom,
			last: settings.display.lastSystemPaddingBottom
		};
		this.api = new alphaTab.AlphaTabApi(element, settings);
		dropOldDrawings(this.api);
		const scale = () => this.api.settings.display.scale;
		this.api.customCursorHandler = cursorHandler(scale);
		this.#scroll = new NotationScroll({
			viewport,
			scale,
			horizontal: () => this.preferences.layout === 'horizontal',
			follows: () => this.followsScroll && this.status.playback === 'playing'
		});
		this.api.customScrollHandler = this.#scroll;
		this.#unsubscribe.push(watchLabels(element));
		const api = this.api;
		const on = <T>(emitter: alphaTab.IEventEmitterOfT<T>, handler: (value: T) => void) =>
			this.#unsubscribe.push(emitter.on(handler));
		const onEvent = (emitter: alphaTab.IEventEmitter, handler: () => void) =>
			this.#unsubscribe.push(emitter.on(handler));

		this.#sounds = new SoundLoader({
			fetch: fetchBytes,
			load: (bytes, append) => api.loadSoundFont(bytes, append),
			progress: (fraction) => (this.status.soundFont = fraction),
			failed: (error) => {
				this.starting = false;
				this.status.audio = 'error';
				this.status.soundsError = error.message;
			}
		});
		onEvent(api.soundFontLoaded, () => this.#sounds.loaded());
		// After each file the synthesizer loads, and after each song.
		onEvent(api.playerReady, () => {
			this.#playerReady = true;
			if (this.source !== 'synth') {
				this.#connect();
				return;
			}
			if (!this.#sounds.complete) return;
			this.status.audio = 'ready';
			this.status.soundFont = 1;
			this.#applyPlayback();
			this.#resume();
			this.#start();
			if (this.#waitingNote) this.preview(this.#waitingNote);
		});
		// Technique sounds and ringing strings (realism.ts), before the synthesizer gets the MIDI.
		on(api.midiLoad, (midi) => {
			// The synthesizer forgets its playback range with the MIDI before.
			this.#toldRange = null;
			if (api.score && api.tickCache)
				rewriteMidi(midi, api.score, api.tickCache, SOUNDS, this.trackSounds);
			this.#samples = samplesOf(midi);
			this.#soundFiles = soundFilesFor(programsOf(midi), kitsOf(midi));
			if (this.source === 'synth') this.#loadSounds();
		});
		on(api.midiLoaded, () => {
			this.played = this.#readPlayed();
			const opened = this.#opened;
			this.#opened = false;
			const asked = opened ? this.#options.startBar : undefined;
			const startBar = asked !== undefined && asked < this.status.barCount ? asked : undefined;
			// A link to a bar outside the remembered bars drops them, as a click there
			// does: before alphaTab is told the bars, which moves the cursor to them.
			if (startBar !== undefined && this.selection && !containsBar(this.selection, startBar))
				this.select(null);
			this.#applyMix();
			// A tab opened at a bar, or with bars to play, starts there.
			if (opened) {
				const bar = startBar ?? this.selection?.start;
				const tick = bar ? this.#rangeTicks({ start: bar, end: bar }).startTick : 0;
				if (tick > 0 && this.status.audio === 'ready') this.#seekTick(tick);
				else if (tick > 0) this.#resumeTick = tick;
			}
			// The new MIDI took the sync points the score had; now the bar order is
			// known, the attached source's can be checked against it.
			if (this.#attached()) queueMicrotask(() => this.#refreshSync());
		});
		on(api.playerStateChanged, (event) => {
			const playing = event.state === alphaTab.synth.PlayerState.Playing;
			if (playing && this.status.audio === 'ready') this.starting = false;
			// Play follows the cursor again, wherever the reader had scrolled to.
			if (playing && this.status.playback !== 'playing') {
				this.followsScroll = true;
				this.#revealCursor();
				this.#playingTick = api.tickPosition;
			}
			const paused = !playing && !event.stopped && this.status.playback === 'playing';
			// Over, the song goes back to its first bar to play; the editor stays at its caret.
			const over = event.stopped && this.status.playback === 'playing';
			if (over && this.followsScroll && !this.#holdTrack) {
				this.#revealBar(this.selection?.start ?? 0);
			}
			this.status.playback = playing ? 'playing' : event.stopped ? 'stopped' : 'paused';
			if (paused) this.#stay();
			this.#follow();
		});
		onEvent(api.playerFinished, () => {
			// alphaTab says so at the end of every pass of a loop and of selected bars too.
			if (!this.looping && !this.selection) this.#options.onended?.();
			else this.#repeated();
		});
		on(api.playerPositionChanged, (event) => {
			// Any news but the jump to the first selected bar or, with new MIDI, to the
			// start: the cursor has been put back.
			const jumps = [0, this.#toldRange?.startTick ?? 0];
			if (!event.isSeek || !jumps.some((tick) => Math.abs(event.currentTick - tick) <= 1))
				this.#putBackTick = null;
			if (api.playerState === alphaTab.synth.PlayerState.Playing)
				this.#playingTick = event.currentTick;
			this.status.time = Math.round(event.currentTime);
			this.status.endTime = Math.round(event.endTime);
			// At the song's end, where it waits for its echo, the last bar is still the one
			// playing; at the end of the selected bars, which a loop overshoots a little, too.
			const end = Math.min(event.endTick, this.#toldRange?.endTick ?? Infinity);
			const tick = Math.min(event.currentTick, end - 1);
			this.status.bar = this.#barAt(tick);
			this.status.tempo = this.#tempoAt(tick);
			this.#follow();
		});
		onEvent(api.postRenderFinished, () => {
			// Without a song (it is still loading, or could not be) a resize draws nothing.
			if (!api.score) return;
			this.status.phase = 'ready';
			this.status.renderCount++;
			this.#drawSelection();
			this.#drawChords();
			this.#drawOverlay();
			// Drawn anew (another zoom, track or width), the cursor may be anywhere. An
			// edit leaves the notation where it is.
			if (this.#openAt !== null) this.#revealBar(this.#openAt);
			else if (this.followsScroll && !this.#holdTrack) this.#revealCursor();
			if (!this.#opened) this.#openAt = null;
			this.#start();
		});
		on(api.error, (error) => {
			this.starting = false;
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
			this.renewMidi();
			if (this.status.audio === 'ready') this.api.play();
			// Once the sounds are there, as Play does; asked again it would not.
			else if (!this.starting) this.playPause();
		};
		window.addEventListener('mouseup', release);
		element.addEventListener('dblclick', doubleClick);
		this.#unsubscribe.push(
			() => window.removeEventListener('mouseup', release),
			() => element.removeEventListener('dblclick', doubleClick)
		);
		this.#listenToTouch(element, doubleClick);
		const away = () => this.lookAway();
		viewport.addEventListener('wheel', away, { passive: true });
		viewport.addEventListener('touchmove', away, { passive: true });
		// A press on the scrollbar is one on the viewport itself, not on what is in it.
		const pressed = (event: PointerEvent) => {
			if (event.target === viewport) this.lookAway();
		};
		viewport.addEventListener('pointerdown', pressed);
		this.#unsubscribe.push(
			() => viewport.removeEventListener('wheel', away),
			() => viewport.removeEventListener('touchmove', away),
			() => viewport.removeEventListener('pointerdown', pressed)
		);

		this.source = initial;
		if (initial !== 'synth') this.#openMedia(initial);
		// Ahead of the song: every song needs the first file.
		else this.#loadSounds();
	}

	/** The loaded score; null until `load`. */
	get score(): Score | null {
		return this.api.score;
	}

	/** The files of the sounds the loaded score needs (sound-files.ts), those every song loads first. */
	get soundFiles(): string[] {
		return this.#soundFiles;
	}

	/** Asks for the sounds again, when they could not be fetched. */
	retrySounds(): void {
		if (this.status.soundsError !== null && this.onSynth) this.#loadSounds();
	}

	/** The tracks that play another sound than their program's, by index (realism.ts). */
	get trackSounds(): TrackSounds {
		return Object.fromEntries(this.tracks.map((track) => [track.index, track.sound]));
	}

	/** Parses the file and draws the remembered track; a file alphaTab cannot read becomes an error. */
	load(bytes: Uint8Array, format: ScoreFormat): void {
		if (this.#destroyed) return;
		let score: Score;
		try {
			score = parseScore(bytes, format, this.api.settings);
		} catch {
			this.fail('alphaTab could not read this file.');
			return;
		}
		// Another song: the MIDI of the edits before it is not needed any more.
		this.#edited.cancel();
		this.#waitingBeat = null;
		this.#waitingNote = null;
		this.status.midi = 'current';
		this.#fileSync = score.exportFlatSyncPoints();
		const builtin = score.backingTrack?.rawAudioFile ?? null;
		if ((builtin === null) !== (this.#builtinAudio === null)) {
			this.#builtinAudio = builtin;
			this.sources = this.#sourceOptions();
		}
		this.#builtinAudio = builtin;
		this.#switch();
		if (this.#attached()) score.applyFlatSyncPoints(this.#attachedSync());
		this.#readScore(score);
		// Bars remembered for a longer file than this one are none.
		if (this.selection && this.selection.end >= this.status.barCount) {
			this.selection = null;
			this.training = null;
		}
		this.#opened = true;
		const asked = this.#options.startBar;
		this.#openAt =
			asked !== undefined && asked < this.status.barCount ? asked : (this.selection?.start ?? null);
		applyNotation(score, this.state.notation);
		if (!this.#holdTrack) this.#narrowBars(score);
		this.shown = this.state.track;
		this.#leaveRoom(score);
		this.api.renderScore(score, [this.state.track]);
	}

	/** Shows a loading failure instead of the notation. */
	fail(message: string): void {
		this.starting = false;
		this.status.phase = 'error';
		this.status.error = message;
	}

	/**
	 * Redraws after the score was changed in place and regenerates the audio;
	 * the mixer, pitch and selection are applied again once the audio is ready,
	 * and the cursor stays where it is. While the editor is open (`holdTrack`)
	 * the audio waits until typing pauses or something needs it (`renewMidi`);
	 * an edit during playback stops it at once.
	 * `hints` lets alphaTab redraw only from the first changed bar. After tracks
	 * were added, removed or changed, or a track that is not shown was, `track`
	 * is the one to show: the whole score is drawn again and each track keeps
	 * its own mixer settings.
	 */
	refresh(hints?: alphaTab.rendering.RenderHints, track?: number): void {
		const score = this.score;
		if (!score) return;
		this.#waitingBeat = null;
		this.#waitingNote = null;
		const shown = this.api.tracks[0] ?? null;
		this.#readScore(score);
		if (track !== undefined && score.tracks[track] && track !== this.state.track) {
			this.state.track = track;
			this.#trackLookup = trackLookup(track);
			this.#options.saveState({ track });
		}
		if (this.selection && this.selection.end >= this.status.barCount) this.select(null);
		applyNotation(score, this.state.notation);
		if (!this.#holdTrack) this.#narrowBars(score);
		const target = score.tracks[this.state.track];
		this.shown = this.state.track;
		this.#leaveRoom(score);
		if (track !== undefined || target !== shown) this.api.renderTracks([target]);
		else this.api.render(hints);
		if (this.#holdTrack && this.status.playback !== 'playing' && !this.starting) {
			this.#postponeMidi();
		} else this.#reloadMidi();
	}

	/** Has the song's MIDI made once typing pauses, and not before a note sounding by itself is over. */
	#postponeMidi(): void {
		this.status.midi = 'waiting';
		this.#edited.ask(this.#previewOver - performance.now());
	}

	/**
	 * Makes the MIDI of the song as edited now, if it still waits for typing to
	 * pause; says whether it did. Whatever plays, seeks, loops or exports calls
	 * this first: until then alphaTab's player and its ticks are of the song
	 * before the last edits.
	 */
	renewMidi(): boolean {
		return this.#edited.now();
	}

	destroy(): void {
		this.#destroyed = true;
		this.#edited.cancel();
		for (const unsubscribe of this.#unsubscribe) unsubscribe();
		this.#unsubscribe = [];
		this.#closeMedia();
		this.api.destroy();
	}

	// Transport

	/**
	 * Plays or pauses. Before the sounds are there it only takes note, and plays
	 * once they are; asked again until then, it does not.
	 */
	playPause(): void {
		// An edited song stands still, so with its MIDI only now made this is Play.
		const edited = this.renewMidi();
		const { audio, phase } = this.status;
		if (this.starting) {
			this.starting = false;
			// Already told to play, the synthesizer may be about to.
			if (audio === 'ready') this.api.pause();
		} else if (audio === 'ready' && !edited) {
			this.api.playPause();
		} else if (audio !== 'error' && phase !== 'error') {
			this.starting = true;
			// Safari lets a page sound only from within a key press or a click: this one.
			this.api.player?.output.activate();
			this.#start();
		}
	}

	/** Starts what was asked for, once the notation and the sounds are there. */
	#start(): void {
		if (!this.starting || this.status.phase !== 'ready') return;
		this.renewMidi();
		if (this.status.audio === 'ready') this.api.play();
	}

	/** Backspace: to the start of the selection, or of the song, in view. */
	toLoopStart(): void {
		this.renewMidi();
		this.#seekTick(this.selection ? this.#rangeTicks(this.selection).startTick : 0);
		this.#revealBar(this.selection?.start ?? 0);
	}

	/**
	 * Moves the cursor to a beat's start; after an edit, once the MIDI is made,
	 * which then waits for the caret to come to rest as well.
	 */
	seekToBeat(beat: Beat): void {
		if (this.status.midi === 'waiting') {
			this.#waitingBeat = beat;
			this.#postponeMidi();
			return;
		}
		const tick = this.api.tickCache?.getBeatStart(beat);
		if (tick !== undefined) this.#seekTick(tick);
	}

	/**
	 * Sounds one note as the song plays it (preview.ts), for the editor; nothing
	 * while the song plays, which goes on. The synthesizer plays it in place of
	 * the song and loses its place there when it is told to seek meanwhile: the
	 * song's MIDI counts as waiting to be made from here on, so that whatever
	 * plays or seeks gives it anew first.
	 */
	preview(note: Note): void {
		this.#waitingNote = null;
		const { player, settings } = this.api;
		const { audio, playback } = this.status;
		if (!player || !this.onSynth || audio !== 'ready') return;
		if (playback === 'playing' || this.starting) return;
		const midi = previewMidi(note, settings, SOUNDS, this.trackSounds, this.state.speed / 100);
		const silent = [...samplesOf(midi)].some((sample) => !this.#samples?.has(sample));
		// The synthesizer has the samples of the song before the edits: `playerReady` follows.
		if (silent && this.renewMidi()) {
			this.#waitingNote = note;
			return;
		}
		// Safari lets a page sound only from within a key press or a click: this one.
		player.output.activate();
		player.playOneTimeMidiFile(midi);
		this.#previewOver = performance.now() + PREVIEW_TIME;
		this.#postponeMidi();
	}

	/** The note under a press of the mouse sounds when that ends as a click (`#dragEnd`). */
	previewOnClick(note: Note): void {
		if (this.#drag) this.#drag.note = note;
	}

	/** Left/Right: the cursor to the previous or next beat of the shown track, through repeats as they play, in view. */
	moveCursor(direction: -1 | 1): void {
		this.renewMidi();
		const { tickCache, tickPosition } = this.api;
		const track = trackLookup(this.shown);
		const found = tickCache?.findBeat(track, tickPosition);
		const target =
			direction > 0
				? found?.nextBeat
				: found && found.start > 0 && tickCache?.findBeat(track, found.start - 1);
		if (!target) return;
		this.#seekTick(target.start);
		this.#revealCursor();
	}

	/** Up/Down: the cursor a line of the notation up or down, at the same place across. */
	moveLine(direction: -1 | 1): void {
		this.renewMidi();
		const lookup = this.api.boundsLookup;
		const found = this.api.tickCache?.findBeat(trackLookup(this.shown), this.api.tickPosition);
		if (!lookup || !found) return;
		const bar = found.beat.voice.bar.index;
		const bounds =
			lookup.findBeat(found.beat)?.visualBounds ?? lookup.findMasterBarByIndex(bar)?.visualBounds;
		if (!bounds) return;
		const lines = lookup.staffSystems.map((system) =>
			system.bars.map((each) => ({
				index: each.index,
				x: each.visualBounds.x,
				w: each.visualBounds.w
			}))
		);
		const target = lineStep(lines, bar, bounds.x + bounds.w / 2, direction);
		if (!target) return;
		const beat =
			lookup.findMasterBarByIndex(target.bar)?.findBeatAtPos(target.x) ??
			this.score?.tracks[this.shown]?.staves[0]?.bars[target.bar]?.voices[0]?.beats[0];
		if (!beat) return;
		this.seekToBeat(beat);
		this.#revealBar(target.bar);
	}

	/** The cursor to a bar's start, in view; bars selected elsewhere are dropped, as by a click there. */
	goToBar(bar: number): void {
		this.renewMidi();
		if (!this.api.tickCache) return;
		if (this.selection && !containsBar(this.selection, bar)) this.select(null);
		this.#seekTick(this.#rangeTicks({ start: bar, end: bar }).startTick);
		this.#revealBar(bar);
	}

	/** Selects bars and repeats them, from the first, in view. */
	loopBars(range: BarRange): void {
		this.select(range);
		if (!this.looping) this.setLooping(true);
		this.#revealBar(range.start);
	}

	/** Scrolls to a bar, or to a beat of one too wide to show, unless it is in view. */
	#revealBar(bar: number, beat?: Beat): void {
		const lookup = this.api.boundsLookup;
		const bounds = lookup?.findMasterBarByIndex(bar);
		if (bounds) this.#scroll.reveal(bounds, (beat && lookup?.findBeat(beat)) ?? undefined);
	}

	#revealCursor(): void {
		// Waiting at the song's end, the cursor is still in the last bar.
		const tick = this.#resumeTick ?? Math.min(this.api.tickPosition, this.api.endTick - 1);
		const found = this.api.tickCache?.findBeat(trackLookup(this.shown), tick);
		this.#revealBar(this.#barAt(tick), found?.beat);
	}

	/** Scrolls no further than it takes to show a rectangle of the notation (the editor's caret). */
	showRect({ x, y, w, h }: Rect): void {
		const { element, viewport } = this.#options;
		const [notation, view] = [element.getBoundingClientRect(), viewport.getBoundingClientRect()];
		const nearest = (start: number, size: number, scroll: number, room: number) =>
			Math.min(start, Math.max(scroll, start + size - room));
		const left = notation.left - view.left + viewport.scrollLeft + x;
		const top = notation.top - view.top + viewport.scrollTop + y;
		viewport.scrollLeft = nearest(left, w, viewport.scrollLeft, viewport.clientWidth);
		viewport.scrollTop = nearest(top, h, viewport.scrollTop, viewport.clientHeight);
	}

	// Tracks and mixer

	/** Shows one track; the others keep playing, none of them solo any more. */
	showTrack(index: number): void {
		const score = this.score;
		if (!score || !score.tracks[index]) return;
		for (const [other, mix] of this.mixer.entries()) {
			if (other !== index && mix.solo) this.setSolo(other, false);
		}
		if (index === this.state.track) {
			// Picking the chosen track while another stands in for it draws it again.
			if (index !== this.shown) this.#draw(index);
			return;
		}
		this.state.track = index;
		this.#trackLookup = trackLookup(index);
		this.#plan = null;
		this.#options.saveState({ track: index });
		this.#draw(index);
	}

	/** Auto-switch: while the chosen track rests during playback, another of its family shows. */
	setAutoSwitch(on: boolean): void {
		if (on === this.preferences.autoSwitch) return;
		this.preferences.autoSwitch = on;
		this.#options.savePreferences({ autoSwitch: on });
		this.#follow();
	}

	/**
	 * While on (the tab editor is open), the chosen track stays drawn whatever
	 * plays, and bars without notes keep their full width: there is room to
	 * enter notes, and the score is as the file has it while it is edited.
	 */
	holdTrack(on: boolean): void {
		if (on === this.#holdTrack) return;
		if (!on) this.renewMidi();
		this.#holdTrack = on;
		const score = this.score;
		if (score) {
			if (on) widenBars(score);
			else this.#narrowBars(score);
			this.api.render();
		}
		this.#follow();
	}

	setTrackVolume(index: number, percent: number): void {
		const mix = this.mixer[index];
		const track = this.score?.tracks[index];
		if (!mix || !track) return;
		mix.volume = clampWhole(percent, VOLUME_LIMITS);
		this.#mix(track, { volume: mix.volume });
		this.#saveMixer();
	}

	setMute(index: number, mute: boolean): void {
		const mix = this.mixer[index];
		const track = this.score?.tracks[index];
		if (!mix || !track) return;
		mix.mute = mute;
		this.#mix(track, { mute });
		this.#saveMixer();
	}

	setSolo(index: number, solo: boolean): void {
		const mix = this.mixer[index];
		const track = this.score?.tracks[index];
		if (!mix || !track) return;
		mix.solo = solo;
		this.#mix(track, { solo });
		this.#saveMixer();
	}

	/** The mixer's settings with the tracks they are for (`keys`), those of tracks that are gone among them. */
	#mixEntries(keys: readonly string[]): MixEntry[] {
		const entries = keys.map((key, place): MixEntry => ({
			key,
			place,
			track: this.#mixed[place] ?? null,
			mix: this.mixer[place] ?? DEFAULT_MIX
		}));
		for (const gone of this.#gone) entries.splice(gone.place, 0, gone);
		return entries;
	}

	/** Saves the mixer with the tracks it is for: the saved lists are never for different tracks. */
	#saveMixer(): void {
		const entries = this.#mixEntries(this.#mixed.map(keyOf));
		const patch: Partial<TabState> = {
			tracks: entries.map(({ key }) => key),
			mixer: entries.map(({ mix }) => ({ ...mix }))
		};
		Object.assign(this.state, patch);
		this.#options.saveState(patch);
	}

	// Speed, pitch, clicks, volume

	/** The speed in percent, as near as the playing media offers (YouTube has a few rates). */
	setSpeed(percent: number): void {
		// Chosen by hand; the trainer, which sets it too, puts itself back.
		this.training = null;
		// Told its speed, the synthesizer seeks.
		this.renewMidi();
		this.state.speed = this.#snapSpeed(clampWhole(percent, SPEED_LIMITS));
		this.api.playbackSpeed = this.state.speed / 100;
		this.#options.saveState({ speed: this.state.speed });
	}

	/** Whether the speed trainer can run: bars that repeat, and media that plays any speed. */
	get trainable(): boolean {
		return this.looping && this.selection !== null && this.speeds === null;
	}

	/** Turns the speed trainer (trainer.ts) on, from its start speed, or off. */
	train(on: boolean): void {
		this.training = null;
		if (!on || !this.trainable) return;
		this.setSpeed(this.preferences.trainer.start);
		this.training = { speed: this.state.speed, repeats: 0 };
	}

	/** The speed trainer's numbers; while it is on, they count from the next repeat. */
	setTrainer(patch: Partial<TrainerSettings>): void {
		const trainer = { ...this.preferences.trainer };
		for (const name of Object.keys(patch) as (keyof TrainerSettings)[]) {
			trainer[name] = clampWhole(patch[name] ?? trainer[name], TRAINER_LIMITS[name]);
		}
		this.preferences.trainer = trainer;
		this.#options.savePreferences({ trainer: { ...trainer } });
	}

	/** The loop came round. */
	#repeated(): void {
		if (!this.training) return;
		const next = afterRepeat(this.training, this.preferences.trainer);
		if (next.speed !== this.state.speed) this.setSpeed(next.speed);
		this.training = next;
	}

	/** The chords view's capo: its chords are named as the shapes played above that fret. */
	setChordsCapo(fret: number): void {
		const capo = clampWhole(fret, CHORDS_CAPO_LIMITS);
		this.state.chordsCapo = capo;
		this.#options.saveState({ chordsCapo: capo });
	}

	/**
	 * The reader scrolled by hand (the notation, or the chords view over it):
	 * while the tab plays they want to look elsewhere, so nothing scrolls back
	 * to the cursor until Play or a jump.
	 */
	lookAway(): void {
		if (this.status.playback === 'playing') this.followsScroll = false;
	}

	setPitch(semitones: number): void {
		this.state.pitch = clampWhole(semitones, PITCH_LIMITS);
		this.#applyPitch();
		this.#options.saveState({ pitch: this.state.pitch });
	}

	/** Metronome and count-in are the synthesizer's: with real audio they wait for it. */
	setMetronome(on: boolean): void {
		this.preferences.metronome = on;
		this.#applyClicks();
		this.#options.savePreferences({ metronome: on });
	}

	setCountIn(on: boolean): void {
		this.preferences.countIn = on;
		this.#applyClicks();
		this.#options.savePreferences({ countIn: on });
	}

	/** How loud the metronome and the count-in click. */
	setClickVolume(percent: number): void {
		this.preferences.clickVolume = clampWhole(percent, VOLUME_LIMITS);
		this.#applyClicks();
		this.#options.savePreferences({ clickVolume: this.preferences.clickVolume });
	}

	/** The clicks that are on, at their volume; none over real audio. */
	#applyClicks(): void {
		const volume = this.onSynth ? this.preferences.clickVolume / 100 : 0;
		this.api.metronomeVolume = this.preferences.metronome ? volume : 0;
		this.api.countInVolume = this.preferences.countIn ? volume : 0;
	}

	/** The synthesizer's volume (the mixer's master). */
	setMasterVolume(percent: number): void {
		this.preferences.masterVolume = clampWhole(percent, VOLUME_LIMITS);
		if (this.onSynth) this.api.masterVolume = this.preferences.masterVolume / 100;
		this.#options.savePreferences({ masterVolume: this.preferences.masterVolume });
	}

	/** The volume of real audio. */
	setAudioVolume(percent: number): void {
		this.preferences.audioVolume = clampWhole(percent, VOLUME_LIMITS);
		if (!this.onSynth) this.api.masterVolume = this.preferences.audioVolume / 100;
		this.#options.savePreferences({ audioVolume: this.preferences.audioVolume });
	}

	// Sources

	/** Whether the synthesizer plays (the mixer, pitch, metronome and count-in apply). */
	get onSynth(): boolean {
		return this.source === 'synth';
	}

	/** The attached source playing, whose sync points can be edited; null otherwise. */
	get syncSource(): AudioSource | null {
		const source = this.source;
		return this.sources.find((option) => option.key === source)?.audio ?? null;
	}

	/** Chooses what plays, and remembers it. A source that failed gets another try. */
	setSource(key: SourceKey): void {
		if (!this.sources.some((option) => option.key === key)) return;
		this.sourceNotice = null;
		this.#failed = null;
		if (key !== this.state.source) {
			this.state.source = key;
			this.#options.saveState({ source: key });
		}
		this.#switch();
	}

	/** The page's list of attached sources changed (attached, renamed, removed). */
	setAudio(audio: AudioSource[], moved = false): void {
		// Sync points edited here are newer than the page's copy, which may predate
		// their save; unless the server moved them to another revision's bars.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- a lookup, not state
		const local = new Map(moved ? [] : this.#audio.map((entry) => [entry.id, entry.sync]));
		this.#audio = audio.map((entry) => ({ ...entry, sync: local.get(entry.id) ?? entry.sync }));
		this.sources = this.#sourceOptions();
		this.#switch();
	}

	/** While on (the editor is open), the synth plays; off, the chosen source again. */
	useSynthOnly(on: boolean): void {
		if (on === this.synthOnly) return;
		this.synthOnly = on;
		this.#switch();
	}

	/** Replaces the playing attached source's sync points: the cursor follows at once. */
	setSync(points: SyncPoint[]): void {
		const audio = this.syncSource;
		if (!audio) return;
		this.takeSync({ ...audio, sync: points });
		this.#options.saveSync?.(audio.id, points);
	}

	/** Shows an attached source as given, its sync points too, without saving them. */
	takeSync(audio: AudioSource): void {
		this.#audio = this.#audio.map((entry) => (entry.id === audio.id ? audio : entry));
		this.sources = this.#sourceOptions();
		this.#refreshSync();
	}

	/**
	 * "This bar starts now": the barline nearest the cursor starts at the audio's
	 * current time (`bar1`: bar 1 does). Points out of order with it go.
	 */
	markBar(bar1 = false): void {
		const audio = this.syncSource;
		const media = this.#media;
		if (!audio || !media || this.status.audio !== 'ready') return;
		const target = bar1 ? this.played[0] : nearestBarStart(this.played, this.api.tickPosition);
		if (!target) return;
		const point = { bar: target.bar, occurrence: target.occurrence, time: media.time };
		this.setSync(placePoint(audio.sync, point, this.played));
	}

	/**
	 * Runs `build` with the file's own sync points on the score, for exports
	 * that write them (Guitar Pro).
	 */
	withFileSyncPoints<T>(build: () => T): T {
		const score = this.score;
		if (!score || !this.#attached()) return build();
		const current = score.exportFlatSyncPoints();
		score.applyFlatSyncPoints(this.#fileSync);
		try {
			return build();
		} finally {
			score.applyFlatSyncPoints(current);
		}
	}

	// View

	setNotation(notation: Notation): void {
		if (notation === this.state.notation) return;
		this.state.notation = notation;
		this.#options.saveState({ notation });
		const score = this.score;
		if (!score) return;
		applyNotation(score, notation);
		this.#leaveRoom(score);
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
		if (this.score) this.#leaveRoom(this.score);
		this.#rerender();
	}

	setZoom(percent: number): void {
		const zoom = clampWhole(percent, ZOOM_LIMITS);
		if (zoom === this.preferences.zoom) return;
		this.preferences.zoom = zoom;
		this.#options.savePreferences({ zoom });
		this.api.settings.display.scale = zoom / 100;
		if (this.score) this.#leaveRoom(this.score);
		this.#rerender();
	}

	/** Redraws the notation in the theme's colours (when they changed). */
	paint(colours: PaperColours): void {
		if (sameColours(colours, this.#paper)) return;
		this.#paper = colours;
		applyPaperColours(this.api.settings.display.resources, colours);
		this.#rerender();
	}

	/** Detected chord names above the tab, on or off; the score and its exports never get them. */
	setDetectChords(on: boolean): void {
		if (on === this.preferences.detectChords) return;
		this.preferences.detectChords = on;
		this.#options.savePreferences({ detectChords: on });
		this.api.settings.display.firstNotationStaffPaddingTop = this.#chordRoom();
		if (this.score && !this.#holdTrack) this.#narrowBars(this.score);
		this.#rerender();
	}

	/**
	 * alphaTab's print view of the shown track, on A4 pages, in the light
	 * theme's colours whatever is shown. Nothing is drawn over it there, so
	 * alphaTab draws the title, the words and the tab's rhythm itself.
	 */
	print(): void {
		const score = this.score;
		if (!score || this.status.phase !== 'ready') return;
		// Another track's words are not on the paper: the bars it rests through need no room for them.
		if (!this.#holdTrack) narrowEmptyBars(score);
		const copy = printCopy(score, this.api.settings);
		if (!this.#holdTrack) this.#narrowBars(score);
		// alphaTab prints the tracks its api shows: this one shows the copy's.
		const api = Object.create(this.api, {
			score: { value: copy },
			tracks: { value: this.api.tracks.map((track) => copy.tracks[track.index]) }
		}) as alphaTab.AlphaTabApi;
		api.print(undefined, {
			notation: {
				rhythmMode: alphaTab.TabRhythmMode.Automatic,
				// eslint-disable-next-line svelte/prefer-svelte-reactivity -- alphaTab's settings, not state
				elements: new Map([[alphaTab.NotationElement.TrackNames, false]])
			},
			display: {
				layoutMode: alphaTab.LayoutMode.Page,
				padding: NOTATION_PADDING,
				resources: lightPaperColours(),
				firstSystemPaddingTop: 0,
				firstNotationStaffPaddingTop: 0,
				notationStaffPaddingBottom: 0,
				lastNotationStaffPaddingBottom: 0,
				systemPaddingBottom: this.#linePadding.between,
				lastSystemPaddingBottom: this.#linePadding.last
			}
		});
	}

	// Selection and loop

	/**
	 * Limits playback to whole bars (null: the whole song) and moves the cursor
	 * to the first. A new selection turns looping on, as a drag on Songsterr does.
	 */
	select(range: BarRange | null): void {
		this.renewMidi();
		const changed = !sameRange(range, this.selection);
		this.selection = range;
		this.#applyRange();
		if (range) {
			if (changed && !this.looping) this.setLooping(true);
			this.#seekTick(this.#rangeTicks(range).startTick);
		} else {
			this.training = null;
		}
		this.#drawSelection();
		if (changed) this.#saveLoop();
	}

	setLooping(on: boolean): void {
		this.renewMidi();
		this.looping = on;
		if (!on) this.training = null;
		this.api.isLooping = on;
		this.#saveLoop();
	}

	#saveLoop(): void {
		const loop = this.selection ? { ...this.selection } : null;
		if (sameRange(loop, this.state.loop ?? null) && this.looping === (this.state.looping ?? false))
			return;
		this.state.loop = loop;
		this.state.looping = this.looping;
		this.#options.saveState({ loop, looping: this.looping });
	}

	/** Shift+Right/Left: the selection's right edge, one bar at a time. */
	moveLoopEnd(delta: number): void {
		this.renewMidi();
		const range = moveLoopEnd(this.selection, this.status.bar, delta, this.status.barCount);
		if (!range || sameRange(range, this.selection)) return;
		const fresh = this.selection === null;
		const tick = this.#cursorTick();
		this.selection = range;
		this.#applyRange();
		const ticks = this.#rangeTicks(range);
		if (fresh) {
			if (!this.looping) this.setLooping(true);
			this.#seekTick(ticks.startTick);
		} else if (withinRange(tick, ticks) === tick) {
			// Being told the bars moved the cursor to the first: back to where it was.
			this.api.tickPosition = this.#putBackTick = tick;
		}
		this.#drawSelection();
		this.#saveLoop();
	}

	// Internals

	#layoutMode(layout: Layout): alphaTab.LayoutMode {
		return layout === 'horizontal' ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page;
	}

	#rerender(): void {
		this.api.updateSettings();
		if (this.score) this.api.render();
	}

	/** The room above each line for detected chord names, while they show. */
	#chordRoom(): number {
		return this.preferences.detectChords ? CHORD_ROOM : 0;
	}

	/**
	 * Places the detected chords on the notation just drawn. None while the
	 * editor is open: reading the whole song's harmony again takes too long to do
	 * for every key typed. Their room above the lines stays.
	 */
	#drawChords(): void {
		const score = this.score;
		const lookup = this.api.boundsLookup;
		const track = score?.tracks[this.shown];
		if (!this.preferences.detectChords || this.#holdTrack || !score || !lookup || !track) {
			if (this.chordLabels.length) this.chordLabels = [];
			return;
		}
		const { scale } = this.api.settings.display;
		const marks = this.#suggested(score, track);
		this.chordLabels = placeChords(lookup, track, marks, this.#chordWidth(scale), scale);
	}

	/** The detected chords named over a track. */
	#suggested(score: Score, track: alphaTab.model.Track): ChordMark[] {
		this.#detected ??= detectChords(score);
		return suggestedChords(this.#detected, trackChords(track));
	}

	/**
	 * Narrows the bars each track rests through, with room for the words under
	 * them and, while they show, the detected chords over them. Before a render.
	 */
	#narrowBars(score: Score): void {
		const width = this.#chordWidth(1);
		narrowEmptyBars(
			score,
			this.#wordWidth(1),
			this.preferences.detectChords
				? (track) => chordRooms(this.#suggested(score, track), width)
				: undefined
		);
	}

	/**
	 * Draws the track auto-switch plans for the bar playing; the chosen one
	 * when it is off, held, or playback stopped. Paused, the view stays.
	 */
	#follow(): void {
		const score = this.score;
		if (!score || this.status.phase !== 'ready') return;
		const chosen = this.state.track;
		let target = chosen;
		if (this.preferences.autoSwitch && !this.#holdTrack) {
			if (this.status.playback === 'paused') return;
			if (this.status.playback === 'playing') {
				this.#plan ??= planSwitches(trackActivity(score), chosen);
				target = this.#plan[this.status.bar] ?? chosen;
			}
		}
		if (target !== this.shown) this.#draw(target);
	}

	#draw(index: number): void {
		const score = this.score;
		const track = score?.tracks[index];
		if (!score || !track) return;
		this.shown = index;
		this.#leaveRoom(score);
		this.api.renderTracks([track]);
	}

	/**
	 * Sets what depends on the shown track: its dynamics, and the room for
	 * what the page draws over the first line (the pitch button) and under each
	 * (the rhythm row under a tab staff, the words under the line).
	 * The words' room is the line's and not its last staff's: with one track
	 * shown, alphaTab 1.9 gives the last staff's padding to the line's first
	 * staff, which put the words over the tab staff of the Both view. And the
	 * button's room is the padding's in the horizontal layout: alphaTab 1.9 adds
	 * `firstSystemPaddingTop` to the places it reports there, but not to what it
	 * draws. Call before a render.
	 */
	#leaveRoom(score: Score): void {
		applyDynamics(score, score.tracks[this.shown]);
		const display = this.api.settings.display;
		const rhythm = score.tracks[this.shown]?.staves.some(showsRhythmRow) ?? false;
		const row = roomUnder(rhythm, 0);
		const sung = lyricStaff(score, this.shown);
		const words = roomUnder(false, sung ? lyricLines(sung).length : 0);
		this.#room = row;
		const between = this.#linePadding.between + words;
		const [side, edge] = NOTATION_PADDING;
		// The padding is in pixels, whatever the zoom.
		const room = pitchRoom(score.tracks[this.shown], display.scale, edge);
		const horizontal = display.layoutMode === alphaTab.LayoutMode.Horizontal;
		const above = horizontal ? 0 : room;
		const top = horizontal ? edge + room * display.scale : edge;
		if (
			display.notationStaffPaddingBottom === row &&
			display.systemPaddingBottom === between &&
			display.firstSystemPaddingTop === above &&
			display.padding[1] === top
		) {
			return;
		}
		display.firstSystemPaddingTop = above;
		display.padding = [side, top, side, edge];
		display.notationStaffPaddingBottom = row;
		display.lastNotationStaffPaddingBottom = row;
		display.systemPaddingBottom = between;
		display.lastSystemPaddingBottom = this.#linePadding.last + words;
		this.api.updateSettings();
	}

	/** The rhythm row, the words and the pitch button for the notation just drawn. */
	#drawOverlay(): void {
		const score = this.score;
		const lookup = this.api.boundsLookup;
		if (!score || !lookup) {
			this.overlay = NO_OVERLAY;
			this.pitchPlace = null;
			return;
		}
		const scale = this.api.settings.display.scale;
		this.pitchPlace = pitchPlace(lookup, scale);
		this.overlay = readOverlay(lookup, {
			scale,
			room: this.#room,
			restBars: this.#holdTrack,
			lyrics: lyricStaff(score, this.shown),
			wordWidth: this.#wordWidth(scale)
		});
	}

	/** Measures a word as the page draws it at a zoom (1 for 100%). */
	#wordWidth(scale: number): (text: string) => number {
		return this.#textWidth(LYRICS.size * scale, 400);
	}

	/** Measures a detected chord's name as the page draws it at a zoom. */
	#chordWidth(scale: number): (text: string) => number {
		return this.#textWidth(CHORD_TEXT.size * scale, CHORD_TEXT.weight);
	}

	#textWidth(size: number, weight: number): (text: string) => number {
		const ruler = (this.#ruler ??= document.createElement('canvas').getContext('2d'));
		const font = `${weight} ${size}px ${this.#options.font}`;
		return (text) => {
			if (!ruler) return text.length * size * 0.5;
			ruler.font = font;
			return ruler.measureText(text).width;
		};
	}

	/** The bar playing at a tick (playedBeatChanged does not fire on seeks while paused). */
	#barAt(tick: number): number {
		return this.api.tickCache?.findBeat(this.#trackLookup, tick)?.masterBar.masterBar.index ?? 0;
	}

	/** The tempo written at a tick: the bar's own, or its latest change by then. */
	#tempoAt(tick: number): number {
		const bar = this.api.tickCache?.findBeat(this.#trackLookup, tick)?.masterBar;
		const change = bar?.tempoChanges.findLast((each) => each.tick <= tick) ?? bar?.tempoChanges[0];
		return change?.tempo ?? this.score?.tempo ?? 0;
	}

	/**
	 * Paused, alphaTab has just sent the cursor to the start of its beat, but
	 * where bars that repeat play for the first time, whichever time it was: to
	 * that beat's start in the time that was playing.
	 */
	#stay(): void {
		// The cursor waits for another source, or for new MIDI.
		if (this.#resumeTick !== null) return;
		const found = this.api.tickCache?.findBeat(trackLookup(this.shown), this.#playingTick);
		if (found && found.start !== this.api.tickPosition) this.api.tickPosition = found.start;
	}

	/** Moves the cursor; with bars selected it stays among them (see `withinRange`). */
	#seekTick(tick: number): void {
		this.followsScroll = true;
		// The cursor waiting to be restored is this one now.
		if (this.#resumeTick !== null) this.#resumeTick = tick;
		this.#putBackTick = null;
		this.api.tickPosition =
			this.selection && this.api.tickCache
				? withinRange(tick, this.#rangeTicks(this.selection))
				: tick;
	}

	/**
	 * Where the cursor is. alphaTab reports one tick past it: on a beat, where
	 * every jump goes, that is the beat's start, so putting the cursor back
	 * neither moves it on nor starts its note late.
	 */
	#cursorTick(): number {
		if (this.#putBackTick !== null) return this.#putBackTick;
		const tick = this.api.tickPosition;
		const beat = this.api.tickCache?.findBeat(this.#trackLookup, tick);
		return beat?.start === tick - 1 ? beat.start : tick;
	}

	/**
	 * Generates the MIDI of the loaded score again. alphaTab stops and goes to
	 * the start with new MIDI; once it has it (what it is asked after comes
	 * after), the cursor goes back to where it was, or to the beat asked for
	 * while the MIDI waited.
	 */
	#reloadMidi(): void {
		this.#edited.cancel();
		const beat = this.#waitingBeat;
		this.#waitingBeat = null;
		const before = this.#resumeTick ?? this.#cursorTick();
		this.api.loadMidiForScore();
		this.status.midi = 'current';
		// alphaTab looks for its cursor from the beat it was on, which may be one of
		// the song before the edits (it looked there after the last redraw).
		(this.api as unknown as { _currentBeat: unknown })._currentBeat = null;
		const tick = (beat && this.api.tickCache?.getBeatStart(beat)) ?? before;
		this.#applyRange();
		if (this.status.audio !== 'ready') this.#resumeTick = tick;
		this.#seekTick(tick);
		this.#putBackTick = tick;
	}

	#rangeTicks(range: BarRange) {
		const score = this.score;
		const cache = this.api.tickCache;
		return rangeTicks(range, (bar) => {
			const lookup = score && cache ? cache.getMasterBar(score.masterBars[bar]) : null;
			return lookup ? { start: lookup.start, end: lookup.end } : { start: 0, end: 0 };
		});
	}

	/**
	 * Tells alphaTab the selected bars, once for each MIDI: being told moves the
	 * cursor to the first of them. Told through its player, because the API's own
	 * setter also marks them in the notation (hidden here), and throws while the
	 * notation of a score just loaded or edited is still being drawn.
	 */
	#applyRange(): void {
		const { player, tickCache } = this.api;
		if (!player || !tickCache) return;
		if (!this.selection) {
			this.#toldRange = null;
			player.playbackRange = tickCache.playbackRange = null;
			return;
		}
		const ticks = this.#rangeTicks(this.selection);
		const told = this.#toldRange;
		if (told?.startTick === ticks.startTick && told.endTick === ticks.endTick) return;
		this.#toldRange = ticks;
		const range = new alphaTab.synth.PlaybackRange();
		range.startTick = ticks.startTick;
		range.endTick = ticks.endTick;
		player.playbackRange = tickCache.playbackRange = range;
	}

	/** Track list, mixer channels and bar count from a new or changed score. */
	#readScore(score: Score): void {
		// Where each track's channel is in the mixer. In the same score (edited), a
		// track keeps its own when tracks before it come or go. A newly loaded
		// score finds them by its tracks' names and instruments: a draft and its
		// revision need not have the same tracks.
		const keys = score.tracks.map(keyOf);
		const listed = this.#listed ?? keys;
		const entries = this.#mixEntries(listed);
		const edited = score.tracks.some((track) => this.#mixed.includes(track));
		const places = edited
			? score.tracks.map((track) => entries.findIndex((entry) => entry.track === track))
			: trackPlaces(
					entries.map(({ key }) => key),
					keys
				);
		this.tracks = score.tracks.map((track) => {
			const sound = usualSound(track, SOUNDS);
			return {
				index: track.index,
				name: track.name.trim() || `Track ${track.index + 1}`,
				isPercussion: isPercussion(track),
				detail: trackDetail(track, sound),
				tuning: trackTuning(track),
				sound
			};
		});
		const moved =
			edited &&
			(keys.length !== listed.length ||
				keys.some(
					(key, index) => key !== listed[index] || score.tracks[index] !== this.#mixed[index]
				));
		this.mixer = places.map((place) => ({ ...(entries[place]?.mix ?? DEFAULT_MIX) }));
		// Kept while the score is edited; after that, only what was set by hand.
		this.#gone = entries
			.map((entry, place) => ({ ...entry, place, track: edited ? entry.track : null }))
			.filter(({ place, mix }) => !places.includes(place) && (edited || !isDefault(mix)));
		this.#mixed = [...score.tracks];
		this.#listed = keys;
		// Tracks came, went or changed: the mixer is written again.
		if (moved && this.state.mixer) this.#saveMixer();
		this.#detected = null;
		this.#plan = null;
		this.status.barCount = score.masterBars.length;
		this.sections = sectionsOf(score);
		if (this.status.tempo === 0) this.status.tempo = score.tempo;
		if (this.state.track >= score.tracks.length) this.state.track = 0;
		this.#trackLookup = trackLookup(this.state.track);
	}

	/** Speed, clicks and volume, applied once the player (and real audio) is ready. */
	#applyPlayback(): void {
		const synth = this.onSynth;
		// Told its speed, the synthesizer seeks, which cuts off a song going on with new MIDI.
		const speed = this.state.speed / 100;
		if (!synth || this.api.playbackSpeed !== speed) this.api.playbackSpeed = speed;
		this.api.masterVolume =
			(synth ? this.preferences.masterVolume : this.preferences.audioVolume) / 100;
		this.#applyClicks();
		this.api.isLooping = this.looping;
		this.#applyMix();
	}

	// Sources: internals

	#sourceOptions(): SourceOption[] {
		const attached = this.#audio.map((audio): SourceOption => ({
			key: audioKey(audio.id),
			label: audio.label,
			kind: audio.kind,
			audio
		}));
		return [SYNTH, ...(this.#builtinAudio ? [BUILTIN] : []), ...attached];
	}

	/** What should play: the wanted source while it can, the synth otherwise. */
	#targetSource(): SourceKey {
		const chosen = wantedSource(this.state, this.#builtinAudio !== null);
		if (this.synthOnly || chosen === this.#failed) return 'synth';
		return this.sources.some((option) => option.key === chosen) ? chosen : 'synth';
	}

	/** Whether an attached source plays (its sync points are on the score). */
	#attached(): boolean {
		return this.source.startsWith('audio:');
	}

	/** The playing attached source's sync points, as alphaTab takes them. */
	#attachedSync(): FlatPoint[] {
		return flatSyncPoints(this.syncSource?.sync ?? [], this.played);
	}

	/** Moves playback to the source that should play, keeping the cursor where it is. */
	#switch(): void {
		if (this.#destroyed) return;
		const target = this.#targetSource();
		if (target === this.source) return;
		this.renewMidi();
		if (this.api.playerState === alphaTab.synth.PlayerState.Playing) this.api.pause();
		// Switched again before the source chosen last was ready: that cursor still waits.
		if (this.#resumeTick === null) {
			const tick = this.#cursorTick();
			const start = this.selection ? this.#rangeTicks(this.selection).startTick : 0;
			// At its end, waiting for its echo, the song is over: the next play starts it again.
			this.#resumeTick = tick < this.api.endTick ? tick : start;
		}
		this.#closeMedia();
		this.source = target;
		const score = this.score;
		if (target === 'synth') {
			score?.applyFlatSyncPoints(this.#fileSync);
			this.#setMode(alphaTab.PlayerMode.EnabledSynthesizer);
			return;
		}
		score?.applyFlatSyncPoints(this.#attached() ? this.#attachedSync() : this.#fileSync);
		if (!this.#setMode(alphaTab.PlayerMode.EnabledExternalMedia)) {
			// The same player follows another media: the old one's handler goes,
			// the new sync points apply, and the media connects once ready.
			this.status.audio = 'loading';
			if (score) this.api.updateSyncPoints();
		}
		this.#openMedia(target);
	}

	/** Switches alphaTab's player; false when it is in that mode already. */
	#setMode(mode: alphaTab.PlayerMode): boolean {
		const settings = this.api.settings.player;
		if (settings.playerMode === mode) return false;
		this.#playerReady = false;
		this.status.audio = 'loading';
		if (mode !== alphaTab.PlayerMode.EnabledSynthesizer) {
			// The new player takes these over; the synthesizer's clicks have no place there.
			this.api.metronomeVolume = 0;
			this.api.countInVolume = 0;
		}
		settings.playerMode = mode;
		this.api.updateSettings();
		// A new synthesizer has no sounds.
		this.#sounds.reset();
		if (mode === alphaTab.PlayerMode.EnabledSynthesizer) this.#loadSounds();
		return true;
	}

	/** Has the synthesizer load the files the song needs that it lacks; no playing until it has. */
	#loadSounds(): void {
		this.status.soundsError = null;
		this.#sounds.need(this.#soundFiles);
		if (this.#sounds.complete) return;
		this.status.audio = 'loading';
		this.status.soundFont = this.#sounds.arrived;
	}

	#openMedia(key: SourceKey): void {
		const events: MediaEvents = {
			onready: () => {
				if (this.#media !== media) return;
				this.#mediaReady = true;
				this.#connect();
			},
			onplay: () => {
				if (this.#media !== media || this.status.audio !== 'ready') return;
				if (this.api.playerState !== alphaTab.synth.PlayerState.Playing) this.api.play();
			},
			onpause: () => {
				if (this.#media !== media) return;
				if (this.api.playerState === alphaTab.synth.PlayerState.Playing) this.api.pause();
			},
			onended: () => {
				if (this.#media === media) this.#mediaEnded(media);
			},
			onerror: (message) => {
				if (this.#media !== media) return;
				this.sourceNotice = `${message} The synth plays instead.`;
				this.#failed = key;
				this.#switch();
			},
			onrate: (rate) => {
				if (this.#media === media && Math.round(rate * 100) !== this.state.speed) {
					this.setSpeed(rate * 100);
				}
			}
		};
		const media = this.#createMedia(key, events);
		this.#media = media;
		this.#mediaReady = false;
	}

	/**
	 * Real audio over before the tab is ends the pass as the tab's own end does,
	 * which alphaTab never reaches then: the loop comes round, or it stops at
	 * the start and the page hears that the song ended. Play with the cursor past
	 * the audio's end is that end too.
	 */
	#mediaEnded(media: Media): void {
		if (this.api.playerState !== alphaTab.synth.PlayerState.Playing) return;
		if (this.looping) {
			this.api.tickPosition = this.selection ? this.#rangeTicks(this.selection).startTick : 0;
			// Selected bars that start past the audio's end have nothing to repeat.
			if (this.status.mediaTime < media.duration) {
				this.#repeated();
				media.play();
				return;
			}
		}
		this.api.stop();
		if (!this.looping && !this.selection) this.#options.onended?.();
	}

	#createMedia(key: SourceKey, events: MediaEvents): Media {
		if (key === 'builtin') {
			this.#mediaUrl = URL.createObjectURL(
				new Blob([this.#builtinAudio as Uint8Array<ArrayBuffer>])
			);
			return new AudioFileMedia(this.#mediaUrl, events);
		}
		const audio = this.sources.find((option) => option.key === key)?.audio;
		if (audio?.kind === 'youtube' && audio.videoId) {
			return this.#options.youtube(audio.videoId, events);
		}
		return new AudioFileMedia(this.#options.audioHref(audio!), events);
	}

	#closeMedia(): void {
		this.#stopTicker();
		const output = this.#externalOutput();
		if (output) output.handler = undefined;
		this.#media?.destroy();
		this.#media = null;
		this.#mediaReady = false;
		if (this.#mediaUrl) URL.revokeObjectURL(this.#mediaUrl);
		this.#mediaUrl = null;
		this.speeds = null;
		this.status.mediaTime = 0;
		this.status.mediaRate = 1;
	}

	/** alphaTab's external-media output; null in the synthesizer's mode. */
	#externalOutput(): alphaTab.synth.IExternalMediaSynthOutput | null {
		if (this.api.actualPlayerMode !== alphaTab.PlayerMode.EnabledExternalMedia) return null;
		return (this.api.player?.output as alphaTab.synth.IExternalMediaSynthOutput) ?? null;
	}

	/** Hands the media to alphaTab once both are ready; playback can start then. */
	#connect(): void {
		const media = this.#media;
		const output = this.#externalOutput();
		if (!media || !output || !this.#mediaReady || !this.#playerReady) return;
		output.handler = this.#handler(media);
		this.speeds = media.rates?.map((rate) => Math.round(rate * 100)) ?? null;
		if (!this.trainable) this.training = null;
		this.status.audio = 'ready';
		const speed = this.#snapSpeed(this.state.speed);
		if (speed !== this.state.speed) this.setSpeed(speed);
		this.#applyPlayback();
		this.#resume();
		this.#start();
	}

	/** alphaTab's side of the media: it plays, pauses, seeks and sets rate and volume. */
	#handler(media: Media): alphaTab.synth.IExternalMediaHandler {
		const status = this.status;
		const hold = () => this.#holdMedia;
		return {
			get backingTrackDuration() {
				return media.duration;
			},
			get playbackRate() {
				return media.rate;
			},
			set playbackRate(value) {
				media.rate = value;
				status.mediaRate = media.rate;
			},
			get masterVolume() {
				return media.volume;
			},
			set masterVolume(value) {
				media.volume = value;
			},
			seekTo(time) {
				if (hold()) return;
				media.seek(time);
				status.mediaTime = Math.round(Math.max(0, time));
			},
			play: () => {
				this.#startTicker(media);
				// Held, the media is left as it is.
				if (hold()) return;
				// Past the media's end nothing is left to play; asked to, it would start over.
				if (media.duration > 0 && status.mediaTime >= media.duration) this.#mediaEnded(media);
				else media.play();
			},
			pause: () => {
				if (!hold()) media.pause();
				this.#stopTicker();
			}
		};
	}

	/** While real audio plays, alphaTab follows its position. */
	#startTicker(media: Media): void {
		this.#stopTicker();
		this.#ticker = setInterval(() => {
			const output = this.#externalOutput();
			if (!output || this.#media !== media) return;
			const time = media.time;
			output.updatePosition(time);
			this.status.mediaTime = Math.round(time);
		}, POSITION_INTERVAL);
	}

	#stopTicker(): void {
		if (this.#ticker !== null) clearInterval(this.#ticker);
		this.#ticker = null;
	}

	/**
	 * The cursor back where it was before the source changed. Real audio moves
	 * to the cursor too, so it starts at bar 1 (past any intro), not at 0:00.
	 */
	#resume(): void {
		const tick = this.#resumeTick;
		this.#resumeTick = null;
		if (!this.onSynth) this.#seekTick(tick ?? this.api.tickPosition);
		else if (tick !== null && tick > 0) this.#seekTick(tick);
	}

	#snapSpeed(percent: number): number {
		const rates = this.#media?.rates ?? null;
		if (!rates) return percent;
		return clampWhole(snapRate(percent / 100, rates) * 100, SPEED_LIMITS);
	}

	#readPlayed(): PlayedBar[] {
		const lookups = this.api.tickCache?.masterBars ?? [];
		return playedBars(
			lookups.map((lookup) => ({
				bar: lookup.masterBar.index,
				start: lookup.start,
				end: lookup.end
			}))
		);
	}

	/**
	 * Puts the attached source's sync points on the score and has alphaTab use
	 * them. While the audio plays it keeps playing and the cursor moves to it;
	 * paused, the audio moves to where the cursor is.
	 */
	#refreshSync(): void {
		const score = this.score;
		if (!score || !this.#attached()) return;
		const points = this.#attachedSync();
		if (sameFlatPoints(points, score.exportFlatSyncPoints())) return;
		score.applyFlatSyncPoints(points);
		const playing = this.api.playerState === alphaTab.synth.PlayerState.Playing;
		this.#holdMedia = playing;
		try {
			this.api.updateSyncPoints();
		} finally {
			this.#holdMedia = false;
		}
		const media = this.#media;
		if (playing && media) this.#externalOutput()?.updatePosition(media.time);
	}

	/** Per-track volume, mute, solo and pitch: reset whenever alphaTab loads new MIDI. */
	#applyMix(): void {
		const { player, score } = this.api;
		if (!score) return;
		if (player) this.#channels.tellAll(player, score.tracks, this.mixer);
		this.#applyPitch();
		this.#applyRange();
	}

	/** Tells the synthesizer about a track's mix. */
	#mix(track: alphaTab.model.Track, mix: Partial<TrackMix>): void {
		if (this.api.player) this.#channels.tell(this.api.player, track, mix);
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

	/**
	 * Touch does what the mouse does (see touch.ts): a tap seeks through the
	 * browser's mouse events, a long press selects its bar and a drag after it
	 * the bars it crosses, a double tap plays.
	 */
	#listenToTouch(element: HTMLElement, doubleTap: () => void): void {
		const beatAt = (point: Point): Beat | null => {
			const surface = element.querySelector('.at-surface');
			if (!surface) return null;
			const rect = surface.getBoundingClientRect();
			return this.api.boundsLookup?.getBeatAtPos(point.x - rect.left, point.y - rect.top) ?? null;
		};
		const gestures = new TouchGestures({
			pressStart: (point) => {
				const beat = beatAt(point);
				if (!beat) return;
				const bar = beat.voice.bar.index;
				this.#drag = { beat, bar, range: barRange(bar, bar) };
				this.selectionRects = this.#rects(this.#drag.range!);
			},
			pressMove: (point) => {
				const beat = beatAt(point);
				if (beat) this.#dragMove(beat);
			},
			pressEnd: (point) => {
				if (point) {
					this.#dragEnd(beatAt(point));
					return;
				}
				this.#drag = null;
				this.#drawSelection();
			},
			doubleTap
		});
		const at = (touch: Touch): Point => ({ x: touch.clientX, y: touch.clientY });
		const listeners: [string, (event: TouchEvent) => void, AddEventListenerOptions][] = [
			[
				'touchstart',
				(event) => gestures.start(at(event.touches[0]), event.touches.length),
				{ passive: true }
			],
			[
				'touchmove',
				(event) => {
					if (event.touches.length === 1 && gestures.move(at(event.touches[0]))) {
						event.preventDefault();
					}
				},
				{ passive: false }
			],
			[
				'touchend',
				(event) => {
					if (gestures.end(event.timeStamp)) event.preventDefault();
				},
				{ passive: false }
			],
			['touchcancel', () => gestures.cancel(), { passive: true }]
		];
		// The browser's long-press menu would open over a press.
		const menu = (event: Event) => {
			if (gestures.touching) event.preventDefault();
		};
		for (const [type, listener, options] of listeners) {
			element.addEventListener(type, listener as EventListener, options);
		}
		element.addEventListener('contextmenu', menu);
		this.#unsubscribe.push(() => {
			gestures.cancel();
			for (const [type, listener] of listeners) {
				element.removeEventListener(type, listener as EventListener);
			}
			element.removeEventListener('contextmenu', menu);
		});
	}

	#dragMove(beat: Beat): void {
		const drag = this.#drag;
		if (!drag || beat === drag.beat) return;
		const range = barRange(drag.bar, beat.voice.bar.index);
		if (sameRange(range, drag.range)) return;
		drag.range = range;
		this.selectionRects = this.#rects(range);
	}

	/**
	 * A click seeks (and drops a selection it lands outside), and sounds the note
	 * it is on in the editor; a drag selects its bars.
	 */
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
		// After the seek, which would make the synthesizer lose its place.
		if (drag.note) this.preview(drag.note);
	}

	#drawSelection(): void {
		this.selectionRects = this.selection ? this.#rects(this.selection) : [];
	}

	/** One rectangle per line of the notation that the bars cover, over their staff lines. */
	#rects(range: BarRange): Rect[] {
		const lookup = this.api.boundsLookup;
		if (!lookup) return [];
		const scale = this.api.settings.display.scale;
		const rects: Rect[] = [];
		for (let bar = range.start; bar <= range.end; bar++) {
			const found = lookup.findMasterBarByIndex(bar);
			if (!found) continue;
			const { x, w } = found.visualBounds;
			const { y, h } = staffSpan(found, scale);
			const last = rects.at(-1);
			if (last && last.y === y && last.h === h && Math.abs(last.x + last.w - x) < 1) {
				last.w = x + w - last.x;
			} else {
				rects.push({ x, y, w, h });
			}
		}
		return rects;
	}
}
