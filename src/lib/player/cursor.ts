// The playback cursor, as on Songsterr: the bar being played is tinted over
// its staff lines and a pill surrounds the beat. alphaTab's own cursor covers
// the whole line of notation instead, from the labels above the staff to the
// rhythm row and the words under it. alphaTab still says where the cursor is
// and when it moves (its cursor handler hook); only the shapes are Tabster's.

import * as alphaTab from '@coderline/alphatab';

type MasterBarBounds = alphaTab.rendering.MasterBarBounds;

/** At 100% zoom: the room around the staff lines, and the pill's width. */
export const CURSOR = { pad: 6, pill: 18 };

export interface StaffSpan {
	y: number;
	h: number;
}

/**
 * From the top line of a bar's highest staff to the bottom line of its lowest,
 * with a little room, since numbers on the outer lines reach past them. What
 * is highlighted in a bar (the cursor, a loop) covers this and no more.
 */
export function staffSpan(bar: MasterBarBounds, scale: number): StaffSpan {
	let top = bar.visualBounds.y;
	let bottom = top + bar.visualBounds.h;
	bar.bars.forEach(({ visualBounds: staff }, index) => {
		top = index === 0 ? staff.y : Math.min(top, staff.y);
		bottom = index === 0 ? staff.y + staff.h : Math.max(bottom, staff.y + staff.h);
	});
	const pad = CURSOR.pad * scale;
	return { y: top - pad, h: bottom - top + pad * 2 };
}

/** The cursor handler for alphaTab; `scale` gives the zoom, 1 for 100%. */
export function cursorHandler(scale: () => number): alphaTab.ICursorHandler {
	let pill: HTMLElement | null = null;

	function move(x: number, duration: number): void {
		if (!pill) return;
		pill.style.transition = duration > 0 ? `transform ${duration}ms linear` : 'none';
		pill.style.transform = `translate(${x}px, ${pill.dataset.y}px) translateX(-50%)`;
	}

	return {
		onAttach(cursors) {
			pill = document.createElement('div');
			pill.className = 'cursor-pill';
			pill.hidden = true;
			(cursors.cursorWrapper as alphaTab.platform.IHtmlElementContainer).element.append(pill);
		},
		onDetach() {
			pill?.remove();
			pill = null;
		},
		placeBarCursor(barCursor, beat) {
			const bar = beat.barBounds.masterBarBounds;
			const span = staffSpan(bar, scale());
			barCursor.setBounds(bar.visualBounds.x, span.y, bar.visualBounds.w, span.h);
		},
		placeBeatCursor(_beatCursor, beat, x) {
			if (!pill) return;
			const span = staffSpan(beat.barBounds.masterBarBounds, scale());
			pill.hidden = false;
			pill.dataset.y = String(span.y);
			pill.style.width = `${CURSOR.pill * scale()}px`;
			pill.style.height = `${span.h}px`;
			move(x, 0);
		},
		transitionBeatCursor(_beatCursor, _beat, x, nextX, duration, mode) {
			// As alphaTab's own cursor: towards the next beat and on past it at the
			// same speed, so the cursor does not stop when the next update is late.
			const factor =
				mode === alphaTab.midi.MidiTickLookupFindBeatResultCursorMode.ToNextBext ? 2 : 1;
			move(x + (nextX - x) * factor, duration * factor);
		}
	};
}
