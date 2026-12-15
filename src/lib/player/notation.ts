// The Tab / Sheet switch. alphaTab draws a staff's tablature or standard
// notation according to flags on the staff (the docs advise against the global
// stave profile), so the view is applied by setting those flags. The file's
// own flags are remembered, so an export writes the file as it was.

import type * as alphaTab from '@coderline/alphatab';
import type { Notation } from './state';

type Staff = alphaTab.model.Staff;
type Score = alphaTab.model.Score;

interface StaffFlags {
	showTablature: boolean;
	showStandardNotation: boolean;
	showSlash: boolean;
	showNumbered: boolean;
}

const original = new WeakMap<Staff, StaffFlags>();

function flagsOf(staff: Staff): StaffFlags {
	const { showTablature, showStandardNotation, showSlash, showNumbered } = staff;
	return { showTablature, showStandardNotation, showSlash, showNumbered };
}

/** Whether a staff can be drawn as tablature: it has strings and is not percussion. */
export function hasTablature(staff: Pick<Staff, 'isPercussion' | 'tuning'>): boolean {
	return !staff.isPercussion && staff.tuning.length > 0;
}

/**
 * The flags a staff gets in a view. Staves without strings (drums, piano,
 * voice) always show standard notation, the only one they have.
 */
export function viewFlags(
	staff: Pick<Staff, 'isPercussion' | 'tuning'>,
	notation: Notation
): StaffFlags {
	const tab = hasTablature(staff);
	return {
		showTablature: tab && notation !== 'score',
		showStandardNotation: !tab || notation !== 'tab',
		showSlash: false,
		showNumbered: false
	};
}

/** Sets every staff's flags for the view; call `api.render()` afterwards. */
export function applyNotation(score: Score, notation: Notation): void {
	for (const track of score.tracks) {
		for (const staff of track.staves) {
			if (!original.has(staff)) original.set(staff, flagsOf(staff));
			Object.assign(staff, viewFlags(staff, notation));
		}
	}
}

/**
 * Runs `work` with every staff's flags as the file had them, then puts the
 * view's flags back: for exporting the score as it was written.
 */
export function withFileNotation<T>(score: Score, work: () => T): T {
	const current = new Map<Staff, StaffFlags>();
	for (const track of score.tracks) {
		for (const staff of track.staves) {
			const flags = original.get(staff);
			if (!flags) continue;
			current.set(staff, flagsOf(staff));
			Object.assign(staff, flags);
		}
	}
	try {
		return work();
	} finally {
		for (const [staff, flags] of current) Object.assign(staff, flags);
	}
}

/** The view after Shift+N: Tab and Sheet swap; Both goes to Tab. */
export function nextNotation(notation: Notation): Notation {
	return notation === 'tab' ? 'score' : 'tab';
}
