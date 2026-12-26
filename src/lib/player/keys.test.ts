import { describe, expect, it } from 'vitest';
import { usPresses } from './key-testing';
import {
	bindingFor,
	isScrollKey,
	isTypingTarget,
	keyLabel,
	keyLabels,
	normaliseKey,
	PLAYER_ACTIONS,
	PLAYER_KEYS,
	type PlayerAction,
	type KeyPress
} from './keys';

const press = (key: string, extra: Partial<KeyPress> = {}): KeyPress => ({
	key,
	shiftKey: false,
	altKey: false,
	ctrlKey: false,
	metaKey: false,
	...extra
});

const action = (key: string, extra?: Partial<KeyPress>) => bindingFor(press(key, extra))?.action;

describe('bindingFor', () => {
	it('answers these presses of a US keyboard and no others', () => {
		const answered = usPresses().flatMap(([name, press]) => {
			const found = bindingFor(press);
			return found ? [[name, found.action]] : [];
		});
		expect(Object.fromEntries(answered)).toEqual({
			Space: 'playPause',
			Backspace: 'toLoopStart',
			ArrowLeft: 'cursorBack',
			ArrowRight: 'cursorForward',
			'Shift+ArrowLeft': 'loopEndBack',
			'Shift+ArrowRight': 'loopEndForward',
			ArrowUp: 'lineUp',
			ArrowDown: 'lineDown',
			KeyT: 'tracks',
			KeyS: 'speed',
			KeyL: 'loop',
			KeyM: 'mute',
			'Alt+KeyM': 'solo',
			KeyC: 'countIn',
			KeyN: 'metronome',
			'Shift+KeyN': 'notation',
			'Shift+Equal': 'zoomIn',
			Equal: 'zoomIn',
			Minus: 'zoomOut',
			KeyF: 'fullscreen',
			KeyP: 'print',
			'Alt+KeyL': 'legend',
			KeyE: 'editor',
			'Shift+Slash': 'keys',
			Escape: 'close'
		});
	});

	it("maps Songsterr's player keys", () => {
		expect(action(' ')).toBe('playPause');
		expect(action('Backspace')).toBe('toLoopStart');
		expect(action('ArrowLeft')).toBe('cursorBack');
		expect(action('ArrowRight')).toBe('cursorForward');
		expect(action('ArrowLeft', { shiftKey: true })).toBe('loopEndBack');
		expect(action('ArrowRight', { shiftKey: true })).toBe('loopEndForward');
		expect(action('ArrowUp')).toBe('lineUp');
		expect(action('ArrowDown')).toBe('lineDown');
		expect(action('t')).toBe('tracks');
		expect(action('s')).toBe('speed');
		expect(action('l')).toBe('loop');
		expect(action('m')).toBe('mute');
		expect(action('m', { altKey: true })).toBe('solo');
		expect(action('c')).toBe('countIn');
		expect(action('n')).toBe('metronome');
		expect(action('N', { shiftKey: true })).toBe('notation');
		expect(action('p')).toBe('print');
		expect(action('l', { altKey: true })).toBe('legend');
		expect(action('¬', { altKey: true, code: 'KeyL' })).toBe('legend');
		expect(action('e')).toBe('editor');
		expect(action('Escape')).toBe('close');
	});

	it('zooms, fills the screen and lists the keys', () => {
		expect(action('+', { shiftKey: true })).toBe('zoomIn');
		expect(action('+')).toBe('zoomIn');
		expect(action('=')).toBe('zoomIn');
		expect(action('-')).toBe('zoomOut');
		expect(action('f')).toBe('fullscreen');
		expect(action('?', { shiftKey: true })).toBe('keys');
		// Ctrl with plus or minus stays the browser's own zoom.
		expect(action('+', { ctrlKey: true })).toBeUndefined();
		expect(action('-', { ctrlKey: true })).toBeUndefined();
	});

	it('ignores letter case from Caps Lock but not a different Shift', () => {
		expect(action('T')).toBe('tracks');
		expect(action('T', { shiftKey: true })).toBeUndefined();
	});

	it('leaves Ctrl and Meta combinations to the browser', () => {
		expect(action('p', { ctrlKey: true })).toBeUndefined();
		expect(action('p', { metaKey: true })).toBeUndefined();
		expect(action(' ', { ctrlKey: true })).toBeUndefined();
	});

	it('repeats cursor moves on a held key, but not toggles', () => {
		expect(action('ArrowRight', { repeat: true })).toBe('cursorForward');
		expect(action('ArrowRight', { repeat: true, shiftKey: true })).toBe('loopEndForward');
		expect(action('ArrowDown', { repeat: true })).toBe('lineDown');
		expect(action('l', { repeat: true })).toBeUndefined();
		expect(action(' ', { repeat: true })).toBeUndefined();
	});

	it('does nothing while typing in a field, except Escape', () => {
		const input = { tagName: 'INPUT' };
		expect(action('l', { target: input })).toBeUndefined();
		expect(action(' ', { target: { tagName: 'textarea' } })).toBeUndefined();
		expect(action('ArrowRight', { target: { tagName: 'SELECT' } })).toBeUndefined();
		expect(action('m', { target: { tagName: 'DIV', isContentEditable: true } })).toBeUndefined();
		expect(action('Escape', { target: input })).toBe('close');
		expect(action('l', { target: { tagName: 'BUTTON' } })).toBe('loop');
	});

	it('plays or pauses from a slider, which keeps every other key', () => {
		const slider = { tagName: 'INPUT', type: 'range' };
		expect(action(' ', { target: slider })).toBe('playPause');
		for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'l', 'Backspace']) {
			expect(action(key, { target: slider }), key).toBeUndefined();
		}
		// A box to tick or to type in has a use for Space.
		expect(action(' ', { target: { tagName: 'INPUT', type: 'checkbox' } })).toBeUndefined();
		expect(action(' ', { target: { tagName: 'INPUT', type: 'text' } })).toBeUndefined();
	});

	it('ignores keys while an input method is composing', () => {
		expect(action('n', { isComposing: true })).toBeUndefined();
	});

	it('uses the physical letter when Alt turned it into another character', () => {
		expect(action('µ', { altKey: true, code: 'KeyM' })).toBe('solo');
	});

	it('uses the physical letter on a keyboard of another alphabet', () => {
		expect(action('е', { code: 'KeyT' })).toBe('tracks');
		expect(action('μ', { code: 'KeyM' })).toBe('mute');
	});

	it('reads a symbol as that symbol, whatever letter a US keyboard has on its key', () => {
		// Dvorak: "." on the E key.
		expect(action('.', { code: 'KeyE' })).toBeUndefined();
		// AZERTY: "," on the M key, "?" the same with Shift.
		expect(action(',', { code: 'KeyM' })).toBeUndefined();
		expect(action('?', { code: 'KeyM', shiftKey: true })).toBe('keys');
	});
});

