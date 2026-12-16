<script lang="ts">
	import { onMount, untrack, type Snippet } from 'svelte';
	import { MediaQuery } from 'svelte/reactivity';
	import { beforeNavigate, invalidate, invalidateAll } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { page } from '$app/state';
	import type { ResolvedPathname } from '$app/types';
	import AudioDialog from '#lib/components/AudioDialog.svelte';
	import ChordSheet from '#lib/components/ChordSheet.svelte';
	import ChordsMenu from '#lib/components/ChordsMenu.svelte';
	import DownloadMenu from '#lib/components/DownloadMenu.svelte';
	import DrumLegend from '#lib/components/DrumLegend.svelte';
	import EditorToolbar from '#lib/components/EditorToolbar.svelte';
	import Mixer from '#lib/components/Mixer.svelte';
	import SourcePicker from '#lib/components/SourcePicker.svelte';
	import SpeedControl from '#lib/components/SpeedControl.svelte';
	import SyncEditor from '#lib/components/SyncEditor.svelte';
	import TrackPicker from '#lib/components/TrackPicker.svelte';
	import { editorBindingFor } from '#lib/editor/keys.js';
	import { EditorSession, isEditorPanel, type EditorPanel } from '#lib/editor/session.svelte.js';
	import type { BarInfo } from '#lib/editor/structure.js';
	import { bindingFor, keyLabel, type PlayerAction } from '#lib/player/keys.js';
	import { paperClass, paperShade, readPaperColours } from '#lib/player/paper.js';
	import { createSaver, type SaveState, type Saver } from '#lib/player/persist.js';
	import { TabPlayer } from '#lib/player/player.svelte.js';
	import { YouTubeMedia } from '#lib/player/youtube-media.js';
	import { tunerQuery } from '#lib/tuner/settings.js';
	import {
		LAYOUTS,
		PAPERS,
		PITCH_LIMITS,
		VOLUME_LIMITS,
		type Layout,
		type Notation,
		type Paper,
		type PlayerPreferences,
		type TabState
	} from '#lib/player/state.js';
	import type { AudioSource, Draft, SyncPoint, Tab } from '#lib/types.js';

	// The player screen: notation, the transport and every practice tool. The
	// owner's page (/tab/[id]) adds the editor and saves what the player
	// remembers; a shared page (/s/[token], `owner` null) is read-only: no
	// editor, nothing saved, no link into the library, and no request outside
	// the file and audio URLs it is given (and YouTube, for a video). The page
	// mounts one per tab (`{#key}` on the id), because the player is created
	// once in onMount.

	interface Owner {
		/** The editor's unsaved draft, if the tab has one. */
		draft: Draft | null;
		/** The artist's page, linked from the heading; null when the tab has no artist. */
		artistHref: ResolvedPathname | null;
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
		/** Owner controls beside the heading (favourite, playlists, share). */
		extras?: Snippet;
		/** A bar under the header, e.g. playlist navigation. */
		notice?: Snippet;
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
		extras,
		notice
	}: Props = $props();

	// The player exists once mounted (alphaTab needs the DOM). $state.raw holds
	// the reference only: the instance and its AlphaTabApi are never proxied.
	let player = $state.raw<TabPlayer | null>(null);
	/** The tab editor (E), on the same player; it exists once the player does. */
	let session = $state.raw<EditorSession | null>(null);
	let element: HTMLDivElement;
	let viewport: HTMLDivElement;
	/** Where a YouTube video shows while it is the source. */
	let video: HTMLDivElement;

	type Panel =
		'tracks' | 'speed' | 'mixer' | 'download' | 'source' | 'legend' | 'chords' | EditorPanel;
	let panel = $state<Panel | null>(null);
	const toggle = (name: Panel) => (panel = panel === name ? null : name);
	const close = () => (panel = null);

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
	let saving = $derived(
		stateSave === 'pending' || preferenceSave === 'pending'
			? 'pending'
			: stateSave === 'error' || preferenceSave === 'error'
				? 'error'
				: 'idle'
	);

	const NOTATION_LABELS: Record<Notation, string> = { tab: 'Tab', score: 'Sheet', both: 'Both' };
	const LAYOUT_LABELS: Record<Layout, string> = { page: 'Page', horizontal: 'Horizontal' };
	const PAPER_LABELS: Record<Paper, string> = {
		light: 'Light',
		dark: 'Dark',
		system: 'Follow system'
	};

	// The notation's paper: chosen, or the system's light or dark mode.
	const systemDark = new MediaQuery('(prefers-color-scheme: dark)');
	let shade = $derived(
		paperShade(player?.preferences.paper ?? startPreferences.paper, systemDark.current)
	);
	const ZOOMS = [50, 75, 90, 100, 110, 125, 150, 175, 200];

	// `?edit` (where a new blank tab lands) opens the editor once the tab is ready;
	// set in onMount, before the editor exists.
	let editOnLoad = false;

	onMount(() => {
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
				saver = createSaver<{ sync: SyncPoint[] }>(
					resolve('/api/tabs/[id]/audio/[audioId]', { id, audioId: String(audioId) }),
					{ onstate: (state) => (syncSave = state) }
				);
				syncSavers.set(audioId, saver);
			}
			saver.save({ sync });
		};
		const instance = new TabPlayer({
			element,
			viewport,
			state: startState,
			preferences: startPreferences,
			paper: readPaperColours(viewport),
			saveState: (patch) => states?.save(patch),
			savePreferences: (patch) => preferences?.save(patch),
			audio: untrack(() => audio),
			audioHref,
			youtube: (videoId, events) => new YouTubeMedia(videoId, video, events),
			saveSync: owner ? saveSync : null
		});
		player = instance;
		editOnLoad = owner !== null && page.url.searchParams.has('edit');
		const editor = owner
			? new EditorSession({
					player: instance,
					tabId: tab.id,
					revision: tab.revision,
					draft: owner.draft
				})
			: null;
		session = editor;

		const format = tab.revision.format;
		fetch(fileHref)
			.then(async (response) => {
				if (!response.ok) throw new Error(`the server answered ${response.status}`);
				return new Uint8Array(await response.arrayBuffer());
			})
			.then(
				(bytes) => instance.load(bytes, format),
				(error: Error) => instance.fail(`The tab file could not be loaded: ${error.message}.`)
			);

		// Leaving or closing the page sends what is still waiting.
		const flush = () => {
			void states?.flush(true);
			void preferences?.flush(true);
			for (const saver of syncSavers.values()) void saver.flush(true);
		};
		window.addEventListener('pagehide', flush);
		return () => {
			window.removeEventListener('pagehide', flush);
			flush();
			editor?.destroy();
			session = null;
			instance.destroy();
			player = null;
		};
	});

	$effect(() => {
		const current = session;
		if (!editOnLoad || !current || player?.status.phase !== 'ready') return;
		editOnLoad = false;
		untrack(() => void current.enter());
	});

	// Attached, renamed or removed audio (the page's data again).
	$effect(() => {
		const list = audio;
		untrack(() => player?.setAudio(list));
	});

	// The sync editor is for an attached source, with the tab editor closed.
	$effect(() => {
		if (syncing && (!player?.syncSource || session?.open)) syncing = false;
	});

	// alphaTab draws in the paper's colours, read once the paper's class is on the viewport.
	$effect(() => {
		void shade;
		const current = player;
		if (current) untrack(() => current.paint(readPaperColours(viewport)));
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

	// Edits not on the server yet would be lost: the browser asks before the
	// page closes or reloads, and a link inside the app asks here.
	beforeNavigate((navigation) => {
		if (!session?.unsaved) return;
		if (navigation.type === 'leave') navigation.cancel();
		else if (!confirm('Some edits are not saved to the draft yet. Leave anyway?')) {
			navigation.cancel();
		}
	});

	/** Print: the chords view's sheet while it is open, alphaTab's print view of the notation otherwise. */
	function print(current: TabPlayer) {
		if (chordsView) window.print();
		else current.print();
	}

	function run(action: PlayerAction, current: TabPlayer) {
		const track = current.state.track;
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
				return current.toggleNotation();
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
				if (chordsView) return void (chordsView = false);
				return current.select(null);
		}
	}

	function onkeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || !player) return;
		// A modal dialog keeps its keys.
		if (event.target instanceof Element && event.target.closest('dialog')) return;
		// In the editor its keys come first; the others (Space, E…) stay the player's.
		const edit = session?.open ? editorBindingFor(event) : null;
		if (edit && session) {
			event.preventDefault();
			session.perform(edit.action, { value: edit.value, time: event.timeStamp });
			return;
		}
		const binding = bindingFor(event);
		if (!binding) return;
		// Escape with focus inside a panel returns focus to the page.
		if (binding.action === 'close' && panel && document.activeElement instanceof HTMLElement) {
			document.activeElement.blur();
		}
		event.preventDefault();
		run(binding.action, player);
	}

	/** The caret bar's repeat marks for tests: "start", "end:3", "start end:2". */
	const repeatText = (info: BarInfo) =>
		[info.repeatStart ? 'start' : '', info.repeatCount ? `end:${info.repeatCount}` : '']
			.filter(Boolean)
			.join(' ');

	/** The tuner, on the shown track's tuning when it has strings. */
	let tunerHref = $derived.by(() => {
		const track = player?.tracks[player.shown];
		return track?.tuning.length
			? resolve(`/tuner${tunerQuery({ name: track.name, notes: track.tuning })}`)
			: resolve('/tuner');
	});

	const minutes = (ms: number) => {
		const seconds = Math.max(0, Math.floor(ms / 1000));
		return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
	};
