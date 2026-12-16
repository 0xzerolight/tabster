// The appearance as the page shows it: the saved one (the root layout's
// data) with what was chosen since. The root layout makes one and puts it in
// context; the theme controls and the notation (which alphaTab draws in the
// theme's colours) read it there.

import { getContext, setContext } from 'svelte';
import { MediaQuery } from 'svelte/reactivity';
import { resolve } from '$app/paths';
import { shadeOf, type Accent, type Appearance, type Shade, type Theme } from './appearance';

const KEY = Symbol('appearance');

export class AppearanceState {
	#saved: () => Appearance;
	#saves: () => boolean;
	#chosen = $state<Partial<Appearance>>({});
	#systemDark = new MediaQuery('(prefers-color-scheme: dark)');
	/** The last change could not be saved: it shows here, but not in other browsers. */
	failed = $state(false);

	constructor(saved: () => Appearance, saves: () => boolean) {
		this.#saved = saved;
		this.#saves = saves;
	}

	get theme(): Theme {
		return this.#chosen.theme ?? this.#saved().theme;
	}

	get accent(): Accent {
		return this.#chosen.accent ?? this.#saved().accent;
	}

	/** Light or dark, as shown now. */
	get shade(): Shade {
		return shadeOf(this.theme, this.#systemDark.current);
	}

	/** Shows the change at once and saves it, unless the page saves nothing. */
	set(patch: Partial<Appearance>): void {
		this.#chosen = { ...this.#chosen, ...patch };
		this.failed = false;
		if (!this.#saves()) return;
		fetch(resolve('/api/preferences/appearance'), {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(patch)
		}).then(
			(response) => (this.failed = !response.ok),
			() => (this.failed = true)
		);
	}
}

/**
 * Called by the root layout: the appearance for every component under it.
 * `saves` is false on a page that changes nothing on the server (a shared
 * tab), where a choice lasts until the page is left.
 */
export function setAppearance(saved: () => Appearance, saves: () => boolean): AppearanceState {
	return setContext(KEY, new AppearanceState(saved, saves));
}

export function getAppearance(): AppearanceState {
	return getContext<AppearanceState>(KEY);
}
