<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { getContext } from 'svelte';
	import type { Writable } from 'svelte/store';
	import LegalFooter from '$lib/components/LegalFooter.svelte';
	import LanguageSelect from '$lib/components/LanguageSelect.svelte';
	import { authClient } from '$lib/auth-client';
	import { Button } from '$lib/components/ui/button';

	const authUser = getContext<Writable<App.Locals['user']>>('authUser');

	let loggingOut = false;

	async function handleLogout() {
		loggingOut = true;
		await authClient.signOut();
		// Full reload so server load functions re-run without the session cookie.
		window.location.href = '/';
	}

	const steps = ['find', 'photo', 'discover'] as const;
</script>

<svelte:head>
	<title>{$_('app.name')} — {$_('landing.hero.headline')}</title>
	<meta name="description" content={$_('landing.patch.description')} />
</svelte:head>

<div class="flex min-h-dvh flex-col">
	<header class="flex items-center justify-between gap-3 px-5 py-5">
		<a href="/" class="font-display text-2xl font-extrabold tracking-tight">SPAIA</a>
		<LanguageSelect compact />
	</header>
	<div class="flex flex-1 flex-col gap-10 px-5 pt-5 pb-10">
		{#if $authUser}
			<div class="flex items-center justify-end gap-2 text-[11px] text-muted-foreground">
				<span>{$_('landing.signedInAs', { values: { name: $authUser.name || $authUser.email } })}</span>
				<span>·</span>
				<button
					class="font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
					onclick={handleLogout}
					disabled={loggingOut}
				>
					{$_('profile.logout')}
				</button>
			</div>
		{/if}

		<section class="flex flex-col gap-5" aria-labelledby="hero-title">
			<h1 id="hero-title" class="spaia-display hero-question">{$_('landing.hero.headline')}</h1>
			<p class="text-[19px] leading-[1.5] font-medium">{$_('landing.patch.neighbours')}</p>
			<p class="text-[15px] leading-[1.55] text-muted-foreground">{$_('landing.patch.intro')}</p>
			<Button size="lg" class="h-auto min-h-12 w-full py-3 whitespace-normal" href="/habitat">
				{$_('landing.patch.cta')}
			</Button>
			<figure class="flex flex-col gap-3">
				<div class="relative overflow-hidden rounded-2xl bg-secondary">
					<img src="/habitat-patch.png" alt={$_('landing.patch.imageAlt')} width="1000" height="1000" class="h-auto w-full" />
					<span class="pointer-events-none absolute right-3 bottom-3 rounded bg-background/90 px-2 py-1 text-[11px] leading-none font-medium tracking-wide text-muted-foreground">AI</span>
				</div>
				<figcaption class="text-[13px] leading-[1.5] text-muted-foreground">{$_('landing.patch.caption')}</figcaption>
			</figure>
		</section>

		<section class="flex flex-col gap-5" aria-labelledby="how-title">
			<h2 id="how-title" class="text-[28px] leading-[1.2] font-bold">{$_('landing.patch.how')}</h2>
			<ol class="flex flex-col gap-5">
				{#each steps as step, i}
					<li class="flex gap-3">
						<span class="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground" aria-hidden="true">{i + 1}</span>
						<div class="flex flex-col gap-1">
							<h3 class="spaia-title text-[19px] leading-[1.25]">{$_(`landing.patch.steps.${step}.title`)}</h3>
							<p class="text-[15px] leading-[1.55] text-muted-foreground">{$_(`landing.patch.steps.${step}.body`)}</p>
						</div>
					</li>
				{/each}
			</ol>
			<p class="border-l-2 border-border pl-4 text-[13px] leading-[1.5] text-muted-foreground">{$_('landing.patch.estimate')}</p>
		</section>

		<section class="flex flex-col gap-4 rounded-2xl bg-secondary px-5 py-6" aria-labelledby="visitors-title">
			<div class="flex items-center gap-2" aria-hidden="true">
				<img src="/spaia-icons/bees.svg" alt="" class="size-10" width="40" height="40" />
				<img src="/spaia-icons/beetles.svg" alt="" class="size-10" width="40" height="40" />
				<img src="/spaia-icons/butterflies-moths.svg" alt="" class="size-10" width="40" height="40" />
			</div>
			<h2 id="visitors-title" class="text-[28px] leading-[1.2] font-bold">{$_('landing.patch.visitors.title')}</h2>
			<p class="text-[15px] leading-[1.55] text-muted-foreground">{$_('landing.patch.visitors.body')}</p>
			<Button variant="outline" size="lg" class="h-auto min-h-12 w-full py-3 whitespace-normal" href="/observe">{$_('landing.patch.visitors.cta')}</Button>
		</section>

		<div class="flex flex-wrap items-center justify-center gap-x-5 gap-y-3 text-[13px]">
			<a href="/explore" class="text-muted-foreground underline underline-offset-4 hover:text-foreground">{$_('landing.patch.explore')}</a>
			{#if !$authUser}
				<a href="/auth/login" class="text-muted-foreground underline underline-offset-4 hover:text-foreground">{$_('landing.hero.cta.login')}</a>
			{/if}
		</div>
	</div>

	<div class="px-5 pb-8">
		<LegalFooter />
	</div>
</div>

<style>
	.hero-question {
		font-size: 2.5rem;
		text-wrap: pretty;
	}
</style>