describe('normaliseKey', () => {
	it('lowercases letters and keeps named keys', () => {
		expect(normaliseKey(press('N'))).toBe('n');
		expect(normaliseKey(press('ArrowLeft'))).toBe('ArrowLeft');
		expect(normaliseKey(press(' '))).toBe(' ');
		expect(normaliseKey(press('?', { code: 'Slash' }))).toBe('?');
	});
});

describe('isTypingTarget', () => {
	it('recognises form fields and editable text', () => {
		expect(isTypingTarget({ tagName: 'INPUT' })).toBe(true);
		expect(isTypingTarget({ tagName: 'SELECT' })).toBe(true);
		expect(isTypingTarget({ tagName: 'DIV', isContentEditable: true })).toBe(true);
		expect(isTypingTarget({ tagName: 'BUTTON' })).toBe(false);
		expect(isTypingTarget(null)).toBe(false);
		expect(isTypingTarget(undefined)).toBe(false);
	});
});

describe('isScrollKey', () => {
	it('knows the keys that scroll, but not in a field or with Ctrl', () => {
		for (const key of ['PageUp', 'PageDown', 'Home', 'End']) {
			expect(isScrollKey(press(key)), key).toBe(true);
		}
		expect(isScrollKey(press(' ', { shiftKey: true }))).toBe(true);
		expect(isScrollKey(press('ArrowDown'))).toBe(false);
		// Play, and what presses a button.
		expect(isScrollKey(press(' '))).toBe(false);
		expect(isScrollKey(press(' ', { shiftKey: true, target: { tagName: 'BUTTON' } }))).toBe(false);
		// The next tab of the browser.
		expect(isScrollKey(press('PageDown', { ctrlKey: true }))).toBe(false);
		expect(isScrollKey(press('Home', { target: { tagName: 'INPUT', type: 'range' } }))).toBe(false);
	});
});

describe('the key map', () => {
	it('binds each key combination once', () => {
		const combos = PLAYER_KEYS.map((key) => `${key.key}|${key.shift ?? false}|${key.alt ?? false}`);
		expect(new Set(combos).size).toBe(combos.length);
	});

	it('labels the keys for tooltips', () => {
		expect(keyLabel('notation')).toBe('Shift+N');
		expect(keyLabel('playPause')).toBe('Space');
	});

	it('lists every key of an action once, and has a key for every action', () => {
		expect(keyLabels('zoomIn')).toEqual(['+', '=']);
		expect(keyLabels('mute')).toEqual(['M']);
		for (const name of Object.keys(PLAYER_ACTIONS) as PlayerAction[]) {
			expect(keyLabels(name), name).not.toEqual([]);
		}
	});
});
