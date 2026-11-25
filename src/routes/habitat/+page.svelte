<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { _, locale } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import HabitatResult from '$lib/components/HabitatResult.svelte';
	import { Spinner } from '$lib/components/ui/spinner';
	import { resizeImageFile } from '$lib/media/resizeImage';
	import type { HabitatRead } from '$lib/habitat';

	let { data } = $props();

	// Anything bigger is almost certainly not a normal phone photo; we resize
	// before upload anyway, but decoding a huge file can stall a phone.
	const MAX_INPUT_BYTES = 30 * 1024 * 1024;

	type Phase = 'idle' | 'analysing' | 'result' | 'error';

	let phase = $state<Phase>('idle');
	let previewUrl = $state<string | null>(null);
	let result = $state<HabitatRead | null>(null);
	let errorMessage = $state('habitat.error.generic');
	/** null = signed in, no limit. Seeded from the server, then kept in sync by each scan's response. */
	let scansLeft = $state<number | null>(untrack(() => data.scansLeft));
	let signupOpen = $state(false);

	const loginHref = '/auth/login?next=/habitat';

	let cameraInput: HTMLInputElement;
	let galleryInput: HTMLInputElement;

	function setPreview(file: File | null) {
		if (previewUrl) URL.revokeObjectURL(previewUrl);
		previewUrl = file ? URL.createObjectURL(file) : null;
	}

	function startScan(input: HTMLInputElement) {
		if (scansLeft === 0) {
			signupOpen = true;
			return;
		}
		input.click();
	}

	/** `message` is an i18n key. */
	function fail(message = 'habitat.error.generic') {
		errorMessage = message;
		phase = 'error';
	}

	async function onFileSelected(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const original = input.files?.[0];
		input.value = ''; // so picking the same photo again still fires change
		if (!original) return;

		if (!original.type.startsWith('image/')) {
			setPreview(null);
			return fail('habitat.error.notImage');
		}
		if (original.size > MAX_INPUT_BYTES) {
			setPreview(null);
			return fail('habitat.error.tooLarge');
		}

		result = null;
		phase = 'analysing';

		// 1600px keeps flowers, soil and paving distinguishable while staying a quick upload.
		const file = await resizeImageFile(original, 1600, 0.85);
		setPreview(file);

		const body = new FormData();
		body.append('file', file);
		body.append('lang', $locale?.split('-')[0] ?? 'en');

		try {
			const res = await fetch('/api/habitat', { method: 'POST', body });
			if (res.status === 429) {
				// Out of free scans (e.g. another tab used the last one) — not an error, a nudge.
				scansLeft = 0;
				setPreview(null);
				phase = 'idle';
				signupOpen = true;
				return;
			}
			if (res.status === 415) return fail('habitat.error.unsupported');
			if (res.status === 413) return fail('habitat.error.tooLarge');
			if (!res.ok) return fail();
			const payload = (await res.json()) as { result: HabitatRead; scansLeft: number | null };
			result = payload.result;
			scansLeft = payload.scansLeft;
			phase = 'result';
		} catch {
			fail();
		}
	}

	function reset() {
		setPreview(null);
		result = null;
		phase = 'idle';
		window.scrollTo({ top: 0 });
		if (scansLeft === 0) signupOpen = true;
	}

	onDestroy(() => setPreview(null));
</script>

<svelte:head>
	<title>{$_('habitat.title')}</title>
</svelte:head>

<input bind:this={cameraInput} type="file" accept="image/*" capture="environment" class="sr-only" onchange={onFileSelected} />
<input bind:this={galleryInput} type="file" accept="image/*" class="sr-only" onchange={onFileSelected} />

<div class="flex flex-col gap-8 px-5 pt-10 pb-8">
	{#if phase === 'idle'}
		<header class="flex flex-col gap-4">
			<h1 class="spaia-display">{$_('habitat.headline')}</h1>
			<p class="text-[15px] leading-[1.55] text-muted-foreground">
				{$_('habitat.intro')}
			</p>
		</header>

		<div class="flex flex-col gap-3">
			<Button size="lg" class="h-14 w-full text-[14.5px] font-semibold" onclick={() => startScan(cameraInput)}>
				{$_('habitat.camera')}
			</Button>
			<Button variant="ghost" size="lg" class="h-12 w-full" onclick={() => startScan(galleryInput)}>
				{$_('habitat.gallery')}
			</Button>
			{#if scansLeft !== null}
				<p class="text-center text-[13px] text-muted-foreground">
					{#if scansLeft === 0}
						{$_('habitat.scansUsed')}
					{:else}
						{$_('habitat.scansLeft', { values: { count: scansLeft } })}
					{/if}
				</p>
			{/if}
		</div>
	{:else}
		{#if previewUrl}
			<div class="relative overflow-hidden rounded-xl bg-muted">
				<img
					src={previewUrl}
					alt={$_('habitat.photoAlt')}
					class="aspect-[4/3] w-full object-cover transition-opacity {phase === 'analysing' ? 'opacity-60' : ''}"
				/>
				{#if phase === 'analysing'}
					<div class="absolute inset-0 animate-pulse bg-accent/20"></div>
				{/if}
			</div>
		{/if}

		{#if phase === 'analysing'}
			<div class="flex flex-col items-center gap-3 py-6 text-center" aria-live="polite">
				<Spinner size="lg" />
				<p class="text-[15px] text-foreground">{$_('habitat.analysing')}</p>
			</div>
		{:else if phase === 'result' && result}
			<HabitatResult {result} />

			<div class="flex flex-col gap-3">
				<Button size="lg" class="h-auto min-h-14 w-full py-3 text-[14.5px] font-semibold whitespace-normal" href="/ort">
					{$_('habitat.addPlace')}
				</Button>
				<Button variant="outline" size="lg" class="h-12 w-full" onclick={reset}>{$_('habitat.testAnother')}</Button>
			</div>

			<a href="/observe" class="text-center text-[15px] leading-[1.55] text-muted-foreground">
				{$_('habitat.insectsMatch')} <span class="font-semibold text-foreground underline">{$_('habitat.countInsects')}</span>
			</a>
		{:else if phase === 'error'}
			<div class="flex flex-col gap-6 text-center" role="alert">
				<p class="text-[15px] leading-[1.55] text-foreground">{$_(errorMessage)}</p>
				<Button size="lg" class="h-14 w-full text-[14.5px] font-semibold" onclick={reset}>{$_('habitat.newPhoto')}</Button>
			</div>
		{/if}
	{/if}
</div>

<Dialog.Root bind:open={signupOpen}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title class="spaia-title text-xl">{$_('habitat.signup.title', { values: { count: data.freeScans } })}</Dialog.Title>
			<Dialog.Description class="text-[15px] leading-[1.55]">
				{$_('habitat.signup.body')}
			</Dialog.Description>
		</Dialog.Header>
		<div class="flex flex-col gap-2 pt-2">
			<Button size="lg" class="h-auto min-h-12 w-full py-3 text-[14.5px] font-semibold whitespace-normal" href="/ort">
				{$_('habitat.signup.add')}
			</Button>
			<Button variant="ghost" size="lg" class="h-12 w-full" href={loginHref}>{$_('habitat.signup.login')}</Button>
		</div>
	</Dialog.Content>
</Dialog.Root>
