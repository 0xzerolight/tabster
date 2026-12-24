<script lang="ts">
	import { asset } from '$app/paths';
	import Dialog from './Dialog.svelte';

	// Tabster's version, source and licence, and the work of others it is built on.

	interface Props {
		onclose: () => void;
	}

	let { onclose }: Props = $props();

	const CREDITS = [
		{
			name: 'alphaTab',
			href: 'https://github.com/CoderLine/alphaTab',
			what: 'draws the notation and plays it',
			licence: 'MPL-2.0'
		},
		{
			name: 'LAME',
			href: 'https://lame.sourceforge.io',
			what: 'makes the MP3 downloads',
			licence: 'LGPL-2.0-only'
		},
		{
			name: 'Inter',
			href: 'https://github.com/rsms/inter',
			what: 'the text font',
			licence: 'OFL-1.1'
		},
		{
			name: 'Bravura',
			href: 'https://github.com/steinbergmedia/bravura',
			what: 'the music font',
			licence: 'OFL-1.1'
		},
		{
			name: 'Lucide',
			href: 'https://lucide.dev',
			what: 'the icons',
			licence: 'ISC'
		}
	];
</script>

<Dialog title="About Tabster" {onclose}>
	<p>
		Version {__TABSTER_VERSION__}. Free software under the
		<a href="https://www.gnu.org/licenses/agpl-3.0.html" target="_blank" rel="noreferrer">
			AGPL-3.0-or-later
		</a>
		licence.
		<a href={__TABSTER_SOURCE__} target="_blank" rel="noreferrer external">Source code</a>
	</p>
	<h3>Made with</h3>
	<ul>
		{#each CREDITS as { name, href, what, licence } (name)}
			<li>
				<a {href} target="_blank" rel="noreferrer external">{name}</a>
				<span class="what">{what}</span>
				<span class="badge">{licence}</span>
			</li>
		{/each}
		<li>
			<a href={asset('sounds/CREDITS.txt')} target="_blank">The sounds</a>
			<span class="what">by several authors, each with a licence of their own</span>
		</li>
	</ul>
	<div class="buttons">
		<button type="button" class="primary" onclick={onclose}>Close</button>
	</div>
</Dialog>

<style>
	ul {
		display: grid;
		gap: 0.375rem;
		margin: 0;
		padding: 0;
		list-style: none;
	}

	li {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.125rem 0.5rem;
	}

	.what {
		flex: 1 1 8rem;
		color: var(--text-2);
	}
</style>
