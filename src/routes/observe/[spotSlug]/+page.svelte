<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { onMount, onDestroy } from 'svelte';
	import { sessionStore, resetSession } from '$lib/stores/session';
	import { resetSyncProgress, startSessionSync, stopSessionSync } from '$lib/session/sync';
	import SetupStep from '$lib/components/SetupStep.svelte';
	import ObserveStep from '$lib/components/ObserveStep.svelte';
	import ThankYouStep from '$lib/components/ThankYouStep.svelte';
	import CardsStep from '$lib/components/CardsStep.svelte';
	import MoodStep from '$lib/components/MoodStep.svelte';
	import SummaryStep from '$lib/components/SummaryStep.svelte';
	import type { PageData } from './$types';

	export let data: PageData;

	// A fresh page load always starts a fresh observation — guards against a
	// leftover in-memory session from a previously visited spot.
	onMount(() => {
		resetSession();
		resetSyncProgress();
		startSessionSync();
	});

	onDestroy(() => {
		stopSessionSync();
	});

	$: step = $sessionStore.step;
</script>

<svelte:head>
	<title>{data.spot.name} — {$_('app.name')}</title>
</svelte:head>

{#if step === 'moodBefore'}
	<MoodStep />
{:else if step === 'setup'}
	<SetupStep spot={data.spot} cover={data.cover} lastObservedAt={data.lastObservedAt} />
{:else if step === 'observe'}
	<ObserveStep insectTypes={data.insectTypes} />
{:else if step === 'thankyou'}
	<ThankYouStep />
{:else if step === 'cards'}
	<CardsStep insectTypes={data.insectTypes} />
{:else if step === 'summary'}
	<SummaryStep />
{/if}
