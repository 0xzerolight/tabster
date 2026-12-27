import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, type Rolldown } from 'vite';
import { defineConfig, type Plugin } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { alphaTab } from '@coderline/alphatab-vite';
import about from './package.json' with { type: 'json' };

/**
 * Puts Tabster's effects (src/lib/player/effects/hook.ts), its count-in
 * (src/lib/player/count-in.ts) and its clicks (src/lib/player/clicks.ts) into
 * the worker alphaTab's player runs its synthesizer in: the worker's entry
 * file is alphaTab's own, loaded by alphaTab's own code, so the install is written at
 * its top. It imports alphaTab's core as that file does, so both get the same
 * copy. alphaTab's documented way in, `Environment.initializeMain`, would
 * replace its audio worklet loader too, which it does not export.
 */
function synthEffects(): Plugin {
	const hook = path.resolve(import.meta.dirname, 'src/lib/player/effects/hook.ts');
	const countIn = path.resolve(import.meta.dirname, 'src/lib/player/count-in.ts');
	const clicks = path.resolve(import.meta.dirname, 'src/lib/player/clicks.ts');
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
				code: `import * as tabsterAlphaTab from './alphaTab.core.mjs';\nimport { installEffects as tabsterInstallEffects } from ${JSON.stringify(hook)};\nimport { installCountIn as tabsterInstallCountIn } from ${JSON.stringify(countIn)};\nimport { installClicks as tabsterInstallClicks } from ${JSON.stringify(clicks)};\ntabsterInstallEffects(tabsterAlphaTab);\ntabsterInstallCountIn(tabsterAlphaTab);\ntabsterInstallClicks(tabsterAlphaTab);\n${code}`,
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

/**
 * `import file from './x.ts?node-worker'` gives the URL of that module as a
 * file `new Worker(file)` of node:worker_threads can start. Vite only knows
 * browser workers, and Node can run neither TypeScript nor the `#lib` paths:
 * the production build makes the module an entry of the server's own build, so
 * it lands in build/server/ and loads the production dependencies from
 * node_modules; `vite dev` and the unit tests bundle it into Vite's cache.
 */
function nodeWorker(): Plugin {
	const suffix = '?node-worker';
	let cacheDir = '';
	const references = new Set<string>();
	return {
		name: 'tabster-node-worker',
		enforce: 'pre',
		configResolved(config) {
			cacheDir = config.cacheDir;
		},
		// Vitest keeps transformed modules between runs, by their own source: this
		// one would go on naming a bundle made before the worker's imports changed.
		configureVitest({ defineCacheKeyGenerator }) {
			defineCacheKeyGenerator(({ id }) => (id.endsWith(suffix) ? false : undefined));
		},
		async load(id) {
			if (!id.endsWith(suffix)) return;
			const entry = id.slice(0, -suffix.length);
			if (this.environment.mode === 'build') {
				const reference = this.emitFile({ type: 'chunk', id: entry });
				references.add(reference);
				return `export default new URL(import.meta.ROLLUP_FILE_URL_${reference});`;
			}
			const outDir = path.join(cacheDir, 'node-worker');
			const { output } = (await build({
				configFile: false,
				logLevel: 'warn',
				build: { ssr: entry, outDir, emptyOutDir: false }
			})) as Rolldown.RolldownOutput;
			for (const chunk of output) {
				if (chunk.type === 'chunk') chunk.moduleIds.forEach((module) => this.addWatchFile(module));
			}
			const file = pathToFileURL(path.join(outDir, output[0].fileName));
			return `export default new URL(${JSON.stringify(file.href)});`;
		},
		// Vite would give the path a browser asks for; Node needs the file beside the asking one.
		resolveFileUrl({ referenceId, relativePath }) {
			if (!references.has(referenceId)) return;
			return `new URL(${JSON.stringify(relativePath)}, import.meta.url).href`;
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
		synthEffects(),
		nodeWorker()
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
