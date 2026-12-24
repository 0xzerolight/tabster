<script lang="ts" module>
	const DATE = { day: 'numeric', month: 'short', year: 'numeric' } as const;
	const CLOCK = { hour: '2-digit', minute: '2-digit' } as const;

	const formats = {
		utc: new Intl.DateTimeFormat('en-GB', { ...DATE, timeZone: 'UTC' }),
		utcClock: new Intl.DateTimeFormat('en-GB', { ...DATE, ...CLOCK, timeZone: 'UTC' }),
		local: new Intl.DateTimeFormat('en-GB', DATE),
		localClock: new Intl.DateTimeFormat('en-GB', { ...DATE, ...CLOCK })
	};
</script>

<script lang="ts">
	import { onMount } from 'svelte';

	// A date in the browser's time zone. The server does not know the zone, so
	// it writes UTC, which hydration must find unchanged: that text only holds
	// the place, unseen, until the component is mounted.

	interface Props {
		/** The moment, as the server stores it (ISO 8601, UTC). */
		value: string;
		/** Hours and minutes after the date. */
		clock?: boolean;
	}

	let { value, clock = false }: Props = $props();

	let mounted = $state(false);
	onMount(() => {
		mounted = true;
	});

	let format = $derived(formats[`${mounted ? 'local' : 'utc'}${clock ? 'Clock' : ''}`]);
</script>

<time datetime={value} class:pending={!mounted}>{format.format(new Date(value))}</time>

<style>
	.pending {
		visibility: hidden;
	}
</style>
