<script lang="ts">
	import Dialog from '#lib/components/Dialog.svelte';
	import Icon, { type IconName } from '#lib/components/Icon.svelte';
	import Popover from '#lib/components/Popover.svelte';
	import { placePanels } from '#lib/components/placement.js';
	import { EDITOR_ACTIONS, type EditorAction } from '#lib/editor/actions.js';
	import { DRUM_LABELS } from '#lib/editor/drums.js';
	import { editorKeyLabel } from '#lib/editor/keys.js';
	import { TUPLETS } from '#lib/editor/commands.js';
	import { DURATION_NAMES, DURATIONS } from '#lib/editor/model.js';
	import { MAX_CHORD_NAME, MAX_SECTION_NAME } from '#lib/editor/names.js';
	import type { EditorPanel, EditorSession } from '#lib/editor/session.svelte.js';
	import { MAX_ENDING, MAX_REPEAT_COUNT, TRIPLET_FEELS } from '#lib/editor/structure.js';
	import { DENOMINATORS, MAX_NUMERATOR, TEMPO_LIMITS } from '#lib/music.js';
	import {
		BEND_AMOUNTS,
		BEND_SHAPES,
		HARMONICS,
		SLIDES,
		TREMOLOS,
		TRILLS
	} from '#lib/editor/techniques.js';
	import { checkTrackSpec, type TrackSpec } from '#lib/editor/tracks.js';
	import { GM_PROGRAMS } from '#lib/music.js';
	import { standardTuning } from '#lib/tunings.js';
	import LyricsDialog from './LyricsDialog.svelte';
	import TrackFields from './TrackFields.svelte';

	// The tab editor's bar, shown under the header while the editor is open:
	// the caret, rhythm buttons, undo, the draft's state, saving a revision,
	// discarding the draft and the list of editor keys.

	interface Props {
		session: EditorSession;
		/** Which of the bar's panels is open (the page owns it, so Escape closes it). */
		panel: EditorPanel | null;
		ontoggle: (panel: EditorPanel) => void;
		onclose: () => void;
		/** A phone: the tools in one row that scrolls sideways, and a pad (frets, or a hit) for want of keys. */
		compact?: boolean;
	}

	let { session, panel, ontoggle, onclose, compact = false }: Props = $props();

	// The row that scrolls sideways would clip a panel opening below its button.
	placePanels(() => (compact ? 'fixed' : 'below'));

	/** The pad's moves and, beside the digits of a fret pad, delete (Hit takes a hit off). */
	const MOVES: { action: EditorAction; icon: IconName }[] = [
		{ action: 'left', icon: 'arrow-left' },
		{ action: 'up', icon: 'arrow-up' },
		{ action: 'down', icon: 'arrow-down' },
		{ action: 'right', icon: 'arrow-right' }
	];
	let pad = $derived<typeof MOVES>(
		session.drums ? MOVES : [...MOVES, { action: 'deleteNote', icon: 'backspace' }]
	);

	let note = $state('');
	let discarding = $state(false);
	/** What a dialog of the Bar menu sets, and its title. */
	const BAR_DIALOGS = {
		time: 'Time signature',
		tempo: 'Tempo',
		repeat: 'Repeat end',
		endings: 'Alternate ending',
		feel: 'Triplet feel',
		section: 'Section name',
		chord: 'Chord name'
	} as const;
	type BarDialog = keyof typeof BAR_DIALOGS;

	/** The bar dialog that is open. */
	let barDialog = $state<BarDialog | null>(null);
	let numerator = $state(4);
	let denominator = $state(4);
	let tempo = $state(120);
	let repeatCount = $state(2);
	/** The passes the ending is for. */
	let endings = $state<number[]>([]);
	let feel = $state(0);
	/** The section's name, or the chord's. */
	let name = $state('');
	/** The chord "Detect chords" hears at the caret. */
	let detected = $state('');
	let lyricsShown = $state(false);
	/** The track dialog that is open: add, settings, instrument change or delete. */
	let trackDialog = $state<'add' | 'edit' | 'instrument' | 'delete' | null>(null);
	let trackForm = $state<TrackSpec>({ name: '', instrument: 25, tuning: [], capo: 0 });
	/** -1: no change at this bar. */
	let instrumentForm = $state(-1);
	let trackProblem = $state('');

	/** Opens a track dialog from the Track menu, filled in from the caret's track. */
	function openTrackDialog(which: 'add' | 'edit' | 'instrument' | 'delete') {
		onclose();
		const track = session.track;
		if (!track) return;
		trackProblem = '';
		if (which === 'add') {
			trackForm = { name: '', instrument: 25, tuning: standardTuning(6), capo: 0 };
		} else if (which === 'edit') {
			trackForm = { ...track.spec, tuning: [...track.spec.tuning] };
		} else if (which === 'instrument') {
			instrumentForm = track.instrumentChange ?? -1;
		}
		trackDialog = which;
	}

	function submitTrack(event: SubmitEvent) {
		event.preventDefault();
		const track = session.track;
		if (!track) return;
		if (trackDialog === 'instrument') {
			session.perform('instrumentChange', { variant: instrumentForm < 0 ? null : instrumentForm });
		} else if (trackDialog === 'delete') {
			session.perform('deleteTrack');
		} else {
			const form = $state.snapshot(trackForm);
			// A track without strings keeps none; the check wants a tuning.
			const checked = checkTrackSpec(
				track.fretted || trackDialog === 'add' ? form : { ...form, tuning: standardTuning(6) }
			);
			if ('error' in checked) {
				trackProblem = checked.error;
				return;
			}
			const spec = track.fretted || trackDialog === 'add' ? checked.spec : form;
			session.perform(trackDialog === 'add' ? 'addTrack' : 'editTrack', { variant: spec });
		}
		trackDialog = null;
	}

	/** Opens a bar dialog from the Bar menu, filled in from the caret's bar. */
	function openBarDialog(which: BarDialog) {
		onclose();
		const info = session.caret?.barInfo;
		if (info) {
			numerator = info.numerator;
			denominator = info.denominator;
			tempo = Math.round(info.tempo);
			repeatCount = info.repeatCount || 2;
			endings = [...info.endings];
			feel = info.feel;
		}
		detected = which === 'chord' ? session.detectedChord() : '';
		name = which === 'section' ? (info?.section ?? '') : session.caret?.chord || detected;
		barDialog = which;
	}

	function submitBar(event: SubmitEvent) {
		event.preventDefault();
		if (barDialog === 'time') {
			session.perform('timeSignature', { variant: { numerator, denominator } });
		} else if (barDialog === 'tempo') {
			session.perform('tempo', { value: tempo });
		} else if (barDialog === 'repeat') {
			session.perform('repeatEnd', { value: repeatCount });
		} else if (barDialog === 'endings') {
			session.perform('endings', { variant: $state.snapshot(endings) });
		} else if (barDialog === 'feel') {
			session.perform('tripletFeel', { value: feel });
		} else if (barDialog === 'section') {
			session.perform('section', { variant: name });
		} else if (barDialog === 'chord') {
			session.perform('chordName', { variant: name });
		}
		barDialog = null;
	}

	const DURATION_SYMBOLS: Record<number, string> = {
		1: '1',
		2: '½',
		4: '¼',
		8: '⅛',
		16: '16',
		32: '32',
		64: '64'
	};

	/** The techniques of the "Other" menu: a row each, a button per variant. */
	const OTHERS: {
		action: EditorAction;
		label: string;
		/** `name` is the technique's in techniques.ts, which marks the button when the caret has it. */
		choices: { name: string; label: string; says: string; variant?: unknown }[];
	}[] = [
		{
			action: 'graceNote',
			label: 'Grace note',
			choices: [{ name: 'grace', label: 'Before the beat', says: 'Grace note' }]
		},
		{
			action: 'staccato',
			label: 'Staccato',
			choices: [{ name: 'staccato', label: 'Short', says: 'Staccato' }]
		},
		{
			action: 'tremolo',
			label: 'Tremolo picking',
			choices: TREMOLOS.map((speed) => ({
				name: `tremolo:${speed}`,
				label: DURATION_SYMBOLS[speed],
				says: `Tremolo picking, ${DURATION_NAMES[speed]} notes`,
				variant: speed
			}))
		},
		{
			action: 'trill',
			label: 'Trill',
			choices: TRILLS.map((frets) => ({
				name: `trill:${frets}`,
				label: `+${frets}`,
				says: `Trill, ${frets} ${frets === 1 ? 'fret' : 'frets'} up`,
				variant: frets
			}))
		},
		{
			action: 'pickStroke',
			label: 'Pick stroke',
			choices: [
				{ name: 'stroke:down', label: 'Down', says: 'Pick stroke down', variant: 'down' },
				{ name: 'stroke:up', label: 'Up', says: 'Pick stroke up', variant: 'up' }
			]
		},
		{
			action: 'strum',
			label: 'Strum',
			choices: [
				{ name: 'strum:down', label: 'Down', says: 'Strum down', variant: 'down' },
				{ name: 'strum:up', label: 'Up', says: 'Strum up', variant: 'up' }
			]
		}
	];

	/** Those in the Tuplet menu: the triplet has a button of its own. */
	const MORE_TUPLETS = Object.keys(TUPLETS)
		.map(Number)
		.filter((notes) => notes > 3);

	const REPEAT_COUNTS = Array.from({ length: MAX_REPEAT_COUNT - 1 }, (_, index) => index + 2);

	const DRAFT_TEXT = {
		none: 'No changes',
		pending: 'Saving…',
		saved: 'Draft saved',
		error: 'Not saved, retrying…'
	} as const;

	/** What an action does on the caret's track. */
	const labelOf = (action: EditorAction): string =>
		(session.drums && DRUM_LABELS[action]) || EDITOR_ACTIONS[action].label;

	/** A tooltip: what the button does, and its keys if it has any. */
	function hint(action: EditorAction, text = labelOf(action)): string {
		const keys = editorKeyLabel(action, session.keys);
		return keys ? `${text} (${keys})` : text;
	}

	function run(action: EditorAction, value?: number) {
		session.perform(action, { value });
	}

	/** A menu's choice: runs the action with the variant and closes the menu. */
	function choose(action: EditorAction, variant: unknown) {
		session.perform(action, { variant });
		onclose();
	}

	const has = (name: string) => caret?.techniques.includes(name) ?? false;
	const hasAny = (prefix: string) =>
		caret?.techniques.some((name) => name.startsWith(prefix)) ?? false;

	async function save(event: SubmitEvent) {
		event.preventDefault();
		if (await session.saveRevision(note.trim())) {
			note = '';
			onclose();
		}
	}

	async function discard() {
		// A conflict has its own question (the page's dialog).
		if ((await session.discardDraft()) || session.conflict) discarding = false;
	}

	/** Editor keys for the help panel: one row per action that works on the caret's track and has keys. */
	let keyRows = $derived(
		(Object.keys(EDITOR_ACTIONS) as EditorAction[])
			.filter((action) => session.runs(action))
			.map((action) => ({ keys: editorKeyLabel(action, session.keys), label: labelOf(action) }))
			.filter((row) => row.keys !== '')
	);

	let caret = $derived(session.caret);
	const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`;
	/** What copy and cut take: the selected beats, the selected bars, or the caret's bar. */
	let copyText = $derived(
		caret?.selected
			? counted(caret.selected, 'beat')
			: session.selection
				? session.selection.start === session.selection.end
					? `bar ${session.selection.start + 1}`
					: `bars ${session.selection.start + 1}–${session.selection.end + 1}`
				: `bar ${caret?.bar ?? ''}`
	);
	/** What paste puts in; '' when nothing copied goes into this track. */
	let pasteText = $derived(
		session.clipboardBeats
			? counted(session.clipboardBeats, 'beat')
			: session.clipboardBars
				? counted(session.clipboardBars, 'bar')
				: ''
	);
	let fillText = $derived(
		caret?.fill === 'short' ? 'Bar not full' : caret?.fill === 'long' ? 'Bar too full' : ''
	);
</script>

{#snippet history(look?: string)}
	<button
		type="button"
		class={look}
		aria-label="Undo"
		title={hint('undo')}
		disabled={!session.canUndo}
		onclick={() => run('undo')}
	>
		<Icon name="undo" />
	</button>
	<button
		type="button"
		class={look}
		aria-label="Redo"
		title={hint('redo')}
		disabled={!session.canRedo}
		onclick={() => run('redo')}
	>
		<Icon name="redo" />
	</button>
{/snippet}

{#snippet structure()}
	{#if caret && session.editable}
		<div class="group" role="group" aria-label="Beats">
			<button
				type="button"
				class="ghost"
				aria-label="Insert beat"
				title={hint('insertBeat')}
				onclick={() => run('insertBeat')}
			>
				<Icon name="plus" size={14} />
				Beat
			</button>
			<button
				type="button"
				class="ghost"
				aria-label="Delete beat"
				title={hint('deleteBeat')}
				onclick={() => run('deleteBeat')}
			>
				<Icon name="minus" size={14} />
				Beat
			</button>
		</div>
		<div class="group" role="group" aria-label="Bars">
			<Popover
				title="Bar"
				open={panel === 'bar'}
				ontoggle={() => ontoggle('bar')}
				{onclose}
				label="Bar"
				kind="ghost"
				hint="Bars: insert, delete, time signature, tempo, repeats, endings, triplet feel, section and chord names"
			>
				{#snippet button()}
					Bar
					<Icon name="chevron-down" size={12} />
				{/snippet}
				<div class="menu">
					<button
						type="button"
						title={hint('insertBarBefore')}
						onclick={() => choose('insertBarBefore', undefined)}
					>
						Insert bar before
					</button>
					<button type="button" onclick={() => choose('insertBarAfter', undefined)}>
						Insert bar after
					</button>
					<button
						type="button"
						class="danger"
						title={hint('deleteBar')}
						onclick={() => choose('deleteBar', undefined)}
					>
						Delete bar
					</button>
					<hr class="menu-rule" />
					<button type="button" title={hint('copy')} onclick={() => choose('copy', undefined)}>
						Copy {copyText}
					</button>
					<button type="button" title={hint('cut')} onclick={() => choose('cut', undefined)}>
						Cut {copyText}
					</button>
					<button
						type="button"
						title={hint('paste')}
						disabled={!pasteText}
						onclick={() => choose('paste', undefined)}
					>
						Paste {pasteText}
					</button>
					<hr class="menu-rule" />
					<button type="button" onclick={() => openBarDialog('time')}>Time signature…</button>
					<button type="button" onclick={() => openBarDialog('tempo')}>Tempo…</button>
					<hr class="menu-rule" />
					<button
						type="button"
						aria-pressed={caret.barInfo.repeatStart}
						onclick={() => choose('repeatStart', undefined)}
					>
						Repeat start
					</button>
					<button
						type="button"
						aria-pressed={caret.barInfo.repeatCount > 0}
						onclick={() => openBarDialog('repeat')}
					>
						Repeat end…
					</button>
					<button
						type="button"
						aria-pressed={caret.barInfo.endings.length > 0}
						onclick={() => openBarDialog('endings')}
					>
						Alternate ending…
					</button>
					<hr class="menu-rule" />
					<button
						type="button"
						aria-pressed={caret.barInfo.feel !== TRIPLET_FEELS[0].feel}
						onclick={() => openBarDialog('feel')}
					>
						Triplet feel…
					</button>
					<hr class="menu-rule" />
					<button
						type="button"
						aria-pressed={caret.barInfo.section !== ''}
						onclick={() => openBarDialog('section')}
					>
						Section name…
					</button>
					<button
						type="button"
						aria-pressed={caret.chord !== ''}
						disabled={!session.runs('chordName')}
						onclick={() => openBarDialog('chord')}
					>
						Chord name…
					</button>
				</div>
			</Popover>
		</div>
	{/if}
	<div class="group" role="group" aria-label="Track">
		<Popover
			title="Track"
			open={panel === 'track'}
			ontoggle={() => ontoggle('track')}
			{onclose}
			label="Track"
			kind="ghost"
			hint="Tracks: add one, its settings, an instrument change, its lyrics, delete it"
		>
			{#snippet button()}
				Track
				<Icon name="chevron-down" size={12} />
			{/snippet}
			<div class="menu">
				<button type="button" onclick={() => openTrackDialog('add')}>Add track…</button>
				<button type="button" onclick={() => openTrackDialog('edit')}> Track settings… </button>
				<button
					type="button"
					disabled={session.track?.percussion}
					aria-pressed={session.track?.instrumentChange != null}
					onclick={() => openTrackDialog('instrument')}
				>
					Instrument change…
				</button>
				<button
					type="button"
					disabled={!session.editable || !session.runs('lyrics')}
					onclick={() => {
						onclose();
						lyricsShown = true;
					}}
				>
					Lyrics…
				</button>
				<hr class="menu-rule" />
				<button
					type="button"
					class="danger"
					disabled={(session.track?.count ?? 1) < 2}
					onclick={() => openTrackDialog('delete')}
				>
					Delete track
				</button>
			</div>
		</Popover>
	</div>
	<!-- On a phone they are on the pad, when there is one. -->
	{#if !compact || !session.editable}
		<div class="group" role="group" aria-label="History">
			{@render history('ghost icon')}
		</div>
	{/if}
{/snippet}

<section class={['editor', compact && 'compact']} aria-label="Tab editor">
	<div class="status">
		<div class="readout">
			{#if session.loading}
				<p class="muted" role="status">Loading…</p>
			{:else if !session.editable}
				<p class="muted" role="status">
					The editor cannot edit this track yet: only fretted instruments (guitar, bass, ukulele…)
					and drums can be edited. Pick another track.
				</p>
			{:else if caret}
				<output class="caret" aria-label="Caret">
					Bar {caret.bar} · Beat {caret.beat} ·
					{#if caret.selected > 0}
						{caret.selected} {caret.selected === 1 ? 'beat' : 'beats'} selected
					{:else if caret.piece !== null}
						{caret.piece} · {caret.hit ? `Hit${caret.tied ? ' (tied)' : ''}` : 'No hit'}
					{:else}
						String {caret.string} · {caret.fret === null
							? 'No note'
							: `Fret ${caret.fret}${caret.tied ? ' (tied)' : ''}`}
					{/if}
					{#if fillText}<span class="warning">· {fillText}</span>{/if}
				</output>
				<output class="caret muted" aria-label="Bar">
					{caret.barInfo.numerator}/{caret.barInfo.denominator} · {Math.round(caret.barInfo.tempo)} BPM
					{#if caret.barInfo.repeatStart}· Repeat start{/if}
					{#if caret.barInfo.repeatCount}· Repeat ×{caret.barInfo.repeatCount}{/if}
					{#if caret.barInfo.endings.length}· Ending {caret.barInfo.endings.join(', ')}{/if}
					{#if caret.barInfo.feel}· Triplet feel{/if}
					{#if session.track?.instrumentChange != null}
						· {GM_PROGRAMS[session.track.instrumentChange]} from here
					{/if}
				</output>
			{/if}
		</div>
		{#if compact}
			<button
				type="button"
				class="done"
				onclick={() => {
					onclose();
					void session.toggle();
				}}
			>
				Done
			</button>
		{/if}
		<div class="draft">
			{#if !compact && session.track && !session.loading}{@render structure()}{/if}
			<span
				class="state"
				class:problem={session.draftState === 'error'}
				role="status"
				title={`Revision ${session.revision.number} is the saved one; edits go to a draft first.`}
			>
				{#if !session.hasDraft}
					Revision {session.revision.number}
				{:else if session.draftProblem}
					Not saved
				{:else}
					{DRAFT_TEXT[session.draftState]}
				{/if}
			</span>
			<Popover
				title="Save revision"
				open={panel === 'save'}
				ontoggle={() => ontoggle('save')}
				{onclose}
				align="end"
				kind="primary"
				hint="Save the draft as the tab's next revision"
				disabled={!session.hasDraft || session.busy}
			>
				{#snippet button()}Save revision{/snippet}
				<form class="form save" onsubmit={save}>
					<label class="field">
						Note (optional)
						<input type="text" bind:value={note} maxlength="500" placeholder="What changed" />
					</label>
					<button type="submit" class="primary" disabled={session.busy}>
						Save as revision {session.lastRevisionNumber + 1}
					</button>
				</form>
			</Popover>
			<button
				type="button"
				class="ghost"
				disabled={!session.hasDraft || session.busy}
				onclick={() => (discarding = true)}
			>
				Discard draft
			</button>
			<Popover
				title="Editor keys"
				open={panel === 'keys'}
				ontoggle={() => ontoggle('keys')}
				{onclose}
				align="end"
				label="Editor keys"
				hint="Editor keys"
				kind="ghost"
				icon
			>
				{#snippet button()}<Icon name="keyboard" />{/snippet}
				<dl>
					<dt>E</dt>
					<dd>Open or close the editor</dd>
					<dt>Click</dt>
					<dd>Put the caret on a beat or a note</dd>
					<dt>Shift+Click</dt>
					<dd>Select from the caret to there; Escape ends the selection</dd>
					{#each keyRows as row (row.label)}
						<dt>{row.keys}</dt>
						<dd>{row.label}</dd>
					{/each}
					<dt>Space</dt>
					<dd>Play or pause</dd>
				</dl>
			</Popover>
		</div>
	</div>
	{#if session.track && !session.loading && (compact || (caret && session.editable))}
		<div class="tools">
			{#if caret && session.editable}
				<div class="group" role="group" aria-label="Rhythm">
					<div class="segmented" role="group" aria-label="Duration">
						{#each DURATIONS as duration (duration)}
							<button
								type="button"
								aria-label={DURATION_NAMES[duration]}
								aria-pressed={caret.duration === duration}
								title={`${DURATION_NAMES[duration]} (${editorKeyLabel('shorter')} shorter, ${editorKeyLabel('longer')} longer)`}
								onclick={() => run('duration', duration)}
							>
								{DURATION_SYMBOLS[duration]}
							</button>
						{/each}
					</div>
					<button
						type="button"
						class="ghost"
						aria-pressed={caret.dotted}
						title={hint('dot')}
						onclick={() => run('dot')}
					>
						Dotted
					</button>
					<button
						type="button"
						class="ghost"
						aria-pressed={caret.tuplet === 3}
						title={hint('triplet')}
						onclick={() => run('triplet')}
					>
						Triplet
					</button>
					<Popover
						title="Tuplet"
						open={panel === 'tuplet'}
						ontoggle={() => ontoggle('tuplet')}
						{onclose}
						label="Tuplet"
						kind="ghost"
						hint="Tuplets: 5, 6 or 7 notes in the time of 4"
					>
						{#snippet button()}
							<span class:on={caret.tuplet > 3}>Tuplet</span>
							<Icon name="chevron-down" size={12} />
						{/snippet}
						<div class="menu">
							{#each MORE_TUPLETS as notes (notes)}
								<button
									type="button"
									aria-pressed={caret.tuplet === notes}
									onclick={() => {
										run('tuplet', notes);
										onclose();
									}}
								>
									{notes} in the time of {TUPLETS[notes]}
								</button>
							{/each}
						</div>
					</Popover>
					<button
						type="button"
						class="ghost"
						aria-pressed={caret.rest}
						title={hint('rest', 'Make the beat a rest')}
						onclick={() => run('rest')}
					>
						Rest
					</button>
					<button
						type="button"
						class="ghost"
						aria-pressed={caret.tied}
						title={hint('tie')}
						disabled={!session.runs('tie')}
						onclick={() => run('tie')}
					>
						Tie
					</button>
				</div>
				<!-- None of them is for drums. -->
				<fieldset class="group" aria-label="Techniques" disabled={session.drums}>
					<button
						type="button"
						class="ghost"
						aria-pressed={has('hammer')}
						title={hint('hammer')}
						onclick={() => run('hammer')}
					>
						H/P
					</button>
					<Popover
						title="Slide"
						open={panel === 'slide'}
						ontoggle={() => ontoggle('slide')}
						{onclose}
						label="Slide"
						kind="ghost"
						hint={`Slides (${editorKeyLabel('slide')} shift, ${editorKeyLabel('legatoSlide')} legato)`}
					>
						{#snippet button()}
							<span class:on={hasAny('slide:')}>Slide</span>
							<Icon name="chevron-down" size={12} />
						{/snippet}
						<div class="menu">
							{#each SLIDES as slide (slide.kind)}
								<button
									type="button"
									aria-pressed={has(`slide:${slide.kind}`)}
									onclick={() => choose('slide', slide.kind)}
								>
									{slide.label}
								</button>
							{/each}
						</div>
					</Popover>
					<Popover
						title="Bend"
						open={panel === 'bend'}
						ontoggle={() => ontoggle('bend')}
						{onclose}
						label="Bend"
						kind="ghost"
						hint={hint('bend')}
					>
						{#snippet button()}
							<span class:on={hasAny('bend:')}>Bend</span>
							<Icon name="chevron-down" size={12} />
						{/snippet}
						<table class="variants">
							<tbody>
								{#each BEND_SHAPES as shape (shape.shape)}
									<tr>
										<th scope="row">{shape.label}</th>
										{#each BEND_AMOUNTS as amount (amount.amount)}
											<td>
												<button
													type="button"
													aria-label={`${shape.label}, ${amount.label === 'Full' ? 'full' : `${amount.label} tone`}`}
													aria-pressed={has(`bend:${shape.shape}:${amount.amount}`)}
													onclick={() =>
														choose('bend', { shape: shape.shape, amount: amount.amount })}
												>
													{amount.label}
												</button>
											</td>
										{/each}
									</tr>
								{/each}
							</tbody>
						</table>
						<div class="menu">
							<button type="button" disabled={!caret.bent} onclick={() => choose('bend', null)}>
								No bend
							</button>
						</div>
					</Popover>
					<Popover
						title="Vibrato"
						open={panel === 'vibrato'}
						ontoggle={() => ontoggle('vibrato')}
						{onclose}
						label="Vibrato"
						kind="ghost"
						hint={`Vibrato (${editorKeyLabel('vibrato')}; wide ${editorKeyLabel('wideVibrato')})`}
					>
						{#snippet button()}
							<span class:on={hasAny('vibrato:')}>Vibrato</span>
							<Icon name="chevron-down" size={12} />
						{/snippet}
						<div class="menu">
							<button
								type="button"
								aria-pressed={has('vibrato:slight')}
								onclick={() => choose('vibrato', 'slight')}
							>
								Vibrato
							</button>
							<button
								type="button"
								aria-pressed={has('vibrato:wide')}
								onclick={() => choose('vibrato', 'wide')}
							>
								Wide vibrato
							</button>
						</div>
					</Popover>
					<button
						type="button"
						class="ghost"
						aria-pressed={has('palmMute')}
						title={hint('palmMute')}
						onclick={() => run('palmMute')}
					>
						P.M.
					</button>
					<Popover
						title="Harmonic"
						open={panel === 'harmonic'}
						ontoggle={() => ontoggle('harmonic')}
						{onclose}
						label="Harmonic"
						kind="ghost"
						hint={`Harmonics (${editorKeyLabel('harmonic')} natural)`}
					>
						{#snippet button()}
							<span class:on={hasAny('harmonic:')}>Harm.</span>
							<Icon name="chevron-down" size={12} />
						{/snippet}
						<div class="menu">
							{#each HARMONICS as harmonic (harmonic.kind)}
								<button
									type="button"
									aria-pressed={has(`harmonic:${harmonic.kind}`)}
									onclick={() => choose('harmonic', harmonic.kind)}
								>
									{harmonic.label}
								</button>
							{/each}
						</div>
					</Popover>
					<button
						type="button"
						class="ghost"
						aria-pressed={has('tap')}
						title={hint('tap')}
						onclick={() => run('tap')}
					>
						Tap
					</button>
					<button
						type="button"
						class="ghost"
						aria-pressed={has('dead')}
						title={hint('deadNote')}
						aria-label="Dead note"
						onclick={() => run('deadNote')}
					>
						X
					</button>
					<button
						type="button"
						class="ghost"
						aria-pressed={has('ghost')}
						title={hint('ghostNote')}
						aria-label="Ghost note"
						onclick={() => run('ghostNote')}
					>
						( )
					</button>
					<button
						type="button"
						class="ghost"
						aria-pressed={has('letRing')}
						title={hint('letRing')}
						onclick={() => run('letRing')}
					>
						Let ring
					</button>
					<Popover
						title="Accent"
						open={panel === 'accent'}
						ontoggle={() => ontoggle('accent')}
						{onclose}
						label="Accent"
						kind="ghost"
						hint={hint('accent')}
					>
						{#snippet button()}
							<span class:on={hasAny('accent:')}>&gt;</span>
							<Icon name="chevron-down" size={12} />
						{/snippet}
						<div class="menu">
							<button
								type="button"
								aria-pressed={has('accent:normal')}
								onclick={() => choose('accent', 'normal')}
							>
								Accent
							</button>
							<button
								type="button"
								aria-pressed={has('accent:heavy')}
								onclick={() => choose('accent', 'heavy')}
							>
								Heavy accent
							</button>
						</div>
					</Popover>
					<Popover
						title="Other techniques"
						open={panel === 'techniques'}
						ontoggle={() => ontoggle('techniques')}
						{onclose}
						label="Other techniques"
						kind="ghost"
						hint={`Grace note (${editorKeyLabel('graceNote')}), staccato, tremolo picking, trill, pick stroke, strum`}
					>
						{#snippet button()}
							<span class:on={OTHERS.some(({ choices }) => choices.some(({ name }) => has(name)))}>
								Other
							</span>
							<Icon name="chevron-down" size={12} />
						{/snippet}
						<table class="variants">
							<tbody>
								{#each OTHERS as row (row.action)}
									<tr>
										<th scope="row">{row.label}</th>
										<td class="choices">
											{#each row.choices as choice (choice.name)}
												<button
													type="button"
													aria-label={choice.says}
													aria-pressed={has(choice.name)}
													title={hint(row.action, choice.says)}
													onclick={() => choose(row.action, choice.variant)}
												>
													{choice.label}
												</button>
											{/each}
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</Popover>
				</fieldset>
			{/if}
			{#if compact}{@render structure()}{/if}
		</div>
	{/if}
	{#if compact && caret && session.editable && !session.loading}
		<div class="pad" role="group" aria-label={session.drums ? 'Drum pad' : 'Fret pad'}>
			{#if session.drums}
				<button
					type="button"
					class="hit"
					aria-pressed={caret.hit}
					title={labelOf('hit')}
					onclick={() => run('hit')}
				>
					Hit
				</button>
			{:else}
				{#each { length: 10 }, digit (digit)}
					<button
						type="button"
						title={digit === 1 || digit === 2
							? `Fret ${digit}; tap a second digit soon after for 10 to 24`
							: `Fret ${digit}`}
						onclick={() => run('fret', digit)}
					>
						{digit}
					</button>
				{/each}
			{/if}
			{#each pad as { action, icon } (action)}
				<button
					type="button"
					aria-label={labelOf(action)}
					title={labelOf(action)}
					onclick={() => run(action)}
				>
					<Icon name={icon} />
				</button>
			{/each}
			{@render history()}
		</div>
	{/if}
	{#if session.draftProblem}
		<p class="problem" role="alert">{session.draftProblem}</p>
	{/if}
	{#if session.error}
		<p class="problem" role="alert">{session.error}</p>
	{/if}
</section>

{#if barDialog}
	<Dialog title={BAR_DIALOGS[barDialog]} onclose={() => (barDialog = null)}>
		<form class="form" onsubmit={submitBar}>
			{#if barDialog === 'time'}
				<p class="hint">From bar {caret?.bar} to the next change of time signature.</p>
				<div class="fields">
					<label class="field">
						Beats
						<input type="number" min="1" max={MAX_NUMERATOR} required bind:value={numerator} />
					</label>
					<label class="field">
						Note value
						<select bind:value={denominator}>
							{#each DENOMINATORS as value (value)}
								<option {value}>{value}</option>
							{/each}
						</select>
					</label>
				</div>
			{:else if barDialog === 'tempo'}
				<label class="field">
					Beats per minute at bar {caret?.bar}
					<input
						type="number"
						min={TEMPO_LIMITS.min}
						max={TEMPO_LIMITS.max}
						required
						bind:value={tempo}
					/>
				</label>
			{:else if barDialog === 'endings'}
				<p class="hint">
					From bar {caret?.bar} to the next ending or the end of the repeat, the bars are played only
					on the passes chosen here. Choose none to take the ending off.
				</p>
				<fieldset class="passes">
					<legend>Played on pass</legend>
					{#each { length: MAX_ENDING }, index (index)}
						<label>
							<input type="checkbox" value={index + 1} bind:group={endings} />
							{index + 1}
						</label>
					{/each}
				</fieldset>
			{:else if barDialog === 'feel'}
				<label class="field">
					How short notes are played, from bar {caret?.bar} to the next change
					<select bind:value={feel}>
						{#each TRIPLET_FEELS as each (each.feel)}
							<option value={each.feel}>{each.label}</option>
						{/each}
					</select>
				</label>
			{:else if barDialog === 'section'}
				<label class="field">
					Section that starts at bar {caret?.bar}
					<input type="text" maxlength={MAX_SECTION_NAME} placeholder="Verse" bind:value={name} />
				</label>
				<p class="hint">Leave it empty for no section.</p>
			{:else if barDialog === 'chord'}
				<label class="field">
					Chord at bar {caret?.bar}, beat {caret?.beat}
					<input type="text" maxlength={MAX_CHORD_NAME} placeholder="Am7" bind:value={name} />
				</label>
				<p class="hint">
					{#if detected && !caret?.chord}“{detected}” is what Detect chords hears here.{/if}
					Leave it empty for no chord.
				</p>
			{:else}
				<label class="field">
					Times played, repeat ending at bar {caret?.bar}
					<select bind:value={repeatCount}>
						<option value={0}>No repeat end</option>
						{#each REPEAT_COUNTS as count (count)}
							<option value={count}>{count}</option>
						{/each}
					</select>
				</label>
			{/if}
			<div class="buttons">
				<button type="button" onclick={() => (barDialog = null)}>Cancel</button>
				<button type="submit" class="primary">Apply</button>
			</div>
		</form>
	</Dialog>
{/if}

{#if lyricsShown}
	<LyricsDialog {session} onclose={() => (lyricsShown = false)} />
{/if}

{#if trackDialog && session.track}
	{@const track = session.track}
	<Dialog
		title={trackDialog === 'add'
			? 'Add track'
			: trackDialog === 'edit'
				? 'Track settings'
				: trackDialog === 'instrument'
					? 'Instrument change'
					: 'Delete track?'}
		onclose={() => (trackDialog = null)}
	>
		<form class="form" onsubmit={submitTrack}>
			{#if trackDialog === 'add'}
				<TrackFields bind:spec={trackForm} />
			{:else if trackDialog === 'edit'}
				<TrackFields
					bind:spec={trackForm}
					stringed={track.fretted}
					instrumentShown={!track.percussion}
					drumsOffered={false}
				/>
				{#if track.fretted && trackForm.tuning.length < track.spec.tuning.length}
					<p class="hint">
						Notes on the strings taken away (the lowest) are deleted; frets stay as they are.
					</p>
				{/if}
			{:else if trackDialog === 'instrument'}
				<label class="field">
					Instrument from bar {track.bar} on
					<select bind:value={instrumentForm}>
						<option value={-1}>No change at this bar</option>
						{#each GM_PROGRAMS as name, program (program)}
							<option value={program}>{name}</option>
						{/each}
					</select>
				</label>
			{:else}
				<p>
					“{track.spec.name}” and its notes in every bar are removed from the draft. Undo brings it
					back.
				</p>
			{/if}
			{#if trackProblem}<p class="problem" role="alert">{trackProblem}</p>{/if}
			<div class="buttons">
				<button type="button" onclick={() => (trackDialog = null)}>Cancel</button>
				<button type="submit" class={trackDialog === 'delete' ? 'danger' : 'primary'}>
					{trackDialog === 'add'
						? 'Add track'
						: trackDialog === 'delete'
							? 'Delete track'
							: 'Apply'}
				</button>
			</div>
		</form>
	</Dialog>
{/if}

{#if discarding}
	<Dialog title="Discard the draft?" onclose={() => (discarding = false)}>
		<p>
			Every edit since revision {session.revision.number} will be lost. The tab stays as revision
			{session.revision.number}.
		</p>
		<div class="buttons">
			<button type="button" onclick={() => (discarding = false)}>Cancel</button>
			<button type="button" class="danger" disabled={session.busy} onclick={discard}>
				Discard
			</button>
		</div>
	</Dialog>
{/if}

<style>
	.editor {
		display: flex;
		flex-direction: column;
		gap: 0.25rem;
		padding: 0.375rem 0.75rem;
		border-bottom: 1px solid var(--border);
		background: var(--surface);
	}

	.status,
	.tools,
	.draft {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.25rem;
	}

	/* Related tools sit together; room, not a rule, parts one group from the next. */
	.tools {
		column-gap: 0.875rem;
	}

	.status {
		gap: 0.25rem var(--gap);
		min-height: var(--control);
		padding-left: 0.25rem;
	}

	/* The caret's place and the bar's values: in the line, a block of their own on a phone. */
	.readout {
		display: contents;
	}

	.caret {
		font-size: var(--size-s);
		font-weight: 500;
		white-space: nowrap;
	}

	.warning {
		color: var(--danger);
	}

	.draft {
		margin-left: auto;
	}

	.state {
		padding: 0 0.5rem 0 0.75rem;
		color: var(--text-3);
		font-size: var(--size-s);
		white-space: nowrap;
	}

	.state.problem {
		color: var(--danger);
	}

	.problem {
		padding-left: 0.25rem;
		font-size: var(--size-s);
	}

	.group {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.125rem;
	}

	fieldset.group {
		min-width: 0;
		margin: 0;
		padding: 0;
		border: 0;
	}

	.group > :global(button:not(.icon)),
	.group > :global(.popover) > :global(button) {
		padding-inline: 0.5rem;
	}

	.tools .segmented {
		margin-right: 0.25rem;
	}

	.tools .segmented button {
		min-width: 2rem;
		padding-inline: 0.375rem;
	}

	/* A menu button whose variant the caret's note has. */
	.on {
		color: var(--accent);
	}

	/* A phone: Done at the end of the first line, whatever the readout says; one
	   row of tools to scroll sideways, and the pad under it. */
	.compact .readout {
		display: flex;
		flex: 1 1 0;
		flex-wrap: wrap;
		align-items: center;
		gap: 0 var(--gap);
		min-width: min(16rem, 60%);
	}

	.compact .caret {
		white-space: normal;
	}

	.compact .tools {
		flex-wrap: nowrap;
		overflow-x: auto;
		padding-bottom: 0.25rem;
		scrollbar-width: thin;
	}

	.compact .group {
		flex: none;
		flex-wrap: nowrap;
	}

	.pad {
		display: grid;
		grid-template-columns: repeat(10, 1fr);
		gap: 0.25rem;
	}

	.pad .hit {
		grid-column: span 4;
	}

	/* Undo and Redo, at the end of their row. */
	.pad button:nth-last-child(2) {
		grid-column-start: -3;
	}

	.pad button {
		min-height: 2.5rem;
		padding: 0;
		font-weight: 600;
	}

	@media (min-width: 40.0625em) {
		.pad {
			grid-template-columns: repeat(17, 1fr);
		}

		.done {
			order: 1;
		}
	}

	.save {
		width: min(18rem, calc(100vw - 3rem));
	}

	.variants {
		width: auto;
		margin-bottom: 0.25rem;
	}

	.variants th,
	.variants td {
		padding: 0.125rem;
		border: 0;
		white-space: nowrap;
	}

	.variants th {
		padding-inline: 0.5rem 0.75rem;
		color: var(--text-2);
	}

	.variants button {
		min-width: 2.5rem;
		padding-inline: 0.375rem;
	}

	/* On a phone a row's name goes above its buttons, or the last ones would be cut off. */
	@media (max-width: 26.25em) {
		.variants tr {
			display: block;
			white-space: nowrap;
		}

		.variants th {
			display: block;
		}

		.variants td:not(.choices) {
			display: inline-block;
		}
	}

	.choices {
		display: flex;
		gap: 0.25rem;
	}

	.passes {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem 1rem;
		margin: 0;
		padding: 0;
		border: 0;
	}

	.passes legend {
		padding: 0;
		margin-bottom: 0.375rem;
	}

	.passes label {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
	}

	dl {
		display: grid;
		width: min(26rem, calc(100vw - 3rem));
		grid-template-columns: max-content 1fr;
		gap: 0.375rem 1rem;
		margin: 0;
		padding: 0.25rem;
		font-size: var(--size-s);
	}

	dt {
		color: var(--text-2);
		font-family: var(--mono);
		white-space: nowrap;
	}

	dd {
		margin: 0;
	}
</style>
