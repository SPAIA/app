<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { sessionStore } from '$lib/stores/session';
	import { nowISO } from '$lib/time';
	import { persistLocal } from '$lib/session/sync';
	import MoodFaces from '$lib/components/MoodFaces.svelte';
	import { Button } from '$lib/components/ui/button';
	import { Textarea } from '$lib/components/ui/textarea';

	// The "before" mood check, between setup and the count. The "after" one
	// lives at the bottom of CardsStep, next to the save button and its consent.

	let mood: number | null = $sessionStore.moodBefore;
	let note = $sessionStore.moodBeforeNote;

	function proceed(save: boolean) {
		sessionStore.update((s) => ({
			...s,
			// The count (and its clock) starts when the observer leaves this screen.
			startedAt: nowISO(),
			step: 'observe',
			...(save ? { moodBefore: mood, moodBeforeNote: note } : {})
		}));
		persistLocal();
	}
</script>

<div class="flex flex-col items-center gap-6 px-5 py-12 text-center">
	<h1 class="text-xl font-medium text-foreground">{$_('mood.before.title')}</h1>

	<MoodFaces bind:value={mood} label={$_('mood.before.title')} />

	<div class="flex w-full flex-col gap-1.5 text-left">
		<label for="mood-note" class="text-sm text-muted-foreground">{$_('mood.before.note')}</label>
		<Textarea id="mood-note" bind:value={note} maxlength={2000} />
	</div>

	<div class="flex w-full flex-col gap-2">
		<Button variant="default" class="w-full" onclick={() => proceed(true)}>
			{$_('mood.before.continue')}
		</Button>
		<Button variant="ghost" size="sm" class="w-full text-muted-foreground" onclick={() => proceed(false)}>
			{$_('mood.skip')}
		</Button>
	</div>
</div>
