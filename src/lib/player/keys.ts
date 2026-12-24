// The player's keyboard shortcuts, as Songsterr has them. A binding maps a key
// (plus exact Shift/Alt) to an action name; the page maps action names to what
// they do. To add a key, add a binding here and handle its action on the page.
// E opens the tab editor, whose own keys (#lib/editor/keys.ts) take precedence
// while it is open (Up and Down move between strings there).

export type PlayerAction =
	| 'playPause'
	| 'toLoopStart'
	| 'cursorBack'
	| 'cursorForward'
	| 'lineUp'
	| 'lineDown'
	| 'tracks'
	| 'speed'
	| 'loop'
	| 'loopEndForward'
	| 'loopEndBack'
	| 'mute'
	| 'solo'
	| 'countIn'
	| 'metronome'
	| 'print'
	| 'legend'
	| 'notation'
	| 'zoomIn'
	| 'zoomOut'
	| 'fullscreen'
	| 'editor'
	| 'search'
	| 'keys'
	| 'close';

/** What each action does, in the order the list of keys shows them. */
export const PLAYER_ACTIONS: Record<PlayerAction, string> = {
	playPause: 'Play or pause; press a button you reached with Tab',
	toLoopStart: 'Back to the start, or to the first selected bar',
	cursorBack: 'One beat back',
	cursorForward: 'One beat forward',
	lineUp: 'One line up',
	lineDown: 'One line down',
	loop: 'Loop on or off',
	loopEndBack: 'Select one bar fewer',
	loopEndForward: 'Select one bar more',
	tracks: 'Tracks',
	speed: 'Playback speed',
	mute: 'Mute the shown track',
	solo: 'Solo the shown track',
	countIn: 'Count-in on or off',
	metronome: 'Metronome on or off',
	notation: 'Tab or sheet',
	zoomIn: 'Zoom in',
	zoomOut: 'Zoom out',
	fullscreen: 'Full screen on or off',
	legend: 'Drum legend',
	print: 'Print',
	editor: 'Open or close the tab editor',
	search: 'Search the library',
	keys: 'This list',
	close: 'Close a panel, or clear the selection'
};

export interface KeyBinding {
	/** `KeyboardEvent.key`, lowercase for letters: "m", " ", "ArrowLeft". */
	key: string;
	shift?: boolean;
	alt?: boolean;
	/** Whether a held key repeats the action (cursor moves do, toggles do not). */
	repeat?: boolean;
	/** Whether the key also works while focus is in a form field (Escape does). */
	inFields?: boolean;
	/** Whether the key also works while a slider has the focus, which has no use for it (Space). */
	onSliders?: boolean;
	action: PlayerAction;
	/** How the key is written in tooltips: "Shift+N". */
	label: string;
}

export const PLAYER_KEYS: readonly KeyBinding[] = [
	{ key: ' ', onSliders: true, action: 'playPause', label: 'Space' },
	{ key: 'Backspace', action: 'toLoopStart', label: 'Backspace' },
	{ key: 'ArrowLeft', action: 'cursorBack', repeat: true, label: '←' },
	{ key: 'ArrowRight', action: 'cursorForward', repeat: true, label: '→' },
	{ key: 'ArrowLeft', shift: true, action: 'loopEndBack', repeat: true, label: 'Shift+←' },
	{ key: 'ArrowRight', shift: true, action: 'loopEndForward', repeat: true, label: 'Shift+→' },
	{ key: 'ArrowUp', action: 'lineUp', repeat: true, label: '↑' },
	{ key: 'ArrowDown', action: 'lineDown', repeat: true, label: '↓' },
	{ key: 't', action: 'tracks', label: 'T' },
	{ key: 's', action: 'speed', label: 'S' },
	{ key: 'l', action: 'loop', label: 'L' },
	{ key: 'm', action: 'mute', label: 'M' },
	{ key: 'm', alt: true, action: 'solo', label: 'Alt+M' },
	{ key: 'c', action: 'countIn', label: 'C' },
	{ key: 'n', action: 'metronome', label: 'N' },
	{ key: 'n', shift: true, action: 'notation', label: 'Shift+N' },
	// Plus is a shifted key on some keyboards and its own on others and on the number pad.
	{ key: '+', action: 'zoomIn', label: '+' },
	{ key: '+', shift: true, action: 'zoomIn', label: '+' },
	{ key: '=', action: 'zoomIn', label: '=' },
	{ key: '-', action: 'zoomOut', label: '-' },
	{ key: 'f', action: 'fullscreen', label: 'F' },
	{ key: 'p', action: 'print', label: 'P' },
	{ key: 'l', alt: true, action: 'legend', label: 'Alt+L' },
	{ key: 'e', action: 'editor', label: 'E' },
	// The slash too is a shifted key on some keyboards.
	{ key: '/', action: 'search', label: '/' },
	{ key: '/', shift: true, action: 'search', label: '/' },
	{ key: '?', shift: true, action: 'keys', label: '?' },
	{ key: 'Escape', inFields: true, action: 'close', label: 'Esc' }
];