</script>

<svelte:window {onkeydown} />

<svelte:head>
	<title>{tab.title} · tabster</title>
</svelte:head>

<div
	class="player"
	data-status={player?.status.phase ?? 'loading'}
	data-audio={player?.status.audio ?? 'loading'}
	data-playback={player?.status.playback ?? 'stopped'}
	data-time={player?.status.time ?? 0}
	data-end-time={player?.status.endTime ?? 0}
	data-bar={player?.status.bar ?? 0}
	data-track={player?.state.track ?? startState.track}
	data-shown-track={player?.shown ?? startState.track}
	data-speed={player?.state.speed ?? startState.speed}
	data-pitch={player?.state.pitch ?? startState.pitch}
	data-notation={player?.state.notation ?? startState.notation}
	data-layout={player?.preferences.layout ?? startPreferences.layout}
	data-zoom={player?.preferences.zoom ?? startPreferences.zoom}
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
	data-clipboard={session?.clipboardBars ?? 0}
	data-draft={session?.draftState ?? (owner?.draft ? 'saved' : 'none')}
	data-source={session?.source ?? 'revision'}
	data-revision={session?.revision.number ?? tab.revision.number}
	data-audio-source={player?.source ?? 'synth'}
	data-media-time={player?.status.mediaTime ?? 0}
	data-media-rate={player?.status.mediaRate ?? 1}
	data-sync-count={player?.syncSource?.sync.length ?? 0}
	data-sync-save={syncSave}
	data-paper={shade}
	data-chords={(player?.preferences.detectChords ?? startPreferences.detectChords) ? 'on' : 'off'}
	data-view={chordsView ? 'chords' : 'notation'}
