<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { goto } from '$app/navigation';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { discardSession } from '$lib/session/sync';

	/** Deletes the observation in progress, recordings and all, after a confirm. Handy while people test the app. */

	let open = $state(false);
	let busy = $state(false);
	let failed = $state(false);

	async function discard() {
		busy = true;
		failed = false;
		const ok = await discardSession();
		busy = false;
		if (!ok) {
			failed = true;
			return;
		}
		open = false;
		await goto('/');
	}
</script>

<Button
	variant="ghost"
	size="sm"
	class="text-destructive"
	onclick={() => {
		failed = false;
		open = true;
	}}
>
	{$_('observe.discard.label')}
</Button>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>{$_('observe.discard.title')}</Dialog.Title>
			<Dialog.Description>{$_('observe.discard.body')}</Dialog.Description>
		</Dialog.Header>
		{#if failed}
			<p class="text-sm text-destructive">{$_('observe.discard.error')}</p>
		{/if}
		<Dialog.Footer>
			<Button variant="secondary" size="sm" disabled={busy} onclick={() => (open = false)}>
				{$_('observe.discard.cancel')}
			</Button>
			<Button variant="destructive" size="sm" disabled={busy} onclick={discard}>
				{$_('observe.discard.confirm')}
			</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