/** The parts of a KeyboardEvent the key map reads. */
export interface KeyPress {
	key: string;
	code?: string;
	shiftKey: boolean;
	altKey: boolean;
	ctrlKey: boolean;
	metaKey: boolean;
	repeat?: boolean;
	isComposing?: boolean;
	target?: unknown;
}

/**
 * The key a binding compares with: letters in lowercase. When Alt (Option on
 * a Mac) turned a letter key into another character ("µ" for M), or the
 * keyboard writes another alphabet, the physical key's letter is used instead.
 * Any other symbol is itself: "." is on the E key of a Dvorak keyboard.
 */
export function normaliseKey(press: Pick<KeyPress, 'key' | 'code' | 'altKey'>): string {
	if (press.key.length === 1) {
		const lower = press.key.toLowerCase();
		if (/^[a-z ]$/.test(lower)) return lower;
		if (!press.altKey && lower.charCodeAt(0) < 128) return lower;
		const letter = /^Key([A-Z])$/.exec(press.code ?? '');
		if (letter) return letter[1].toLowerCase();
		return lower;
	}
	return press.key;
}

/**
 * Whether the event's target is a form field or editable text, where keys
 * belong to the field: text inputs, sliders, selects, text areas and
 * contenteditable elements.
 */
export function isTypingTarget(target: unknown): boolean {
	if (typeof target !== 'object' || target === null) return false;
	const element = target as { tagName?: unknown; isContentEditable?: unknown };
	if (element.isContentEditable === true) return true;
	const tag = typeof element.tagName === 'string' ? element.tagName.toUpperCase() : '';
	return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

const isSlider = (target: unknown) => (target as { type?: unknown } | null)?.type === 'range';

/** The binding a key press triggers, or null. Ctrl and Meta combinations stay the browser's. */
export function bindingFor(
	press: KeyPress,
	bindings: readonly KeyBinding[] = PLAYER_KEYS
): KeyBinding | null {
	if (press.ctrlKey || press.metaKey || press.isComposing) return null;
	const key = normaliseKey(press);
	const binding = bindings.find(
		(candidate) =>
			candidate.key === key &&
			(candidate.shift ?? false) === press.shiftKey &&
			(candidate.alt ?? false) === press.altKey
	);
	if (!binding) return null;
	if (press.repeat && !binding.repeat) return null;
	if (!binding.inFields && isTypingTarget(press.target)) {
		if (!binding.onSliders || !isSlider(press.target)) return null;
	}
	return binding;
}

/** Whether a key press scrolls the page a screen up or down, or to one of its ends. */
export function isScrollKey(press: KeyPress): boolean {
	return (
		['PageUp', 'PageDown', 'Home', 'End'].includes(press.key) &&
		!press.altKey &&
		!press.ctrlKey &&
		!press.metaKey &&
		!isTypingTarget(press.target)
	);
}

/** The tooltip label of an action's key: "Space", "Shift+N". */
export function keyLabel(action: PlayerAction, bindings: readonly KeyBinding[] = PLAYER_KEYS) {
	return bindings.find((binding) => binding.action === action)?.label ?? '';
}

/** Every key of an action, each once: ["+", "="]. */
export function keyLabels(action: PlayerAction, bindings: readonly KeyBinding[] = PLAYER_KEYS) {
	return [
		...new Set(bindings.filter((binding) => binding.action === action).map(({ label }) => label))
	];
}