>
	<header class="bar top">
		{#if owner}
			<a class="back" href={resolve('/')} aria-label="Library">←</a>
		{/if}
		<div class="heading">
			<h1>{tab.title}</h1>
			{#if owner?.artistHref}
				<a class="artist" href={owner.artistHref}>{tab.artist}</a>
			{:else if tab.artist}
				<p class="muted artist">{tab.artist}</p>
			{/if}
		</div>
		{@render extras?.()}
		{#if player}
			<div class="controls">
				<TrackPicker
					{player}
					open={panel === 'tracks'}
					ontoggle={() => toggle('tracks')}
					onclose={close}
				/>
				{#if player.tracks[player.state.track]?.isPercussion}
					<DrumLegend
						{player}
						open={panel === 'legend'}
						ontoggle={() => toggle('legend')}
						onclose={close}
					/>
				{/if}
				<div class="segmented" role="group" aria-label="Notation">
					{#each ['tab', 'score', 'both'] as const as notation (notation)}
						<button
							type="button"
							aria-pressed={player.state.notation === notation}
							title={notation === 'both'
								? 'Tab and sheet'
								: `${NOTATION_LABELS[notation]} (${keyLabel('notation')})`}
							onclick={() => player?.setNotation(notation)}
						>
							{NOTATION_LABELS[notation]}
						</button>
					{/each}
				</div>
				<ChordsMenu
					{player}
					view={chordsView}
					viewDisabled={player.status.phase !== 'ready' || (session?.open ?? false)}
					onview={() => (chordsView = !chordsView)}
					open={panel === 'chords'}
					ontoggle={() => toggle('chords')}
					onclose={close}
				/>
				<select
					aria-label="Layout"
					value={player.preferences.layout}
					onchange={(event) => player?.setLayout(event.currentTarget.value as Layout)}
				>
					{#each LAYOUTS as layout (layout)}
						<option value={layout}>{LAYOUT_LABELS[layout]}</option>
					{/each}
				</select>
				<select
					aria-label="Zoom"
					value={player.preferences.zoom}
					onchange={(event) => player?.setZoom(Number(event.currentTarget.value))}
				>
					{#each ZOOMS as zoom (zoom)}
						<option value={zoom}>{zoom}%</option>
					{/each}
				</select>
				<select
					aria-label="Paper"
					title="The notation's paper (print is always light)"
					value={player.preferences.paper}
					onchange={(event) => player?.setPaper(event.currentTarget.value as Paper)}
				>
					{#each PAPERS as paper (paper)}
						<option value={paper}>Paper: {PAPER_LABELS[paper]}</option>
					{/each}
				</select>
				{#if owner}
					<button
						type="button"
						aria-pressed={session?.open ?? false}
						title={`Tab editor (${keyLabel('editor')})`}
						disabled={!session || player.status.phase !== 'ready' || session.loading}
						onclick={() => session?.toggle()}
					>
						Edit
					</button>
				{/if}
				<button
					type="button"
					title={chordsView
						? `Print the chords (${keyLabel('print')})`
						: `Print (${keyLabel('print')})`}
					disabled={player.status.phase !== 'ready'}
					onclick={() => player && print(player)}
				>
					Print
				</button>
				{#if owner}
					<a
						class="button"
						href={resolve('/tab/[id]/revisions', { id: String(tab.id) })}
						title="Every revision of this tab: compare, restore, download, delete"
					>
						Revisions
					</a>
					<a class="button" href={tunerHref} title="Tune to this track’s strings">Tuner</a>
				{/if}
				<DownloadMenu
					{player}
					title={tab.title}
					artist={tab.artist}
					originalHref={fileHref}
					originalExtension={extension}
					open={panel === 'download'}
					ontoggle={() => toggle('download')}
					onclose={close}
				/>
			</div>
		{/if}
	</header>

	{@render notice?.()}

	{#if player?.sourceNotice}
		<p class="source-notice" role="alert">
			{player.sourceNotice}
			<button
				type="button"
				class="clear"
				aria-label="Dismiss"
				onclick={() => player && (player.sourceNotice = null)}
			>
				×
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
			onsaved={() => void invalidateAll()}
		/>
	{:else if session?.hasDraft || session?.error}
		<p class="draft-notice" role="status">
			{#if session.hasDraft}
				This tab has an unsaved draft. The player plays revision {session.revision.number}.
				<button type="button" disabled={session.loading} onclick={() => session?.enter()}>
					Open the draft
				</button>
			{/if}
			{#if session.error}<span class="failure">{session.error}</span>{/if}
		</p>
	{/if}

	<div class="stage">
		<div class={['viewport', paperClass(shade)]} bind:this={viewport}>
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
				{#if player?.chordLabels.length}
					<ol class="suggestions" aria-label="Detected chords">
						{#each player.chordLabels as label (`${label.bar}:${label.x}`)}
							<li
								style:left="{label.x}px"
								style:top="{label.y}px"
								style:font-size="{(13 * player.preferences.zoom) / 100}px"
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
			<ChordSheet {player} title={tab.title} artist={tab.artist} />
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

	<footer class="bar transport opens-up">
		{#if player}
			<button
				type="button"
				class="primary play"
				title={`Play or pause (${keyLabel('playPause')})`}
				disabled={player.status.audio !== 'ready'}
				onclick={() => player?.playPause()}
			>
				{player.status.playback === 'playing' ? 'Pause' : 'Play'}
			</button>
			<button
				type="button"
				disabled={player.status.audio !== 'ready'}
				onclick={() => player?.stop()}
			>
				Stop
			</button>
			<p class="position" aria-label="Position">
				<span>{minutes(player.status.time)} / {minutes(player.status.endTime)}</span>
				<span class="muted">
					Bar {Math.min(player.status.bar + 1, player.status.barCount)} / {player.status.barCount}
				</span>
			</p>
			<SourcePicker
				{player}
				open={panel === 'source'}
				ontoggle={() => toggle('source')}
				onclose={close}
				onmanage={owner ? () => (managing = true) : undefined}
			/>
			{#if owner && player.syncSource && !session?.open}
				<button
					type="button"
					aria-pressed={syncing}
					title="Sync this audio with the tab"
					onclick={() => (syncing = !syncing)}
				>
					Sync
				</button>
			{/if}
			{#if player.status.audio === 'loading'}
				<span class="muted audio" role="status">
					{#if player.onSynth}
						Loading sounds… {Math.round(player.status.soundFont * 100)}%
					{:else}
						Loading the audio…
					{/if}
				</span>
			{:else if player.status.audio === 'error'}
				<span class="audio failure" role="alert">{player.status.error}</span>
			{/if}
			<div class="controls">
				<button
					type="button"
					aria-pressed={player.looping}
					title={`Loop (${keyLabel('loop')}); drag across bars to select them`}
					onclick={() => player?.setLooping(!player.looping)}
				>
					Loop
				</button>
				{#if player.selection}
					<span class="selected">
						Bars {player.selection.start + 1}–{player.selection.end + 1}
						<button
							type="button"
							class="clear"
							aria-label="Clear the selection"
							title={`Clear the selection (${keyLabel('close')})`}
							onclick={() => player?.select(null)}
						>
							×
						</button>
					</span>
				{/if}
				<SpeedControl
					{player}
					open={panel === 'speed'}
					ontoggle={() => toggle('speed')}
					onclose={close}
				/>
				{#if !player.onSynth}
					<label class="volume">
						Volume
						<input
							type="range"
							aria-label="Audio volume"
							min={VOLUME_LIMITS.min}
							max={VOLUME_LIMITS.max}
							value={player.preferences.audioVolume}
							oninput={(event) => player?.setAudioVolume(Number(event.currentTarget.value))}
						/>
					</label>
					<span class="muted synth-only">Pitch, count-in, metronome and mixer: synth only</span>
				{/if}
				<div class="pitch" role="group" aria-label="Pitch">
					<button
						type="button"
						aria-label="Pitch down"
						title="Pitch down a semitone"
						disabled={!player.onSynth || player.state.pitch <= PITCH_LIMITS.min}
						onclick={() => player?.setPitch(player.state.pitch - 1)}
					>
						−
					</button>
					<output aria-label="Pitch shift" title="Pitch shift in semitones">
						{player.state.pitch > 0 ? '+' : ''}{player.state.pitch}
					</output>
					<button
						type="button"
						aria-label="Pitch up"
						title="Pitch up a semitone"
						disabled={!player.onSynth || player.state.pitch >= PITCH_LIMITS.max}
						onclick={() => player?.setPitch(player.state.pitch + 1)}
					>
						+
					</button>
				</div>
				<button
					type="button"
					aria-pressed={player.preferences.countIn}
					title={`Count-in (${keyLabel('countIn')})`}
					disabled={!player.onSynth}
					onclick={() => player?.setCountIn(!player.preferences.countIn)}
				>
					Count-in
				</button>
				<button
					type="button"
					aria-pressed={player.preferences.metronome}
					title={`Metronome (${keyLabel('metronome')})`}
					disabled={!player.onSynth}
					onclick={() => player?.setMetronome(!player.preferences.metronome)}
				>
					Metronome
				</button>
				<Mixer
					{player}
					open={panel === 'mixer' && player.onSynth}
					ontoggle={() => toggle('mixer')}
					onclose={close}
					disabled={!player.onSynth}
				/>
			</div>
		{/if}
	</footer>
</div>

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

	.bar {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem var(--gap);
		padding: 0.5rem 1rem;
		background: var(--surface);
	}

	.top {
		border-bottom: 1px solid var(--border);
	}

	.transport {
		border-top: 1px solid var(--border);
	}

	.back {
		font-size: 1.2rem;
	}

	.heading {
		display: flex;
		flex: 1 1 12rem;
		flex-direction: column;
		min-width: 0;
	}

	h1 {
		overflow: hidden;
		font-size: 1.15rem;
		text-overflow: ellipsis;
		white-space: nowrap;
	}

	.artist {
		margin: 0;
		font-size: 0.85rem;
	}

	a.artist {
		align-self: flex-start;
	}

	.controls {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem;
	}

	.transport .controls {
		margin-left: auto;
	}

	.controls .button {
		color: var(--text);
	}

	.segmented {
		display: inline-flex;
	}

	.segmented button {
		border-radius: 0;
	}

	.segmented button:first-child {
		border-radius: var(--radius) 0 0 var(--radius);
	}

	.segmented button:last-child {
		border-radius: 0 var(--radius) var(--radius) 0;
	}

	.segmented button + button {
		margin-left: -1px;
	}

	/* The notation, with a YouTube video over its corner. */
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
		background: var(--paper);
		color: var(--paper-ink);
	}

	.sheet {
		position: relative;
		/* Drags select bars; they must not select text. */
		user-select: none;
	}

	.selection > div {
		position: absolute;
		background: var(--paper-selection);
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
		color: var(--paper-chord);
		font-family: var(--font);
		font-weight: 600;
		line-height: 1;
		white-space: nowrap;
	}

	.mark {
		background: var(--paper-bar-warning);
	}

	.caret-beat {
		border-radius: 3px;
		background: var(--paper-caret-beat);
	}

	.caret-string {
		border: 2px solid var(--paper-caret);
		border-radius: 3px;
		background: var(--paper-caret-string);
	}

	.draft-notice {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.4rem var(--gap);
		margin: 0;
		padding: 0.4rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
		font-size: 0.9rem;
	}

	.draft-notice button {
		padding: 0.2rem 0.6rem;
	}

	.notice {
		position: absolute;
		top: 1rem;
		left: 50%;
		margin: 0;
		padding: 0.5rem 0.9rem;
		border: 1px solid var(--border);
		border-radius: var(--radius);
		background: var(--surface);
		color: var(--text);
		transform: translateX(-50%);
	}

	.notice.error {
		color: var(--danger);
	}

	.source-notice {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0;
		padding: 0.4rem 1rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--danger);
		font-size: 0.9rem;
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
		border-radius: var(--radius);
		background: var(--surface-2);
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

	.volume {
		display: inline-flex;
		align-items: center;
		gap: 0.4rem;
		font-size: 0.9rem;
	}

	.volume input {
		width: 6rem;
	}

	.synth-only {
		font-size: 0.8rem;
	}

	.play {
		min-width: 5rem;
	}

	.position {
		display: flex;
		gap: 0.6rem;
		margin: 0;
		font-family: var(--mono);
		font-size: 0.9rem;
		white-space: nowrap;
	}

	.audio {
		font-size: 0.85rem;
	}

	.failure {
		color: var(--danger);
	}

	.selected {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
		font-size: 0.9rem;
	}

	.clear {
		padding: 0.1rem 0.45rem;
	}

	.pitch {
		display: inline-flex;
		align-items: center;
		gap: 0.25rem;
	}

	.pitch output {
		min-width: 2rem;
		font-family: var(--mono);
		text-align: center;
	}

	.pitch button {
		padding: 0.3rem 0.6rem;
	}

	/* alphaTab's playback cursor and highlight; its own selection is replaced by .selection. */
	.alphatab :global(.at-cursor-bar) {
		background: var(--paper-cursor-bar);
	}

	.alphatab :global(.at-cursor-beat) {
		width: 3px;
		background: var(--paper-cursor);
	}

	.alphatab :global(.at-highlight *) {
		fill: var(--paper-cursor);
		stroke: var(--paper-cursor);
	}

	.alphatab :global(.at-selection) {
		display: none;
	}
</style>
