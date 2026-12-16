import * as alphaTab from '@coderline/alphatab';
import { describe, expect, it } from 'vitest';
import {
	applyLettering,
	applyPaperColours,
	HIDDEN_ELEMENTS,
	sameColours,
	type PaperColours
} from './paper';

const dark: PaperColours = {
	mainGlyphColor: '#e8eaed',
	scoreInfoColor: '#e8eaed',
	secondaryGlyphColor: '#e8eaed73',
	staffLineColor: '#454950',
	barSeparatorColor: '#6c7179',
	barNumberColor: '#7f858d'
};

describe('applyPaperColours', () => {
	it('gives alphaTab the colours, alpha included', () => {
		const resources = new alphaTab.Settings().display.resources;
		applyPaperColours(resources, dark);
		expect(resources.mainGlyphColor.rgba).toBe('#E8EAED');
		expect(resources.staffLineColor.rgba).toBe('#454950');
		expect(resources.secondaryGlyphColor.a).toBe(0x73);
		expect(resources.barNumberColor.rgba).toBe('#7F858D');
	});

	it('compares colour sets', () => {
		expect(sameColours(dark, { ...dark })).toBe(true);
		expect(sameColours(dark, { ...dark, staffLineColor: '#a5a5a5' })).toBe(false);
		expect(sameColours(null, dark)).toBe(false);
	});
});

describe('applyLettering', () => {
	const family = "'Inter Variable', system-ui, sans-serif";
	const { NotationElement } = alphaTab;

	it('letters everything in the app’s font, upright', () => {
		const resources = new alphaTab.Settings().display.resources;
		applyLettering(resources, family);
		expect(resources.elementFonts.size).toBeGreaterThan(10);
		for (const font of resources.elementFonts.values()) {
			expect(font.families).toEqual(['Inter Variable', 'system-ui', 'sans-serif']);
			expect(font.isItalic).toBe(false);
			expect(font.size).toBeLessThanOrEqual(13);
		}
	});

	it('makes the fret numbers bold, the section names bold and the bar numbers small', () => {
		const resources = new alphaTab.Settings().display.resources;
		applyLettering(resources, family);
		expect(resources.tablatureFont.isBold).toBe(true);
		expect(resources.tablatureFont.size).toBe(13);
		expect(resources.elementFonts.get(NotationElement.EffectMarker)?.isBold).toBe(true);
		expect(resources.elementFonts.get(NotationElement.EffectChordNames)?.isBold).toBe(true);
		expect(resources.elementFonts.get(NotationElement.BarNumber)?.size).toBe(10);
		expect(resources.elementFonts.get(NotationElement.BarNumber)?.isBold).toBe(false);
	});
});

describe('HIDDEN_ELEMENTS', () => {
	it('hides the title block, the track names and alphaTab’s own lyrics', () => {
		const { NotationElement } = alphaTab;
		for (const element of [
			NotationElement.ScoreTitle,
			NotationElement.ScoreArtist,
			NotationElement.TrackNames,
			NotationElement.EffectLyrics
		]) {
			expect(HIDDEN_ELEMENTS).toContain(element);
		}
		// What a tab is read by stays.
		for (const element of [
			NotationElement.EffectMarker,
			NotationElement.EffectChordNames,
			NotationElement.EffectTempo,
			NotationElement.EffectLetRing,
			NotationElement.EffectPalmMute
		]) {
			expect(HIDDEN_ELEMENTS).not.toContain(element);
		}
	});
});
