// Helpers for the tests of the player's and the editor's keys: every key of a
// US (QWERTY) keyboard, as the browser reports its presses.

import type { KeyPress } from './keys';

const NAMED = ['Backspace', 'Delete', 'Insert', 'Home', 'End', 'Escape', 'Enter', 'Tab'].concat(
	['Left', 'Right', 'Up', 'Down'].map((direction) => `Arrow${direction}`)
);

/** [code, character without Shift, character with Shift]. */
const US_KEYS: [string, string, string][] = [
	...[...'abcdefghijklmnopqrstuvwxyz'].map((letter): [string, string, string] => [
		`Key${letter.toUpperCase()}`,
		letter,
		letter.toUpperCase()
	]),
	...[...')!@#$%^&*('].map((symbol, digit): [string, string, string] => [
		`Digit${digit}`,
		String(digit),
		symbol
	]),
	['Minus', '-', '_'],
	['Equal', '=', '+'],
	['BracketLeft', '[', '{'],
	['BracketRight', ']', '}'],
	['Backslash', '\\', '|'],
	['Semicolon', ';', ':'],
	['Quote', "'", '"'],
	['Backquote', '`', '~'],
	['Comma', ',', '<'],
	['Period', '.', '>'],
	['Slash', '/', '?'],
	['Space', ' ', ' '],
	...NAMED.map((name): [string, string, string] => [name, name, name])
];

/** Every press of a US keyboard, alone and with Shift, Ctrl, Ctrl+Shift and Alt, by name: "Shift+KeyN". */
export function usPresses(): [string, KeyPress][] {
	return ['', 'Shift+', 'Ctrl+', 'Ctrl+Shift+', 'Alt+'].flatMap((modifiers) =>
		US_KEYS.map(([code, plain, shifted]): [string, KeyPress] => {
			const shiftKey = modifiers.includes('Shift');
			return [
				modifiers + code,
				{
					key: shiftKey ? shifted : plain,
					code,
					shiftKey,
					ctrlKey: modifiers.includes('Ctrl'),
					altKey: modifiers.includes('Alt'),
					metaKey: false
				}
			];
		})
	);
}
