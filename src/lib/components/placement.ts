import { getContext, setContext } from 'svelte';

/**
 * Where a Popover's panel shows: below its button (or above, in `.opens-up`);
 * in the flow under its row of buttons (inside a sheet); or fixed to the window under it
 * (inside a row that scrolls sideways, which would clip it).
 */
export type Placement = 'below' | 'inline' | 'fixed';

const PLACEMENT = Symbol('popover placement');

/** Sets how the popovers inside the calling component place their panels. */
export function placePanels(placement: () => Placement): void {
	setContext(PLACEMENT, placement);
}

/** How a popover places its panel, as set above it (below its button by default). */
export function panelPlacement(): () => Placement {
	return getContext<(() => Placement) | undefined>(PLACEMENT) ?? (() => 'below');
}
