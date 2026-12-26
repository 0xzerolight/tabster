// Which notes standard notation beams together. A file may set the groups for
// a bar, and Guitar Pro stores those of 4/4 on bars of any metre; alphaTab
// follows them, and carries them on into the next metre. Such a bar gets the
// groups of its own metre instead (rhythm.ts), on the score itself: alphaTab
// draws from a copy that works out the groups in force again, and its Guitar
// Pro writer writes those.

import * as alphaTab from '@coderline/alphatab/core';
import { beamGroups } from './rhythm';

type BeamingRules = alphaTab.model.BeamingRules;
/** With the groups in force, set here or on a bar before (left out of alphaTab's types). */
type MasterBar = alphaTab.model.MasterBar & { actualBeamingRules?: BeamingRules };

/** A whole note in ticks. */
const WHOLE = 3840;

/** The groups set here, each with what the bar had from the file. */
const corrected = new WeakMap<BeamingRules, BeamingRules | undefined>();

/** The groups the file sets on a bar itself, whatever `correctBeaming` gave it. */
export function fileBeaming({ beamingRules }: MasterBar): BeamingRules | undefined {
	return beamingRules && corrected.has(beamingRules) ? corrected.get(beamingRules) : beamingRules;
}

const metreOf = (bar: MasterBar) => `${bar.timeSignatureNumerator}/${bar.timeSignatureDenominator}`;

/** Whether the groups add up to the bar's length, for every note value they are set for. */
function fill(rules: BeamingRules, bar: MasterBar): boolean {
	return [...rules.groups].every(
		([value, sizes]) =>
			(sizes.reduce((sum, notes) => sum + notes, 0) * WHOLE) / value ===
			bar.calculateDuration(false)
	);
}

/** The groups of the bar's metre, over and over until the bar is full. */
function metreRules(bar: MasterBar): BeamingRules {
	const value = Math.max(alphaTab.model.Duration.Eighth, bar.timeSignatureDenominator);
	const groups = beamGroups(bar.timeSignatureNumerator, bar.timeSignatureDenominator);
	const sizes: number[] = [];
	let left = bar.calculateDuration(false);
	while (left > 0) {
		const ticks = Math.min(groups[sizes.length % groups.length], left);
		sizes.push((ticks * value) / WHOLE);
		left -= ticks;
	}
	return rulesOf([[value, sizes]]);
}

function rulesOf(groups: Iterable<[alphaTab.model.Duration, number[]]>): BeamingRules {
	const rules = new alphaTab.model.BeamingRules();
	rules.groups = new Map(groups);
	return rules;
}

/**
 * Gives every bar groups that fit it: the last ones the file set, where they
 * are for the bar's metre and fill it, else those of the metre. A song that
 * sets none stays without. Call after the score is loaded and after edits.
 */
export function correctBeaming(score: alphaTab.model.Score): void {
	/** The last groups the file set, and the metre of their bar. */
	let file: { rules: BeamingRules; metre: string } | null = null;
	/** The groups that would go on into the bar, and the metre they fit. */
	let standing: { rules: BeamingRules; metre: string; ofFile: boolean } | null = null;
	for (const bar of score.masterBars as MasterBar[]) {
		const own = (bar.beamingRules = fileBeaming(bar));
		const metre = metreOf(bar);
		if (own) file = { rules: own, metre };
		if (!file) continue;
		const ofFile = file.metre === metre && fill(file.rules, bar);
		if (own && ofFile) standing = { rules: own, metre, ofFile };
		else if (own || !standing || standing.metre !== metre || standing.ofFile !== ofFile) {
			const rules: BeamingRules = ofFile ? rulesOf(file.rules.groups) : metreRules(bar);
			corrected.set(rules, own);
			bar.beamingRules = rules;
			standing = { rules, metre, ofFile };
		}
		bar.actualBeamingRules = standing.rules;
	}
}
