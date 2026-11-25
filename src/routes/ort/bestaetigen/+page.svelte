<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';

	let { data } = $props();
	const startHref = $derived(`/ort/start${data.placeType ? `?type=${data.placeType}` : ''}`);
</script>

<svelte:head>
	<title>{$_('ort.confirm.title')}</title>
</svelte:head>

<div class="flex flex-col gap-6 px-5 pt-16 pb-8 text-center">
	<span class="text-5xl">🐛</span>
	{#if data.confirmed}
		<h1 class="spaia-title text-[28px] leading-[1.2]">{$_('ort.confirm.heading')}</h1>
		<p class="text-[15px] leading-[1.55] text-muted-foreground">
			{$_('ort.confirm.body')}
		</p>
		<Button href={startHref} size="lg" class="mt-2 h-14 w-full text-[14.5px] font-semibold">{$_('ort.addNow')}</Button>
		<p class="text-[13px] text-muted-foreground">{$_('ort.confirm.later')}</p>
	{:else}
		<h1 class="spaia-title text-[28px] leading-[1.2]">{$_('ort.confirm.expiredTitle')}</h1>
		<p class="text-[15px] leading-[1.55] text-muted-foreground">
			{$_('ort.confirm.expiredBody')}
		</p>
		<Button href="/ort" size="lg" class="mt-2 h-14 w-full text-[14.5px] font-semibold">{$_('ort.confirm.requestNew')}</Button>
	{/if}
</div>
