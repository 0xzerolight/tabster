import path from 'node:path';
import { defineConfig, type Plugin } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { alphaTab } from '@coderline/alphatab-vite';
import about from './package.json' with { type: 'json' };

/**
 * Puts Tabster's effects (src/lib/player/effects/hook.ts) into the worker
 * alphaTab's player runs its synthesizer in: the worker's entry file is
 * alphaTab's own, loaded by alphaTab's own code, so the install is written at
 * its top. It imports alphaTab's core as that file does, so both get the same
 * copy. alphaTab's documented way in, `Environment.initializeMain`, would
 * replace its audio worklet loader too, which it does not export.
 */
function synthEffects(): Plugin {
	const hook = path.resolve(import.meta.dirname, 'src/lib/player/effects/hook.ts');
	const entry = /[\\/]alphaTab\.worker\.mjs(\?|$)/;
	/** Whether a browser build took alphaTab in, and whether its worker entry came by. */
	let player = false;
	let installed = false;
	return {
		name: 'tabster-synth-effects',
		enforce: 'pre',
		transform(code, id, options) {
			if (options?.ssr) return;
			if (/[\\/]alphaTab\.mjs(\?|$)/.test(id)) player = true;
			if (!entry.test(id)) return;
			if (!code.includes('./alphaTab.core.mjs')) {
				this.error("alphaTab's worker entry no longer imports ./alphaTab.core.mjs");
			}
			installed = true;
			return {
				code: `import * as tabsterAlphaTab from './alphaTab.core.mjs';\nimport { installEffects as tabsterInstallEffects } from ${JSON.stringify(hook)};\ntabsterInstallEffects(tabsterAlphaTab);\n${code}`,
				map: null
			};
		},
		buildEnd() {
			if (player && !installed) {
				this.error("alphaTab's worker entry was not found: the player would have no effects");
			}
		}
	};
}

export default defineConfig({
	// What the About dialog says (src/app.d.ts).
	define: {
		__TABSTER_VERSION__: JSON.stringify(about.version),
		__TABSTER_SOURCE__: JSON.stringify(about.repository)
	},
	plugins: [
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			// SvelteKit's origin check refuses every form submission over plain http
			// (the Node adapter assumes https); src/lib/server/csrf.ts replaces it.
			csrf: { trustedOrigins: ['*'] }
		}),
		// Emits alphaTab's worker and audio worklet as build chunks and copies its
		// font and SoundFont into static/font/ and static/soundfont/ (both gitignored).
		alphaTab(),
		synthEffects()
	],
	test: {
		expect: { requireAssertions: true },
		projects: [
			{
				extends: './vite.config.ts',
				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
