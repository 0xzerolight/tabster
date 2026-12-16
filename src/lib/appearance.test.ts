import { describe, expect, it } from 'vitest';
import { APPEARANCE_RULES, DEFAULT_APPEARANCE, shadeOf } from './appearance';
import { readState, validatePatch } from './player/state';

describe('shadeOf', () => {
	it('is the choice, or the system’s mode when following it', () => {
		expect(shadeOf('light', true)).toBe('light');
		expect(shadeOf('dark', false)).toBe('dark');
		expect(shadeOf('system', false)).toBe('light');
		expect(shadeOf('system', true)).toBe('dark');
	});
});

describe('the appearance rules', () => {
	it('take a theme and a highlight colour', () => {
		expect(validatePatch(APPEARANCE_RULES, { theme: 'dark', accent: 'rust' })).toEqual({
			patch: { theme: 'dark', accent: 'rust' }
		});
		expect(validatePatch(APPEARANCE_RULES, { accent: 'green' })).toEqual({
			patch: { accent: 'green' }
		});
	});

	it('refuse anything else', () => {
		expect(validatePatch(APPEARANCE_RULES, { theme: 'sepia' })).toEqual({
			error: 'theme must be one of "system", "light", "dark".'
		});
		expect(validatePatch(APPEARANCE_RULES, { accent: 'amber' })).toEqual({
			error: 'accent must be one of "blue", "green", "rust".'
		});
		expect(validatePatch(APPEARANCE_RULES, { paper: 'dark' })).toHaveProperty('error');
	});

	it('read a stored document, a broken field as its default', () => {
		expect(DEFAULT_APPEARANCE).toEqual({ theme: 'system', accent: 'blue' });
		expect(readState(APPEARANCE_RULES, DEFAULT_APPEARANCE, { theme: 'dark', accent: 7 })).toEqual({
			theme: 'dark',
			accent: 'blue'
		});
	});
});
