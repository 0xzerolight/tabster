import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { alphaTab } from '@coderline/alphatab-vite';

export default defineConfig({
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
		alphaTab()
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
