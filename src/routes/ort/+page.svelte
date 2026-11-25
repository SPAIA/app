<script lang="ts">
	import { enhance } from '$app/forms';
	import { page } from '$app/state';
	import { _, locale } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Spinner } from '$lib/components/ui/spinner';
	import { PLACE_TYPES, isPlaceType, type PlaceType } from '$lib/placeTypes';

	let { data, form } = $props();

	const initialType = page.url.searchParams.get('type');
	let placeType = $state<PlaceType | null>(isPlaceType(initialType) ? initialType : null);
	let submitting = $state(false);

	function addNow() {
		if (!placeType) return;
		// Full navigation: /ort/start is a server redirect (sign-up → free spot → /spot/new), not a page.
		window.location.href = `/ort/start?type=${placeType}`;
	}
</script>

<svelte:head>
	<title>{$_('ort.title')}</title>
</svelte:head>

<div class="flex flex-col gap-8 px-5 pt-10 pb-8">
	<header class="flex flex-col gap-4">
		<h1 class="spaia-display">{$_('ort.headline')}</h1>
		<p class="text-[15px] leading-[1.55] text-muted-foreground">
			{$_('ort.intro')}
		</p>
	</header>

	<div class="grid grid-cols-2 gap-3" role="radiogroup" aria-label={$_('ort.typeLabel')}>
		{#each PLACE_TYPES as type}
			<button
				type="button"
				role="radio"
				aria-checked={placeType === type.id}
				onclick={() => (placeType = type.id)}
				class="flex min-h-14 items-center gap-2 rounded-xl border-2 px-4 py-3 text-left text-[15px] font-medium transition-colors
					{placeType === type.id ? 'border-primary bg-accent text-accent-foreground' : 'border-border bg-card'}
					{type.id === 'anderer' ? 'col-span-2' : ''}"
			>
				<span class="text-xl" aria-hidden="true">{type.emoji}</span>{$_(`ort.type.${type.id}`)}
			</button>
		{/each}
	</div>

	<div class="flex flex-col gap-3">
		<Button size="lg" class="h-14 w-full text-[14.5px] font-semibold" disabled={!placeType} onclick={addNow}>
			{$_('ort.addNow')}
		</Button>
		{#if !data.signedIn}
			<p class="text-center text-[13px] leading-[1.5] text-muted-foreground">
				{$_('ort.signupNote')}
			</p>
		{/if}
	</div>

	<section class="flex flex-col gap-4 rounded-xl bg-card p-5">
		{#if form?.success}
			<p class="spaia-title text-lg">{$_('ort.sent.title')}</p>
			<p class="text-[15px] leading-[1.55]">{$_('ort.sent.body')}</p>
		{:else}
			<h2 class="spaia-title text-lg">{$_('ort.remind.title')}</h2>
			<form
				method="POST"
				action="?/remind"
				class="flex flex-col gap-3"
				use:enhance={() => {
					submitting = true;
					return async ({ update }) => {
						await update({ reset: false });
						submitting = false;
					};
				}}
			>
				<input type="hidden" name="lang" value={$locale?.split('-')[0] ?? 'en'} />
				<input type="hidden" name="place_type" value={placeType ?? ''} />
				<!-- as a field, not the query: action="?/remind" replaces the page's query string -->
				<input type="hidden" name="from" value={page.url.searchParams.get('from') ?? ''} />
				<Input
					type="email"
					name="email"
					required
					autocomplete="email"
					inputmode="email"
					placeholder={$_('ort.remind.placeholder')}
					aria-label={$_('ort.remind.emailLabel')}
					class="h-12 text-[15px]"
				/>
				{#if form?.error}
					<p class="text-[13px] text-destructive" role="alert">
						{form.error === 'invalid' ? $_('ort.remind.invalid') : $_('ort.remind.failed')}
					</p>
				{/if}
				<Button type="submit" variant="outline" size="lg" class="h-12 w-full text-[14.5px] font-semibold" disabled={submitting}>
					{#if submitting}<Spinner size="sm" />{/if}
					{$_('ort.remind.send')}
				</Button>
				<p class="text-[12px] leading-[1.45] text-muted-foreground">
					{$_('ort.remind.fineprint')}
					<a href="/privacy" class="underline">{$_('ort.remind.privacy')}</a>
				</p>
			</form>
		{/if}
	</section>
</div>
