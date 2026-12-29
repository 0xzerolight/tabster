<script module lang="ts">
	import type { PlayerPreferences } from '#lib/player/state.js';

	/**
	 * Preferences changed in the player on the page, or in the last one until the
	 * server has them: the next tab's page may have been loaded before (as the
	 * pointer reached its link), so its player starts with these on top.
	 */
	let changedPreferences: Partial<PlayerPreferences> = {};
</script>

<script lang="ts">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { beforeNavigate, goto, invalidate, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { ResolvedPathname } from '$app/types';
	import { getAppearance } from '#lib/appearance.svelte.js';
	import AppearanceControls from '#lib/components/AppearanceControls.svelte';
	import AudioDialog from '#lib/components/AudioDialog.svelte';
	import ChordSheet from '#lib/components/ChordSheet.svelte';
	import Dialog from '#lib/components/Dialog.svelte';
	import DownloadList from '#lib/components/DownloadList.svelte';
	import DrumLegend from '#lib/components/DrumLegend.svelte';
	import EditorToolbar from '#lib/components/EditorToolbar.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import Mixer from '#lib/components/Mixer.svelte';
	import NotationOverlay from '#lib/components/NotationOverlay.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import SectionMenu from '#lib/components/SectionMenu.svelte';
	import Sheet from '#lib/components/Sheet.svelte';
	import SourcePicker from '#lib/components/SourcePicker.svelte';
	import SpeedControl from '#lib/components/SpeedControl.svelte';
	import SyncEditor from '#lib/components/SyncEditor.svelte';
	import TrackPicker from '#lib/components/TrackPicker.svelte';
	import { editorBindingFor } from '#lib/editor/keys.js';
	import { EditorSession, isEditorPanel, type EditorPanel } from '#lib/editor/session.svelte.js';
	import type { BarInfo } from '#lib/editor/structure.js';
	import { connection, keep } from '#lib/offline/connection.svelte.js';
	import { CHORD_TEXT } from '#lib/player/chord-labels.js';
	import { EXPORTS } from '#lib/player/export.js';
	import { FileExport } from '#lib/player/file-export.svelte.js';
	import {
		bindingFor,
		isScrollKey,
		keyLabel,
		keyLabels,
		PLAYER_ACTIONS,
		type PlayerAction
	} from '#lib/player/keys.js';
	import { showPlaying, takeMediaControls } from '#lib/player/media-session.js';
	import { fontReady, readFontFamily, readPaperColours } from '#lib/player/paper.js';
	import { createSaver, type SaveState, type Saver } from '#lib/player/persist.js';
	import { createSyncSaver } from '#lib/player/sync-save.js';
	import { TabPlayer } from '#lib/player/player.svelte.js';
	import { YouTubeMedia } from '#lib/player/youtube-media.js';
	import { tunerQuery } from '#lib/tuner/settings.js';
	import {
		LAYOUTS,
		PITCH_LIMITS,
		VOLUME_LIMITS,
		type Layout,
		type Notation,
		type TabState
	} from '#lib/player/state.js';
	import type { AudioSource, Draft, SyncPoint, Tab } from '#lib/types.js';

	// The player screen: a top bar for the tab (title, view, edit, more), the
	// notation over the whole width, and a dock along the bottom (playback and
	// the track shown).
	// The owner's page (/tab/[id]) adds the editor and saves what the player
	// remembers; a shared page (/s/[token], `owner` null) is read-only: no
	// editor, nothing saved, no link into the library, and no request outside
	// the file and audio URLs it is given (and YouTube, for a video). The page
	// mounts one per tab (`{#key}` on the id), because the player is created
	// once in onMount.

	interface Owner {
		/** The editor's unsaved draft, if the tab has one. */
		draft: Draft | null;
	}

	interface Props {
		tab: Tab;
		/** The current revision's file: the player loads it and "Original file" downloads it. */
		fileHref: ResolvedPathname;
		/** The original file's extension, for its download. */
		extension: string;
		/** The remembered per-tab state and global preferences to start from. */
		state: TabState;
		preferences: PlayerPreferences;
		/** Audio attached to the tab, to play it against. */
		audio: AudioSource[];
		/** Where an attached audio file is served. */
		audioHref: (audio: AudioSource) => string;
		/** The owner's page; null for a shared, read-only player. */
		owner: Owner | null;
		/** The owner's favourite star, beside the heading. */
		star?: Snippet;
		/**
		 * The owner's rows of the More menu (learned, difficulty, playlists, share);
		 * given what closes the menu, for a row that opens a dialog, and the editor.
		 */
		extras?: Snippet<[() => void, EditorSession | null]>;
		/** A bar under the header, e.g. playlist navigation. */
		notice?: Snippet;
		/** The bar to open at, counted from 1 (a link's `?bar=`). */
		startBar?: number;
		/** Asked once, as the player is made: whether it starts playing by itself when ready. */
		autoplay?: () => boolean;
		/** The song played to its end. */
		onended?: () => void;
		/** What F puts over the whole screen, if it stays when this player goes; else the player. */
		screen?: HTMLElement;
	}

	let {
		tab,
		fileHref,
		extension,
		state: startState,
		preferences: startPreferences,
		audio,
		audioHref,
		owner,
		star,
		extras,
		notice,
		startBar,
		autoplay,
		onended,
		screen
	}: Props = $props();

	// Taken now: the player before this one, which clears them, goes after this is made.
	const firstPreferences = untrack(() =>
		owner ? { ...startPreferences, ...changedPreferences } : startPreferences
	);

	// The player exists once mounted (alphaTab needs the DOM). $state.raw holds
	// the reference only: the instance and its AlphaTabApi are never proxied.
	let player = $state.raw<TabPlayer | null>(null);
	/** The tab editor (E), on the same player; it exists once the player does. */
	let session = $state.raw<EditorSession | null>(null);
	/** The whole player. */
	let root: HTMLDivElement;
	let element: HTMLDivElement;
	let viewport: HTMLDivElement;
	/** Where a YouTube video shows while it is the source. */
	let video: HTMLDivElement;

	type Panel =
		| 'tracks'
		| 'speed'
		| 'sections'
		| 'mixer'
		| 'source'
		| 'legend'
		| 'view'
		| 'more'
		| 'pitch'
		| EditorPanel;
	let panel = $state<Panel | null>(null);
	/** The More menu shows the downloads in place of its rows. */
	let downloads = $state(false);
	/** Set by its Back button: the Download row, there again, takes the focus. */
	let fromDownloads = false;
	const focus = (node: HTMLElement) => node.focus();
	const refocus = (node: HTMLElement) => {
		if (fromDownloads) node.focus();
		fromDownloads = false;
	};
	/** The download being made, which goes on when the menu closes. */
	const fileExport = new FileExport();
	const toggle = (name: Panel) => {
		panel = panel === name ? null : name;
		downloads = false;
	};
	const close = () => {
		panel = null;
		downloads = false;
	};

	let stateSave = $state<SaveState>('idle');
	let preferenceSave = $state<SaveState>('idle');
	/** The sync points' saves (the owner's page). */
	let syncSave = $state<SaveState>('idle');
	/** The sync editor (the owner's page, an attached source playing, the tab editor closed). */
	let syncing = $state(false);
	/** The attached audio's dialog (the owner's page). */
	let managing = $state(false);
	/** The chords view over the notation (closed while the tab editor is open). */
	let chordsView = $state(false);
	let viewMenu = $state<{ focus: () => void }>();
	/** The compact player's button of the sheet, which holds the View menu there. */
	let sheetButton = $state<HTMLButtonElement>();
	/** Closes the chords view: a focus inside goes to where it was opened. */
	function closeChords() {
		if (document.activeElement?.closest('.chord-view')) (viewMenu ?? sheetButton)?.focus();
		chordsView = false;
	}
	let loopButton = $state<HTMLButtonElement>();
	/** Clears the selection: the focus on the button that does goes to Loop beside it. */
	function clearSelection(current: TabPlayer) {
		if (document.activeElement?.closest('.selected')) loopButton?.focus();
		current.select(null);
	}
	/** The list of the player's keys (?). */
	let keysShown = $state(false);
	/** Whether the browser can put the player over the whole screen (an iPhone cannot). */
	let canFullscreen = $state(false);
	let fullscreen = $state(false);
	/** Sends again what the server did not take; set once the savers exist. */
	let retrySaves = () => {};
	let saving = $derived(
		stateSave === 'pending' || preferenceSave === 'pending'
			? 'pending'
			: stateSave === 'error' || preferenceSave === 'error'
				? 'error'
				: 'idle'
	);

	const NOTATION_LABELS: Record<Notation, string> = { tab: 'Tab', score: 'Sheet', both: 'Both' };
	const LAYOUT_LABELS: Record<Layout, string> = { page: 'Page', horizontal: 'Horizontal' };
	const appearance = getAppearance();
	const ZOOMS = [50, 75, 90, 100, 110, 125, 150, 175, 200];

	// A phone, upright or on its side: a short header, the transport along the
	// bottom (play, loop, speed) and the other controls in a sheet, so the
	// notation keeps most of the screen. In em, as every layout's limits are: that
	// is the browser's text size, so large text gets the narrow layout too. The same
	// query is in the styles below and in the root layout, which hides the app's
	// header here.
	const compact = new MediaQuery('(max-width: 40em), (max-height: 31.25em)');
	/** The sheet with the controls the compact transport has no room for. */
	let more = $state(false);
	const closeMore = () => {
		more = false;
		close();
	};
	$effect(() => {
		if (!compact.current) more = false;
	});

	// `?edit` (where a new blank tab lands) opens the editor once the tab is ready;
	// set in onMount, before the editor exists.
	let editOnLoad = false;

	onMount(() => {
		let dispose = () => {};
		let gone = false;
		canFullscreen = document.fullscreenEnabled;
		// The player before this one may have been put over the whole screen.
		readFullscreen();
		const family = readFontFamily(viewport);
		// alphaTab measures its text as it starts: the font must be there by then.
		void fontReady(family).then(() => {
			if (!gone) dispose = start(family);
		});
		return () => {
			gone = true;
			dispose();
		};
	});

	/** Makes the player and loads the tab; returns the cleanup. */
	function start(font: string): () => void {
		const id = String(tab.id);
		// A shared page remembers nothing: its savers drop every change.
		const states = owner
			? createSaver<TabState>(resolve('/api/tabs/[id]/state', { id }), {
					onstate: (state) => (stateSave = state)
				})
			: null;
		const preferences = owner
			? createSaver<PlayerPreferences>(resolve('/api/preferences/player'), {
					onstate: (state) => (preferenceSave = state)
				})
			: null;
		// One saver per source edited, so quick nudges merge into one PATCH.
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- savers, not state
		const syncSavers = new Map<number, Saver<{ sync: SyncPoint[] }>>();
		const saveSync = (audioId: number, sync: SyncPoint[]) => {
			let saver = syncSavers.get(audioId);
			if (!saver) {
				saver = createSyncSaver(
					resolve('/api/tabs/[id]/audio/[audioId]', { id, audioId: String(audioId) }),
					{
						id: audioId,
						saved: savedSync,
						onstate: (state) => (syncSave = state),
						onconflict: (stored) => player === instance && instance.takeSync(stored)
					}
				);
				syncSavers.set(audioId, saver);
			}
			saver.save({ sync });
		};
		const instance = new TabPlayer({
			element,
			viewport,
			state: startState,
			preferences: firstPreferences,
			paper: readPaperColours(viewport),
			font,
			saveState: (patch) => states?.save(patch),
			savePreferences: (patch) => {
				if (!preferences) return;
				changedPreferences = { ...changedPreferences, ...patch };
				preferences.save(patch);
			},
			audio: untrack(() => audio),
			audioHref,
			youtube: (videoId, events) => new YouTubeMedia(videoId, video, events),
			saveSync: owner ? saveSync : null,
			startBar: startBar === undefined ? undefined : startBar - 1,
			// Not from the editor, where the song that ended is the one being written.
			onended: () => {
				if (!session?.open) onended?.();
			}
		});
		player = instance;
		const playing = () => instance.status.playback === 'playing' || instance.starting;
		const releaseControls = takeMediaControls(tab, {
			play: () => !playing() && instance.playPause(),
			pause: () => playing() && instance.playPause()
		});
		// The next song of a playlist starts by itself, once its sounds are ready.
		if (autoplay?.()) instance.playPause();
		editOnLoad = owner !== null && page.url.searchParams.has('edit');
		const editor = owner
			? new EditorSession({
					player: instance,
					tabId: tab.id,
					revision: tab.revision,
					lastRevisionNumber: tab.lastRevisionNumber,
					draft: owner.draft,
					onchange: () => {
						syncMoved = true;
						void invalidateAll();
						// The stored page is renewed with its data; the file it plays is not part of either.
						keep([fileHref]);
					}
				})
			: null;
		session = editor;

		const format = tab.revision.format;
		const loading = new AbortController();
		fetch(fileHref, { signal: loading.signal })
			.then(async (response) => {
				if (!response.ok) throw new Error(`the server answered ${response.status}`);
				editor?.received(response);
				return new Uint8Array(await response.arrayBuffer());
			})
			.then(
				(bytes) => instance.load(bytes, format),
				(error: Error) => instance.fail(`The tab file could not be loaded: ${error.message}.`)
			);

		// Leaving or closing the page sends what is still waiting.
		const flush = (leaving = true) => {
			void states?.flush(leaving);
			const sent = changedPreferences;
			void preferences?.flush(leaving).then(() => {
				if (player !== instance && changedPreferences === sent) changedPreferences = {};
			});
			for (const saver of syncSavers.values()) void saver.flush(leaving);
		};
		const leave = () => flush();
		// A save that failed goes out again when asked, and when the connection is back.
		const retry = () => flush(false);
		retrySaves = retry;
		const online = () => {
			retry();
			instance.retrySounds();
		};
		// The draft can be too long for a request that outlives the page, so it goes
		// out as soon as the page is hidden: a phone closes it without asking.
		const hide = () => {
			if (document.visibilityState === 'hidden') void editor?.flush(true);
		};
		window.addEventListener('pagehide', leave);
		window.addEventListener('online', online);
		document.addEventListener('visibilitychange', hide);
		return () => {
			window.removeEventListener('pagehide', leave);
			window.removeEventListener('online', online);
			document.removeEventListener('visibilitychange', hide);
			loading.abort();
			flush();
			editor?.destroy();
			session = null;
			fileExport.cancel();
			releaseControls();
			instance.destroy();
			player = null;
		};
	}

	$effect(() => {
		const current = session;
		if (!editOnLoad || !current || player?.status.phase !== 'ready') return;
		editOnLoad = false;
		untrack(() => void current.enter());
	});

	// Attached, renamed or removed audio (the page's data again). After a saved
	// revision the server has moved the sync points to the new revision's bars.
	let syncMoved = false;
	/** By source, the sync points the server is known to have, which the player's were made from. */
	// eslint-disable-next-line svelte/prefer-svelte-reactivity -- read as a save goes out, not state
	const savedSync = new Map<number, SyncPoint[]>();
	$effect(() => {
		const list = audio;
		untrack(() => {
			// The player keeps its own points over a later list's, unless they moved: so does this.
			for (const { id, sync } of list) {
				if (syncMoved || !player || !savedSync.has(id)) savedSync.set(id, sync);
			}
			player?.setAudio(list, syncMoved);
		});
		syncMoved = false;
	});

	// The sync editor is for an attached source, with the tab editor closed.
	$effect(() => {
		if (syncing && (!player?.syncSource || session?.open)) syncing = false;
	});

	// alphaTab draws in the theme's colours, read again when the theme changes:
	// from the player's own `data-theme`, which is on the page before any effect runs.
	$effect(() => {
		void appearance.shade;
		const current = player;
		if (current) untrack(() => current.paint(readPaperColours(viewport)));
	});

	// The screen stays on while the tab plays (the browser offers this on HTTPS
	// or localhost only). It drops the lock when the page is hidden, so the lock
	// is asked for again when the page is back.
	$effect(() => {
		if (player?.status.playback !== 'playing' || !('wakeLock' in navigator)) return;
		let lock: WakeLockSentinel | null = null;
		let over = false;
		const hold = () => {
			if (document.visibilityState !== 'visible') return;
			navigator.wakeLock.request('screen').then(
				(sentinel) => {
					if (over) void sentinel.release();
					else lock = sentinel;
				},
				// Refused (a battery saver): the screen dims as it would.
				() => {}
			);
		};
		hold();
		document.addEventListener('visibilitychange', hold);
		return () => {
			over = true;
			document.removeEventListener('visibilitychange', hold);
			void lock?.release();
		};
	});

	$effect(() => {
		if (player) showPlaying(player.status.playback === 'playing');
	});

	// A page opened from an old stored copy loads itself again, but not under the
	// editor: once that closes, with every edit on the server.
	let edited = false;
	$effect(() => {
		const open = session?.open ?? false;
		connection.editing = open;
		if (edited && !open) untrack(() => connection.renew());
		edited = open;
		return () => (connection.editing = false);
	});

	// The tab editor works on the notation, which the chords view covers.
	$effect(() => {
		if (session?.open) chordsView = false;
	});

	// The drum legend goes with the drum track it was opened on.
	$effect(() => {
		if (panel === 'legend' && player && !player.tracks[player.state.track]?.isPercussion) close();
	});

	// The editor's caret follows the shown track.
	$effect(() => {
		const track = player?.state.track;
		const current = session;
		if (current && track !== undefined) untrack(() => current.setTrack(track));
	});

	// Edits not on the server yet would be lost, so they go there first: a link
	// inside the app waits for that and asks only when it fails. The page cannot
	// hold up closing or reloading, so there the browser asks.
	/** Where the navigation held up goes on to; the last one asked for wins. */
	let goOn: (() => void) | null = null;
	beforeNavigate((navigation) => {
		const current = session;
		if (!current?.unsaved || leaving) return;
		navigation.cancel();
		const waiting = goOn !== null;
		if (navigation.type !== 'leave') {
			const { url } = navigation.to!;
			goOn = () => {
				if (navigation.type === 'popstate') history.go(navigation.delta);
				else if (navigation.willUnload) location.assign(url);
				// eslint-disable-next-line svelte/no-navigation-without-resolve -- where the link went
				else void goto(url);
			};
		}
		if (!waiting) void saveAndGoOn(current);
	});

	/** The owner leaves without the edits that could not be saved. */
	let leaving = false;

	async function saveAndGoOn(current: EditorSession) {
		const saved = await current.flush();
		const go = goOn;
		goOn = null;
		// A version to choose first has its own question.
		if (!go || session !== current || current.conflict) return;
		if (!saved) {
			if (!confirm('Some edits could not be saved to the draft. Leave anyway?')) return;
			leaving = true;
		}
		go();
	}

	/** Print: the chords view's sheet while it is open, alphaTab's print view of the notation otherwise. */
	function print(current: TabPlayer) {
		if (chordsView) window.print();
		else current.print();
	}

	/** Plus and minus: the next zoom step up or down. */
	function zoom(current: TabPlayer, direction: -1 | 1) {
		const now = current.preferences.zoom;
		const next =
			direction > 0 ? ZOOMS.find((step) => step > now) : ZOOMS.findLast((step) => step < now);
		if (next !== undefined) current.setZoom(next);
	}

	/** F: the player over the whole screen, and back. */
	function toggleFullscreen() {
		if (document.fullscreenElement) void document.exitFullscreen();
		else if (canFullscreen) void (screen ?? root).requestFullscreen();
	}

	function readFullscreen() {
		fullscreen = document.fullscreenElement === (screen ?? root);
	}

	/** The player's keys for the list: one row per action; the editor is the owner's. */
	let keyRows = $derived(
		(Object.keys(PLAYER_ACTIONS) as PlayerAction[])
			.filter((action) => owner || action !== 'editor')
			.map((action) => ({ action, keys: keyLabels(action), label: PLAYER_ACTIONS[action] }))
	);

	function run(action: PlayerAction, current: TabPlayer) {
		const track = current.shown;
		switch (action) {
			case 'playPause':
				return current.playPause();
			case 'toLoopStart':
				return current.toLoopStart();
			case 'cursorBack':
				return current.moveCursor(-1);
			case 'cursorForward':
				return current.moveCursor(1);
			case 'lineUp':
				return current.moveLine(-1);
			case 'lineDown':
				return current.moveLine(1);
			case 'loopEndBack':
				return current.moveLoopEnd(-1);
			case 'loopEndForward':
				return current.moveLoopEnd(1);
			case 'tracks':
				return toggle('tracks');
			case 'speed':
				return toggle('speed');
			case 'loop':
				return current.setLooping(!current.looping);
			// The mixer and the clicks are the synthesizer's.
			case 'mute':
				if (!current.onSynth) return;
				return current.setMute(track, !current.mixer[track]?.mute);
			case 'solo':
				if (!current.onSynth) return;
				return current.setSolo(track, !current.mixer[track]?.solo);
			case 'countIn':
				if (!current.onSynth) return;
				return current.setCountIn(!current.preferences.countIn);
			case 'metronome':
				if (!current.onSynth) return;
				return current.setMetronome(!current.preferences.metronome);
			case 'notation':
				closeChords();
				return current.toggleNotation();
			case 'zoomIn':
				return zoom(current, 1);
			case 'zoomOut':
				return zoom(current, -1);
			case 'fullscreen':
				return toggleFullscreen();
			case 'keys':
				return void (keysShown = true);
			case 'print':
				return print(current);
			// The drum legend is there while a drum track is shown.
			case 'legend':
				if (!current.tracks[track]?.isPercussion) return;
				return toggle('legend');
			case 'editor':
				return void session?.toggle();
			case 'close':
				if (panel) return close();
				if (chordsView) return closeChords();
				if (session?.clearSelection()) return;
				return clearSelection(current);
		}
	}

	/**
	 * Whether Tab moved the focus since the last click: Space then presses the
	 * button it is on. (`:focus-visible` matches a clicked button too, from the
	 * first key press on.)
	 */
	let tabbed = false;

	/** The key held down whose press was the player's: its repeats are too, or the browser takes them. */
	let taken = '';

	function onkeydown(event: KeyboardEvent) {
		if (!event.repeat) taken = '';
		const inDialog = event.target instanceof Element && event.target.closest('dialog');
		if (event.key === 'Tab' && !inDialog) tabbed = true;
		if (event.defaultPrevented || !player) return;
		// A modal dialog keeps its keys.
		if (inDialog) return;
		// In the editor its keys come first; the others (Space, E…) stay the player's.
		const edit = session?.open ? editorBindingFor(event, session.keys) : null;
		if (edit && session) {
			event.preventDefault();
			session.perform(edit.action, {
				value: edit.value,
				time: event.timeStamp,
				extend: event.shiftKey
			});
			return;
		}
		// Keys scroll what the focus is in, or what was clicked last: not from the dock.
		const { target } = event;
		if (
			isScrollKey(event) &&
			(target === document.body || (target instanceof Element && target.closest('.stage')))
		) {
			player.lookAway();
		}
		const binding = bindingFor(event);
		if (!binding) {
			if (event.repeat && event.code === taken) event.preventDefault();
			return;
		}
		if (binding.action === 'playPause' && tabbed && event.target instanceof HTMLButtonElement) {
			return;
		}
		event.preventDefault();
		taken = event.code;
		run(binding.action, player);
	}

	/** The caret bar's repeat marks for tests: "start", "end:3", "start end:2". */
	const repeatText = (info: BarInfo) =>
		[
			info.repeatStart ? 'start' : '',
			info.repeatCount ? `end:${info.repeatCount}` : '',
			info.endings.length ? `ending:${info.endings.join(',')}` : ''
		]
			.filter(Boolean)
			.join(' ');

	/** The tuner, on the shown track's tuning when it has strings. */
	let tunerHref = $derived.by(() => {
		const track = player?.tracks[player.shown];
		return track?.tuning.length
			? resolve(`/tuner${tunerQuery({ name: track.name, notes: track.tuning })}`)
			: resolve('/tuner');
	});

	/** "+2", "0", "−3". */
	const signed = (semitones: number) =>
		semitones > 0 ? `+${semitones}` : semitones < 0 ? `−${-semitones}` : '0';

	const minutes = (ms: number) => {
		const seconds = Math.max(0, Math.floor(ms / 1000));
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	};
</script>

<svelte:window
	{onkeydown}
	onpointerdown={() => (tabbed = false)}
	onmousedowncapture={(event: MouseEvent) => {
		if (session) session.shift = event.shiftKey;
	}}
/>
<svelte:document onfullscreenchange={readFullscreen} />

<svelte:head>
	<title>{tab.title} · Tabster</title>
</svelte:head>

<div
	bind:this={root}
	class={['player', compact.current && 'compact']}
	data-status={player?.status.phase ?? 'loading'}
	data-audio={player?.status.audio ?? 'loading'}
	data-midi={player?.status.midi ?? 'current'}
	data-playback={player?.status.playback ?? 'stopped'}
	data-time={player?.status.time ?? 0}
	data-end-time={player?.status.endTime ?? 0}
	data-bar={player?.status.bar ?? 0}
	data-track={player?.state.track ?? startState.track}
	data-shown-track={player?.shown ?? startState.track}
	data-track-sounds={player?.tracks.map((track) => track.sound ?? 'own').join(' ') ?? ''}
	data-speed={player?.state.speed ?? startState.speed}
	data-tempo={player?.status.tempo ?? 0}
	data-trainer={player?.training ? `${player.training.speed}:${player.training.repeats}` : 'off'}
	data-follow={(player?.followsScroll ?? true) ? 'on' : 'off'}
	data-pitch={player?.state.pitch ?? startState.pitch}
	data-notation={player?.state.notation ?? startState.notation}
	data-layout={player?.preferences.layout ?? startPreferences.layout}
	data-zoom={player?.preferences.zoom ?? startPreferences.zoom}
	data-fullscreen={fullscreen ? 'on' : 'off'}
	data-loop={player?.looping ? 'on' : 'off'}
	data-selection={player?.selection
		? `${player.selection.start + 1}-${player.selection.end + 1}`
		: ''}
	data-render-count={player?.status.renderCount ?? 0}
	data-save={saving}
	data-editor={session?.open ? 'on' : 'off'}
	data-editable={session?.editable ? 'yes' : 'no'}
	data-caret={session?.caret
		? `${session.caret.bar}:${session.caret.beat}:${session.caret.string}`
		: ''}
	data-caret-fret={session?.caret?.fret ?? ''}
	data-caret-piece={session?.caret?.piece ?? ''}
	data-caret-hit={session?.caret?.piece ? (session.caret.hit ? 'yes' : 'no') : ''}
	data-caret-selection={session?.caret?.selection ?? ''}
	data-caret-duration={session?.caret?.duration ?? ''}
	data-caret-techniques={session?.caret?.techniques.join(' ') ?? ''}
	data-caret-time-signature={session?.caret
		? `${session.caret.barInfo.numerator}/${session.caret.barInfo.denominator}`
		: ''}
	data-caret-tempo={session?.caret?.barInfo.tempo ?? ''}
	data-caret-repeat={session?.caret ? repeatText(session.caret.barInfo) : ''}
	data-bar-count={player?.status.barCount ?? 0}
	data-track-count={player?.tracks.length ?? 0}
	data-caret-instrument={session?.track?.instrumentChange ?? ''}
	data-clipboard={session?.clipboardBeats
		? `beats:${session.clipboardBeats}`
		: (session?.clipboardBars ?? 0)}
	data-draft={session?.draftState ?? (owner?.draft ? 'saved' : 'none')}
	data-source={session?.source ?? 'revision'}
	data-revision={session?.revision.number ?? tab.revision.number}
	data-audio-source={player?.source ?? 'synth'}
	data-media-time={player?.status.mediaTime ?? 0}
	data-media-rate={player?.status.mediaRate ?? 1}
	data-sync-count={player?.syncSource?.sync.length ?? 0}
	data-sync-save={syncSave}
	data-theme={appearance.shade}
	data-chords={(player?.preferences.detectChords ?? startPreferences.detectChords) ? 'on' : 'off'}
	data-view={chordsView ? 'chords' : 'notation'}
>
	<header class="top">
		{#if owner}
			<a class="button ghost icon" href={resolve('/')} aria-label="Library" title="Library">
				<Icon name="arrow-left" />
			</a>
		{/if}
		<div class="heading">
			<h1>{tab.title}</h1>
			{#if tab.artist}
				<p class="artist">{tab.artist}</p>
			{/if}
		</div>
		{#if !compact.current}
			{@render star?.()}
		{/if}
		{#if player}
			{#if !compact.current}
				<div class="tools">
					<Popover
						bind:this={viewMenu}
						title="View"
						open={panel === 'view'}
						ontoggle={() => toggle('view')}
						onclose={close}
						align="end"
						label="View"
						hint="Tab or sheet, chords, layout, zoom and theme"
					>
						{#snippet button()}
							<Icon name="view" />
							<span class="bar-label" aria-hidden="true">View</span>
							<Icon name="chevron-down" size={14} />
						{/snippet}
						{@render notationSwitch(player)}
						{@render viewOptions(player)}
					</Popover>
					{@render drumLegend(player)}
					{@render editButton(player)}
					<Popover
						title={downloads ? 'Download' : 'More'}
						open={panel === 'more'}
						ontoggle={() => toggle('more')}
						onclose={close}
						align="end"
						label="More"
						hint="Print, download, revisions and more"
						icon
					>
						{#snippet button()}<Icon name="more" />{/snippet}
						{@render tabMenu(player)}
					</Popover>
				</div>
			{/if}
		{/if}
	</header>

	{@render notice?.()}

	{#if saving === 'error'}
		<p class="band problem" role="alert">
			The player’s settings could not be saved.
			<button type="button" onclick={() => retrySaves()}>Try again</button>
		</p>
	{/if}

	{#if fileExport.running}
		<p class="band">
			<span role="status">
				Making the {EXPORTS[fileExport.running.format].label} file…
				{Math.round(fileExport.running.progress * 100)}%
			</span>
			<button type="button" onclick={() => fileExport.cancel()}>Cancel</button>
		</p>
	{:else if fileExport.failure}
		<p class="band problem" role="alert">
			{fileExport.failure}
			<button
				type="button"
				class="ghost icon"
				aria-label="Dismiss"
				onclick={() => (fileExport.failure = null)}
			>
				<Icon name="x" />
			</button>
		</p>
	{/if}

	{#if player?.sourceNotice}
		<p class="band problem" role="alert">
			{player.sourceNotice}
			<button
				type="button"
				class="ghost icon"
				aria-label="Dismiss"
				onclick={() => player && (player.sourceNotice = null)}
			>
				<Icon name="x" />
			</button>
		</p>
	{/if}

	{#if syncing && player && !session?.open}
		<SyncEditor {player} saving={syncSave} onclose={() => (syncing = false)} />
	{/if}

	{#if session?.open}
		<EditorToolbar
			{session}
			panel={isEditorPanel(panel) ? panel : null}
			ontoggle={toggle}
			onclose={close}
			compact={compact.current}
		/>
	{:else if session?.hasDraft || session?.error}
		<p class="band" role="status">
			{#if session.hasDraft}
				This tab has an unsaved draft{#if session.olderDraft}
					{session.olderDraft.number === null
						? ' made from a revision that has since been deleted'
						: ` made from revision ${session.olderDraft.number}`}{/if}. The player plays revision
				{session.revision.number}.
				<button type="button" disabled={session.loading} onclick={() => session?.enter()}>
					Open the draft
				</button>
			{/if}
			{#if session.error}<span class="failure">{session.error}</span>{/if}
		</p>
	{/if}

	<div class="stage">
		<div class="viewport" bind:this={viewport}>
			<div class="sheet">
				<div class="selection" aria-hidden="true">
					{#each player?.selectionRects ?? [] as rect, index (index)}
						<div
							style:left="{rect.x}px"
							style:top="{rect.y}px"
							style:width="{rect.w}px"
							style:height="{rect.h}px"
						></div>
					{/each}
				</div>
				{#if session?.open}
					<div class="editing" aria-hidden="true">
						{#each session.marks as rect, index (index)}
							<div
								class="mark"
								style:left="{rect.x}px"
								style:top="{rect.y}px"
								style:width="{rect.w}px"
								style:height="{rect.h}px"
							></div>
						{/each}
						{#each session.selectionRects as rect, index (index)}
							<div
								class="selected-beats"
								style:left="{rect.x}px"
								style:top="{rect.y}px"
								style:width="{rect.w}px"
								style:height="{rect.h}px"
							></div>
						{/each}
						{#if session.caretRects}
							{@const { column, string } = session.caretRects}
							<div
								class="caret-beat"
								style:left="{column.x}px"
								style:top="{column.y}px"
								style:width="{column.w}px"
								style:height="{column.h}px"
							></div>
							{#if string}
								<div
									class="caret-string"
									style:left="{string.x}px"
									style:top="{string.y}px"
									style:width="{string.w}px"
									style:height="{string.h}px"
								></div>
							{/if}
						{/if}
					</div>
				{/if}
				<div class="alphatab" bind:this={element} aria-label="Notation" role="img"></div>
				{#if player}
					<NotationOverlay overlay={player.overlay} scale={player.preferences.zoom / 100} />
					{@render pitchShift(player)}
				{/if}
				{#if player?.chordLabels.length}
					<ol class="suggestions" aria-label="Detected chords">
						{#each player.chordLabels as label (`${label.bar}:${label.x}`)}
							<li
								style:left="{label.x}px"
								style:top="{label.y}px"
								style:font-size="{(CHORD_TEXT.size * player.preferences.zoom) / 100}px"
								style:font-weight={CHORD_TEXT.weight}
							>
								{label.name}
							</li>
						{/each}
					</ol>
				{/if}
			</div>
			{#if player?.status.phase === 'error'}
				<p class="notice error" role="alert">{player.status.error}</p>
			{:else if player?.status.phase !== 'ready'}
				<p class="notice" role="status">Loading the tab…</p>
			{/if}
		</div>
		{#if chordsView && player}
			<ChordSheet {player} title={tab.title} artist={tab.artist} onclose={closeChords} />
		{/if}
		<div
			class="video"
			bind:this={video}
			hidden={!player?.sources.some(
				(option) => option.key === player?.source && option.kind === 'youtube'
			)}
			aria-label="Video"
			role="region"
		></div>
	</div>

	<footer class={['dock opens-up', player && !player.onSynth && 'recording']}>
		{#if player && compact.current}
			{#if player.selection || (player.status.audio !== 'ready' && player.status.phase !== 'error')}
				<div class="readout">
					{@render selected(player)}
					{@render audioStatus(player)}
				</div>
			{/if}
			<div class="group left">
				{@render playButton(player)}
				{@render position(player)}
				{@render tracks(player)}
			</div>
			<div class="group right">
				{@render loop(player)}
				<SpeedControl
					{player}
					open={panel === 'speed'}
					ontoggle={() => toggle('speed')}
					onclose={close}
				/>
				<button
					type="button"
					bind:this={sheetButton}
					class="ghost icon"
					aria-haspopup="dialog"
					aria-label="More"
					title="Sound, view and tab controls"
					onclick={() => {
						close();
						more = true;
					}}
				>
					<Icon name="sliders" />
				</button>
			</div>
		{:else if player}
			<div class="group left">
				{@render playButton(player)}
				{@render position(player)}
				{@render tracks(player)}
				{@render audioStatus(player)}
			</div>
			<div class="group centre">
				{@render loop(player)}
				{@render selected(player)}
				{@render sections(player)}
				<SpeedControl
					{player}
					open={panel === 'speed'}
					ontoggle={() => toggle('speed')}
					onclose={close}
				/>
				{@render practiceControls(player)}
			</div>
			<div class="group right">
				{@render volume(player)}
				{@render soundSource(player)}
				{@render mixer(player)}
			</div>
		{/if}
	</footer>
</div>

{#if more && player}
	<Sheet title="Player controls" onclose={closeMore}>
		<section aria-label="Sound">
			<h3 class="overline">Sound</h3>
			<div class="controls">
				{@render soundSource(player)}
				{@render volume(player)}
				{@render sections(player)}
				{@render practiceControls(player)}
				{@render mixer(player)}
			</div>
		</section>
		<section aria-label="View">
			<h3 class="overline">View</h3>
			<div class="controls">
				{@render notationSwitch(player)}
				{@render drumLegend(player)}
			</div>
			{@render viewOptions(player)}
		</section>
		<section aria-label="This tab">
			<h3 class="overline">This tab</h3>
			{#if star || owner}
				<div class="controls">
					{@render star?.()}
					{@render editButton(player)}
				</div>
			{/if}
			{@render tabMenu(player)}
		</section>
	</Sheet>
{/if}

{#snippet playButton(current: TabPlayer)}
	{@const { phase, audio, playback } = current.status}
	{@const playing = playback === 'playing' || current.starting}
	<button
		type="button"
		class="play"
		aria-label={playing ? 'Pause' : 'Play'}
		title={`Play or pause (${keyLabel('playPause')}); ${keyLabel('toLoopStart')} goes back to the start`}
		disabled={audio === 'error' || (audio === 'loading' && phase === 'error')}
		onclick={() => current.playPause()}
	>
		<Icon name={playing ? 'pause' : 'play'} size={18} />
	</button>
{/snippet}

{#snippet position(current: TabPlayer)}
	<p class="position" aria-label="Position">
		<span class="time">
			<strong>{minutes(current.status.time)}</strong>
			<span class="more">/ {minutes(current.status.endTime)}</span>
		</span>
		<span class="bars">
			<span class="more">Bar</span>
			{Math.min(current.status.bar + 1, current.status.barCount)} / {current.status.barCount}
		</span>
	</p>
{/snippet}

{#snippet tracks(current: TabPlayer)}
	<div class="track">
		<TrackPicker
			player={current}
			open={panel === 'tracks'}
			ontoggle={() => toggle('tracks')}
			onclose={close}
		/>
	</div>
{/snippet}

{#snippet audioStatus(current: TabPlayer)}
	{#if current.status.phase === 'error'}
		<!-- A tab that could not be loaded gets no sounds; the notation's place says why. -->
	{:else if current.status.audio === 'loading'}
		<span class="audio" role="status">
			{#if current.onSynth && current.status.soundFont === 1}
				Preparing<span class="what">&#32;sounds</span>…
			{:else if current.onSynth}
				Loading<span class="what">&#32;sounds</span>… {Math.floor(current.status.soundFont * 100)}%
			{:else}
				Loading the audio…
			{/if}
		</span>
	{:else if current.status.audio === 'error'}
		<span class="audio failure" role="alert">
			{current.status.soundsError ?? current.status.error}
			{#if current.status.soundsError}
				<button type="button" onclick={() => current.retrySounds()}>Try again</button>
			{/if}
		</span>
	{/if}
{/snippet}

{#snippet loop(current: TabPlayer)}
	<button
		type="button"
		bind:this={loopButton}
		class="ghost"
		aria-label="Loop"
		aria-pressed={current.looping}
		title={compact.current
			? 'Loop; hold a bar, then drag, to select bars'
			: `Loop (${keyLabel('loop')}); drag across bars to select them`}
		onclick={() => current.setLooping(!current.looping)}
	>
		<Icon name="loop" />
		<span class="dock-label" aria-hidden="true">Loop</span>
	</button>
{/snippet}

{#snippet selected(current: TabPlayer)}
	{#if current.selection}
		<span class="selected">
			<span class="more">Bars</span>
			{current.selection.start + 1}–{current.selection.end + 1}
			<button
				type="button"
				class="ghost icon"
				aria-label="Clear the selection"
				title={`Clear the selection (${keyLabel('close')})`}
				onclick={() => clearSelection(current)}
			>
				<Icon name="x" size={14} />
			</button>
		</span>
	{/if}
{/snippet}

{#snippet sections(current: TabPlayer)}
	{#if current.sections.length}
		<SectionMenu
			player={current}
			open={panel === 'sections'}
			ontoggle={() => toggle('sections')}
			onclose={close}
			onjump={(bar: number) => (session?.open ? session : current).goToBar(bar)}
			onchosen={closeMore}
		/>
	{/if}
{/snippet}

{#snippet drumLegend(current: TabPlayer)}
	{#if current.tracks[current.state.track]?.isPercussion}
		<DrumLegend
			player={current}
			open={panel === 'legend'}
			ontoggle={() => toggle('legend')}
			onclose={close}
		/>
	{/if}
{/snippet}

{#snippet notationSwitch(current: TabPlayer)}
	<div class="segmented" role="group" aria-label="Notation">
		{#each ['tab', 'score', 'both'] as const as notation (notation)}
			<button
				type="button"
				aria-pressed={current.state.notation === notation}
				title={notation === 'both'
					? 'Tab and sheet'
					: `${NOTATION_LABELS[notation]} (${keyLabel('notation')})`}
				onclick={() => {
					// The chords view would hide what was chosen.
					chordsView = false;
					current.setNotation(notation);
				}}
			>
				{NOTATION_LABELS[notation]}
			</button>
		{/each}
	</div>
{/snippet}

<!-- How the notation looks: chords, layout, zoom, theme. -->
{#snippet viewOptions(current: TabPlayer)}
	{@const viewDisabled = current.status.phase !== 'ready' || (session?.open ?? false)}
	<ul class="menu" aria-label="Chords">
		<li>
			<button
				type="button"
				aria-pressed={current.preferences.detectChords}
				title="Chord names above the tab, from the notes every track plays"
				onclick={() => current.setDetectChords(!current.preferences.detectChords)}
			>
				<Icon name="chords" />
				Detect chords
			</button>
		</li>
		<li>
			<button
				type="button"
				aria-pressed={chordsView}
				title="The song's chords and lyrics, with a capo and print"
				disabled={viewDisabled}
				onclick={() => {
					chordsView = !chordsView;
					closeMore();
				}}
			>
				<Icon name="list" />
				Chords view
			</button>
		</li>
	</ul>
	<hr class="menu-rule" />
	<label class="setting">
		<span>Layout</span>
		<select
			aria-label="Layout"
			value={current.preferences.layout}
			onchange={(event) => current.setLayout(event.currentTarget.value as Layout)}
		>
			{#each LAYOUTS as layout (layout)}
				<option value={layout}>{LAYOUT_LABELS[layout]}</option>
			{/each}
		</select>
	</label>
	<label class="setting">
		<span>Zoom</span>
		<select
			aria-label="Zoom"
			value={current.preferences.zoom}
			onchange={(event) => current.setZoom(Number(event.currentTarget.value))}
		>
			{#each ZOOMS as step (step)}
				<option value={step}>{step}%</option>
			{/each}
		</select>
	</label>
	{#if canFullscreen}
		<ul class="menu">
			<li>
				<button
					type="button"
					aria-pressed={fullscreen}
					onclick={() => {
						closeMore();
						toggleFullscreen();
					}}
				>
					<Icon name="fullscreen" />
					Full screen
					{#if !compact.current}
						<kbd class="end" aria-hidden="true">{keyLabel('fullscreen')}</kbd>
					{/if}
				</button>
			</li>
		</ul>
	{/if}
	<hr class="menu-rule" />
	<AppearanceControls />
{/snippet}

{#snippet editButton(current: TabPlayer)}
	{#if owner}
		<button
			type="button"
			aria-label="Edit"
			aria-pressed={session?.open ?? false}
			title={`Tab editor (${keyLabel('editor')})`}
			disabled={!session || current.status.phase !== 'ready' || session.loading}
			onclick={() => {
				closeMore();
				void session?.toggle();
			}}
		>
			<Icon name="edit" />
			<span class="bar-label" aria-hidden="true">Edit</span>
		</button>
	{/if}
{/snippet}

<!-- What to do with the tab: print, downloads, revisions, tuner, and the owner's rows. -->
{#snippet tabMenu(current: TabPlayer)}
	{#if downloads}
		<div class="drill">
			<button
				type="button"
				class="ghost icon"
				aria-label="Back"
				onclick={() => {
					fromDownloads = true;
					downloads = false;
				}}
				{@attach focus}
			>
				<Icon name="chevron-left" />
			</button>
			<span>Download</span>
		</div>
		<DownloadList
			player={current}
			job={fileExport}
			title={tab.title}
			artist={tab.artist}
			originalHref={fileHref}
			originalExtension={extension}
		/>
	{:else}
		<ul class="menu">
			<li>
				<button
					type="button"
					title={chordsView ? 'Print the chords' : 'Print the notation'}
					disabled={current.status.phase !== 'ready'}
					onclick={() => {
						closeMore();
						print(current);
					}}
				>
					<Icon name="print" />
					Print
					{#if !compact.current}
						<kbd class="end" aria-hidden="true">{keyLabel('print')}</kbd>
					{/if}
				</button>
			</li>
			<li>
				<button type="button" onclick={() => (downloads = true)} {@attach refocus}>
					<Icon name="download" />
					Download
					<span class="end" aria-hidden="true"><Icon name="chevron-right" size={14} /></span>
				</button>
			</li>
			{#if owner}
				<li>
					<a
						class="button"
						href={resolve('/tab/[id]/revisions', { id: String(tab.id) })}
						title="Every revision of this tab: compare, restore, download, delete"
					>
						<Icon name="history" />
						Revisions
					</a>
				</li>
				<li>
					<a class="button" href={tunerHref} title="Tune to this track’s strings">
						<Icon name="tuner" />
						Tuner
					</a>
				</li>
			{/if}
			{#if !compact.current}
				<li>
					<button
						type="button"
						onclick={() => {
							close();
							keysShown = true;
						}}
					>
						<Icon name="keyboard" />
						Player keys
						<kbd class="end" aria-hidden="true">{keyLabel('keys')}</kbd>
					</button>
				</li>
			{/if}
		</ul>
		{#if extras}
			<hr class="menu-rule" />
			{@render extras(closeMore, session)}
		{/if}
	{/if}
{/snippet}

<!-- What plays: the synth, the file's audio or attached audio, and its sync. -->
{#snippet soundSource(current: TabPlayer)}
	<SourcePicker
		player={current}
		open={panel === 'source'}
		ontoggle={() => toggle('source')}
		onclose={close}
		onmanage={owner
			? () => {
					closeMore();
					managing = true;
				}
			: undefined}
	/>
	{#if owner && current.syncSource && !session?.open}
		<button
			type="button"
			class="ghost"
			aria-label="Sync"
			aria-pressed={syncing}
			title="Sync this audio with the tab"
			onclick={() => {
				closeMore();
				syncing = !syncing;
			}}
		>
			<Icon name="sync" />
			<span class="dock-label" aria-hidden="true">Sync</span>
		</button>
	{/if}
{/snippet}

{#snippet volume(current: TabPlayer)}
	{#if !current.onSynth}
		<label class="volume" title="Audio volume">
			<Icon name="volume" />
			<input
				type="range"
				aria-label="Audio volume"
				min={VOLUME_LIMITS.min}
				max={VOLUME_LIMITS.max}
				value={current.preferences.audioVolume}
				oninput={(event) => current.setAudioVolume(Number(event.currentTarget.value))}
			/>
		</label>
	{/if}
{/snippet}

<!-- Practice with the synth: the shown track solo or mute, count-in, metronome. -->
{#snippet practiceControls(current: TabPlayer)}
	{@const synthOnly = current.onSynth ? '' : ' (synth only)'}
	{@const mix = current.mixer[current.shown]}
	<button
		type="button"
		class="ghost"
		aria-label="Solo"
		aria-pressed={mix?.solo ?? false}
		title={`Solo the shown track (${keyLabel('solo')})${synthOnly}`}
		disabled={!current.onSynth}
		onclick={() => run('solo', current)}
	>
		<Icon name="solo" />
		<span class="dock-label" aria-hidden="true">Solo</span>
	</button>
	<button
		type="button"
		class="ghost"
		aria-label="Mute"
		aria-pressed={mix?.mute ?? false}
		title={`Mute the shown track (${keyLabel('mute')})${synthOnly}`}
		disabled={!current.onSynth}
		onclick={() => run('mute', current)}
	>
		<Icon name="mute" />
		<span class="dock-label" aria-hidden="true">Mute</span>
	</button>
	<button
		type="button"
		class="ghost"
		aria-label="Count-in"
		aria-pressed={current.preferences.countIn}
		title={`Count-in (${keyLabel('countIn')})${synthOnly}`}
		disabled={!current.onSynth}
		onclick={() => current.setCountIn(!current.preferences.countIn)}
	>
		<Icon name="count-in" />
		<span class="dock-label" aria-hidden="true">Count-in</span>
	</button>
	<button
		type="button"
		class="ghost"
		aria-label="Metronome"
		aria-pressed={current.preferences.metronome}
		title={`Metronome (${keyLabel('metronome')})${synthOnly}`}
		disabled={!current.onSynth}
		onclick={() => current.setMetronome(!current.preferences.metronome)}
	>
		<Icon name="metronome" />
		<span class="dock-label" aria-hidden="true">Metronome</span>
	</button>
{/snippet}

<!-- The pitch shift, over the tuning letters it moves (where Songsterr has it). -->
{#snippet pitchShift(current: TabPlayer)}
	{@const { pitch } = current.state}
	{#if current.pitchPlace && !chordsView}
		<div
			class={['pitch-place', pitch !== 0 && 'shifted']}
			style:left="{current.pitchPlace.x}px"
			style:top="{current.pitchPlace.y}px"
			style:--height="{current.pitchPlace.height}px"
		>
			<Popover
				title="Pitch"
				open={panel === 'pitch' && current.onSynth}
				ontoggle={() => toggle('pitch')}
				onclose={close}
				label={`Pitch ${signed(pitch)}`}
				hint={`Pitch shift in semitones${current.onSynth ? '' : ' (synth only)'}`}
				disabled={!current.onSynth}
			>
				{#snippet button()}
					{#if pitch === 0}
						<Icon name="pitch" />
					{:else}
						<span aria-hidden="true">{signed(pitch)}</span>
					{/if}
				{/snippet}
				<div class="pitch" role="group" aria-label="Pitch">
					<button
						type="button"
						class="icon"
						aria-label="Pitch down"
						title="Pitch down a semitone"
						disabled={pitch <= PITCH_LIMITS.min}
						onclick={() => current.setPitch(pitch - 1)}
					>
						<Icon name="minus" />
					</button>
					<output aria-label="Pitch shift" title="Pitch shift in semitones">
						{signed(pitch)}
					</output>
					<button
						type="button"
						class="icon"
						aria-label="Pitch up"
						title="Pitch up a semitone"
						disabled={pitch >= PITCH_LIMITS.max}
						onclick={() => current.setPitch(pitch + 1)}
					>
						<Icon name="plus" />
					</button>
					<button
						type="button"
						class="ghost"
						disabled={pitch === 0}
						onclick={() => current.setPitch(0)}
					>
						Reset
					</button>
				</div>
			</Popover>
		</div>
	{/if}
{/snippet}

{#snippet mixer(current: TabPlayer)}
	<Mixer
		player={current}
		open={panel === 'mixer' && current.onSynth}
		ontoggle={() => toggle('mixer')}
		onclose={close}
		disabled={!current.onSynth}
	/>
{/snippet}

{#if session?.asking && session.olderDraft}
	{@const older = session.olderDraft}
	<Dialog title="Draft from another revision" onclose={() => session && (session.asking = false)}>
		<p class="older">
			{older.number === null
				? 'This draft was made from a revision that has since been deleted.'
				: `This draft was made from revision ${older.number}.`}
			Revision {session.revision.number} is the current one now, so saving the draft as a revision would
			undo what changed in between.
		</p>
		<div class="choices">
			<button type="button" onclick={() => session && (session.asking = false)}>Cancel</button>
			<button type="button" class="danger" onclick={() => session?.discardOlderDraft()}>
				Discard the draft
			</button>
			<button type="button" onclick={() => session?.openOlderDraft()}>Open the draft</button>
		</div>
	</Dialog>
{/if}

{#if session?.losing}
	{@const cancel = () => session && (session.losing = null)}
	<Dialog title="This tab has changes the editor cannot keep" onclose={cancel}>
		<div class="older">
			<p>The editor saves as Guitar Pro 7, and not everything in this tab goes into its file:</p>
			<ul class="losing">
				{#each session.losing as change (change)}
					<li>{change}</li>
				{/each}
			</ul>
			<p>
				Revision {session.revision.number}, the file as it is now, stays in Revisions whatever you
				edit.
			</p>
		</div>
		<div class="choices">
			<button type="button" onclick={cancel}>Cancel</button>
			<button type="button" onclick={() => session?.enter(true)}>Edit anyway</button>
		</div>
	</Dialog>
{/if}

{#if session?.conflict}
	{@const { revision, draft } = session.conflict}
	{@const base = session.draftBase}
	{@const later = () => session && (session.conflict = null)}
	<Dialog title="This tab changed elsewhere" onclose={later}>
		<div class="older">
			{#if draft}
				<p>
					A newer draft of this tab was saved in another window or browser. A tab has one draft, so
					only that one or your edits here can stay.
				</p>
			{/if}
			{#if revision.id !== session.revision.id}
				<p>
					Revision {revision.number} is the current one now: it was made current in another window or
					browser. Your edits here were made from
					{base === null ? 'a revision that has since been deleted' : `revision ${base}`}, so saving
					them as a revision would undo what changed in between.
				</p>
			{/if}
			{#if session.error}<p class="problem" role="alert">{session.error}</p>{/if}
		</div>
		<div class="choices">
			<button type="button" onclick={later}>Cancel</button>
			<button
				type="button"
				class="danger"
				disabled={session.busy}
				onclick={() => session?.takeTheirs()}
			>
				{draft ? 'Load the newer draft' : `Load revision ${revision.number}`}
			</button>
			<button type="button" disabled={session.busy} onclick={() => session?.keepMine()}>
				Keep my edits
			</button>
		</div>
	</Dialog>
{/if}

{#if keysShown}
	<Dialog title="Player keys" onclose={() => (keysShown = false)}>
		<dl class="keys">
			{#each keyRows as row (row.action)}
				<dt>
					{#each row.keys as key (key)}<kbd>{key}</kbd>{/each}
				</dt>
				<dd>{row.label}</dd>
			{/each}
			<dt>Drag</dt>
			<dd>Select bars to loop</dd>
			<dt>Double click</dt>
			<dd>Play from that beat</dd>
		</dl>
		<div class="buttons">
			<button type="button" onclick={() => (keysShown = false)}>Close</button>
		</div>
	</Dialog>
{/if}

{#if managing && owner}
	<AudioDialog
		tabId={tab.id}
		{audio}
		onclose={() => (managing = false)}
		onchange={() => invalidate('app:audio')}
	/>
{/if}

<style>
	.player {
		display: flex;
		flex-direction: column;
		height: 100%;
		min-height: 20rem;
	}

	/* Over the whole screen there is no page behind it. */
	.player:fullscreen {
		background: var(--bg);
	}

	.keys {
		display: grid;
		grid-template-columns: max-content 1fr;
		gap: 0.375rem 1rem;
		max-height: 60dvh;
		margin: 0;
		overflow: auto;
		font-size: var(--size-s);
	}

	/* The list takes the dialog's focus, so the arrow keys scroll it; it is not a control. */
	.keys:focus-visible {
		outline: none;
	}

	.keys dt {
		display: flex;
		gap: 0.25rem;
		color: var(--text-2);
	}

	.keys dd {
		margin: 0;
	}

	/* ---- The top bar: the tab, how it is shown ---- */
	.top {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		min-height: 3.25rem;
		padding: 0.375rem 0.75rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}

	.heading {
		display: flex;
		flex: 0 1 auto;
		flex-direction: column;
		min-width: 4rem;
		margin-left: 0.25rem;
		line-height: 1.25;
	}

	h1 {
		overflow: hidden;
		font-size: var(--size-l);
		font-weight: 600;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.artist {
		align-self: flex-start;
		max-width: 100%;
		overflow: hidden;
		color: var(--text-2);
		font-size: var(--size-s);
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.tools {
		display: flex;
		flex: none;
		align-items: center;
		gap: 0.5rem;
		margin-left: auto;
	}

	/* ---- Notices under the top bar ---- */
	.band {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.375rem var(--gap);
		padding: 0.375rem 0.75rem 0.375rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text-2);
	}

	.band.problem {
		justify-content: space-between;
		color: var(--danger);
	}

	.failure {
		color: var(--danger);
	}

	/* ---- The notation, with a YouTube video over its corner ---- */
	.stage {
		position: relative;
		display: flex;
		flex: 1;
		flex-direction: column;
		min-height: 0;
	}

	.viewport {
		position: relative;
		/* alphaTab's cursor sits at z-index 1000: keep it under the panels. */
		isolation: isolate;
		flex: 1;
		min-height: 0;
		overflow: auto;
		background: var(--tab-bg);
		color: var(--tab-ink);
	}

	.sheet {
		/*
		 * Songsterr's room at the sides, a share of the window, less the 20px alphaTab leaves itself:
		 * on a phone that is all there is.
		 */
		--side: max(0px, 4.4% - 20px);
		position: relative;
		margin-inline: var(--side);
		/* Drags select bars; they must not select text. */
		user-select: none;
		/* A long press selects bars (touch.ts): no callout; double taps are the player's, not zoom. */
		-webkit-touch-callout: none;
		touch-action: manipulation;
	}

	/*
	 * One endless line runs from edge to edge. It is moved there, not widened: alphaTab draws again
	 * when its width changes.
	 */
	.player[data-layout='horizontal'] .sheet {
		left: calc(-1 * var(--side));
	}

	.selection > div {
		position: absolute;
		border-radius: var(--radius-s);
		background: var(--tab-selection);
		box-shadow: inset 0 -2px 0 var(--tab-selection-edge);
	}

	.editing > div {
		position: absolute;
	}

	/* Detected chord names, over the room alphaTab leaves above each line. */
	.suggestions {
		margin: 0;
		padding: 0;
		list-style: none;
		pointer-events: none;
	}

	.suggestions li {
		position: absolute;
		color: var(--tab-chord);
		font-family: var(--font);
		line-height: 1;
		white-space: nowrap;
	}

	.mark {
		background: var(--tab-bar-warning);
	}

	.selected-beats {
		border: 1px solid var(--tab-notes-edge);
		border-radius: var(--radius-s);
		background: var(--tab-notes);
	}

	.caret-beat {
		border-radius: var(--radius-s);
		background: var(--tab-caret-beat);
	}

	.caret-string {
		border: 2px solid var(--tab-caret);
		border-radius: var(--radius-s);
		background: var(--tab-caret-string);
	}

	.notice {
		position: absolute;
		top: 1rem;
		left: 50%;
		padding: 0.5rem 0.875rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text-2);
		transform: translateX(-50%);
	}

	.notice.error {
		color: var(--danger);
	}

	/* YouTube asks for a player of 200 by 200 pixels at least. */
	.video {
		position: absolute;
		right: 1rem;
		bottom: 1rem;
		z-index: 10;
		width: 356px;
		max-width: calc(100% - 2rem);
		height: 200px;
		overflow: hidden;
		border: 1px solid var(--border);
		border-radius: var(--radius-l);
		background: var(--surface-2);
		box-shadow: var(--shadow);
	}

	.video[hidden] {
		display: none;
	}

	.video :global(.youtube),
	.video :global(iframe) {
		width: 100%;
		height: 100%;
		border: 0;
	}

	/* ---- The dock: playback ---- */
	.dock {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.25rem 1rem;
		min-height: 3.75rem;
		padding: 0.5rem 1rem;
		border-top: 1px solid var(--border);
		background: var(--surface);
	}

	.group {
		display: flex;
		align-items: center;
		gap: 0.25rem;
	}

	/* The track's button gets the room to spare; without any, its name gives way. */
	.group.left {
		flex: 3 1 0;
		min-width: 12rem;
	}

	.group.right {
		flex: 1 1 0;
		justify-content: flex-end;
	}

	.track {
		display: flex;
		min-width: 0;
		margin-left: 0.5rem;
	}

	.track > :global(.popover),
	.track > :global(.popover > button) {
		min-width: 0;
	}

	.play {
		flex: none;
		width: 2.5rem;
		height: 2.5rem;
		min-height: 0;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: var(--accent);
		color: var(--accent-text);
	}

	.play:hover:not(:disabled) {
		background: var(--accent-hover);
	}

	.position {
		display: flex;
		flex-direction: column;
		margin-left: 0.625rem;
		color: var(--text-3);
		line-height: 1.25;
		white-space: nowrap;
	}

	.position strong {
		color: var(--text);
		font-size: var(--size-l);
		font-weight: 600;
	}

	.bars {
		font-size: var(--size-s);
	}

	/* One line, whose room the track's button gives; what went wrong may take more. */
	.audio {
		flex: none;
		margin-left: 0.5rem;
		color: var(--text-2);
		font-size: var(--size-s);
		white-space: nowrap;
	}

	.audio.failure {
		flex: 1 1 4.5rem;
		min-width: 4.5rem;
		white-space: normal;
	}

	.selected {
		display: inline-flex;
		align-items: center;
		gap: 0.125rem;
		padding-left: 0.5rem;
		border-radius: var(--radius);
		background: var(--accent-soft);
		color: var(--accent);
		font-size: var(--size-s);
		font-weight: 600;
		white-space: nowrap;
	}

	.selected button {
		width: 1.5rem;
		min-height: 1.5rem;
		color: inherit;
	}

	/* What a dock button says and shows beside its icon. */
	.dock :global(.dock-value),
	section :global(.dock-value) {
		color: var(--text);
		font-weight: 600;
	}

	.dock :global([aria-pressed='true'] .dock-value) {
		color: inherit;
	}

	.volume {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		margin-right: 0.25rem;
		color: var(--text-2);
	}

	.volume input {
		width: 5.5rem;
	}

	/* Over alphaTab's cursors, whose z-index is 1000 and more. */
	.pitch-place {
		position: absolute;
		z-index: 1010;
		/* A line of text would be taller than the small button, and put it lower. */
		display: flex;
	}

	/* Sized as the notation is, in its pixels. */
	.pitch-place > :global(.popover > button) {
		min-width: calc(var(--height) * 1.2);
		min-height: 0;
		height: var(--height);
		padding: 0 calc(var(--height) * 0.2);
		border-radius: var(--radius-s);
		background: var(--tab-bg);
		color: var(--text-2);
		font-size: calc(var(--height) * 0.55);
		font-weight: 600;
	}

	.pitch-place > :global(.popover > button > .icon) {
		max-width: calc(var(--height) * 0.6);
		max-height: calc(var(--height) * 0.6);
	}

	.pitch-place.shifted > :global(.popover > button) {
		border-color: transparent;
		background: var(--accent-soft);
		color: var(--accent);
	}

	.pitch {
		display: flex;
		align-items: center;
		gap: 0.375rem;
	}

	.pitch output {
		min-width: 2.25rem;
		font-size: var(--size-l);
		font-weight: 600;
		text-align: center;
	}

	.pitch .ghost {
		margin-left: 0.5rem;
	}

	/* ---- Menus ---- */
	.segmented button {
		flex: 1;
	}

	.setting {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1.5rem;
		padding-left: 0.5rem;
	}

	.setting select {
		min-width: 7.5rem;
	}

	.drill {
		display: flex;
		align-items: center;
		gap: 0.25rem;
		font-weight: 600;
	}

	.older {
		margin-bottom: 1rem;
	}

	.losing {
		margin: 0.5rem 0;
		padding-left: 1.25rem;
	}

	.choices {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.5rem;
	}

	/* The sheet's sections (a phone). */
	section {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.375rem;
	}

	section .controls :global(button.ghost) {
		border-color: var(--border);
		color: var(--text);
	}

	/* A narrower window: the buttons keep their icons and lose their words. */
	@media (max-width: 88em) {
		.dock :global(.dock-label) {
			display: none;
		}
	}

	/* A recording's name, volume and sync need the words' room sooner. */
	@media (max-width: 104em) {
		.dock.recording :global(.dock-label) {
			display: none;
		}
	}

	/* Then its name gives way to the track's, from the whole of it at 1000 pixels. */
	.dock.recording :global(.current) {
		max-width: clamp(5rem, 80vw - 40rem, 10rem);
	}

	@media (max-width: 75em) {
		.dock {
			gap: 0.25rem 0.5rem;
			padding-inline: 0.75rem;
		}

		.dock :global(button.ghost) {
			padding-inline: 0.375rem;
		}

		.dock .volume input {
			width: 4rem;
		}
	}

	@media (max-width: 56.25em) {
		.top :global(.bar-label),
		.dock.recording :global(.current) {
			display: none;
		}
	}

	/* What only works on the synth goes while a recording plays. */
	@media (max-width: 65em) {
		.dock.recording .group.centre > button:disabled,
		.dock.recording .group.right :global(button:disabled) {
			display: none;
		}
	}

	/* The track's button has less to give. */
	@media (max-width: 60em) {
		.player:not(.compact) .audio .what {
			display: none;
		}
	}

	/* One row still, of what cannot be told without. */
	@media (max-width: 52.5em) {
		.player:not(.compact) .more,
		.dock :global(.current) {
			display: none;
		}
	}

	/* The last widths before `compact`: the buttons stand closer. */
	@media (max-width: 46.25em) {
		.player:not(.compact) .group {
			gap: 0.125rem;
		}

		.player:not(.compact) .dock :global(button.ghost) {
			padding-inline: 0.25rem;
		}

		.dock .volume input {
			width: 3rem;
		}
	}

	/* Compact (a phone, see `compact`): one header row, the transport's main
	   buttons along the bottom where a thumb reaches, the rest in the sheet. */
	/* As low as the screen, or large system text would push the dock out of it. */
	.player.compact {
		min-height: 0;
	}

	.compact .top {
		min-height: 2.75rem;
		padding: 0.25rem 0.5rem;
	}

	.compact .heading {
		flex: 1 1 0;
		min-width: min(4rem, 22vw);
	}

	/* Small to see, 44 pixels to tap. */
	.compact .pitch-place > :global(.popover > button)::after {
		position: absolute;
		inset: -0.75rem;
		content: '';
	}

	/* Clearing the selection: 24 pixels to see, 44 to tap. */
	.compact .selected button {
		--tap-x: 0.625rem;
		--tap-y: 0.625rem;
	}

	.compact .dock {
		flex-wrap: wrap;
		min-height: 0;
		padding: 0.375rem 0.75rem calc(0.375rem + env(safe-area-inset-bottom));
	}

	.compact .group.left {
		flex: 1 1 0;
		min-width: min(10.5rem, 100%);
	}

	.compact .group.right {
		flex: 0 0 auto;
	}

	.readout {
		display: flex;
		flex: 1 0 100%;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem 0.75rem;
		min-width: 0;
	}

	.readout .audio {
		margin-left: 0;
	}

	/* Room for a finger: 44 pixels. */
	.compact .dock .group > button,
	.compact .dock .group > :global(.popover > button),
	.compact .track > :global(.popover > button) {
		min-width: 2.75rem;
		min-height: 2.75rem;
	}

	.compact .play {
		width: 2.75rem;
		height: 2.75rem;
	}

	.compact .dock :global(.dock-label) {
		display: none;
	}

	/* The narrowest phones: the track's name has the room of what can be told without. */
	@media (max-width: 26.25em) {
		.position .more,
		.dock .track :global(.instrument),
		.dock .group :global(.popover > button > .icon) {
			display: none;
		}
	}

	/* The video above the notation, or beside it on a phone on its side; never over the transport. */
	.compact .stage {
		overflow: hidden;
	}

	.compact .video {
		position: static;
		order: -1;
		width: 100%;
		max-width: none;
		height: auto;
		min-height: 200px;
		max-height: 40dvh;
		aspect-ratio: 16 / 9;
		border-width: 0 0 1px;
		border-radius: 0;
		box-shadow: none;
	}

	@media (min-width: 40.0625em) {
		.compact .stage {
			flex-direction: row;
		}

		.compact .video {
			order: 1;
			width: min(45%, 356px);
			max-height: none;
			border-width: 0 0 1px 1px;
		}
	}

	/* Ctrl+P: the notation as it is, without the button over it. */
	@media print {
		.pitch-place {
			display: none;
		}
	}

	/*
	 * The playback cursor (player/cursor.ts): alphaTab's bar cursor is the tint, the pill
	 * stands in for its beat cursor. alphaTab's own selection is replaced by .selection.
	 */
	.alphatab :global(.at-cursor-bar) {
		background: var(--tab-cursor-bar);
	}

	.alphatab :global(.at-cursor-beat) {
		display: none;
	}

	.alphatab :global(.cursor-pill) {
		position: absolute;
		top: 0;
		left: 0;
		box-sizing: border-box;
		border: 2px solid var(--tab-cursor);
		border-radius: 999px;
		will-change: transform;
	}

	/* In the editor the caret marks the beat; the pill is for playback. */
	.player[data-editor='on']:not([data-playback='playing']) .alphatab :global(.cursor-pill) {
		display: none;
	}

	.alphatab :global(.at-highlight *) {
		fill: var(--tab-cursor);
		stroke: var(--tab-cursor);
	}

	.alphatab :global(.at-selection) {
		display: none;
	}
</style>
