<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { sessionStore } from '$lib/stores/session';
	import { persistLocal } from '$lib/session/sync';
	import { insectImage } from '$lib/insectImage';
	import type { InsectType } from '$lib/types';
	import { Button } from '$lib/components/ui/button';
	import * as Drawer from '$lib/components/ui/drawer';
	import {
		editVoiceSighting,
		isItalicRank,
		narrowerTaxon,
		removeVoiceSighting,
		suggestionsFor
	} from '$lib/voice/count';

	/**
	 * Corrects one sighting named from a voice recording: its group, how many,
	 * or takes it out of the count. Each change applies at once and is saved
	 * like a button tap.
	 */
	let {
		open = $bindable(false),
		target,
		said,
		insectTypes
	}: {
		open?: boolean;
		target: { utteranceId: string; sighting: number } | null;
		/** The words it was named from. */
		said: string | null;
		insectTypes: InsectType[];
	} = $props();

	const current = $derived(
		target ? suggestionsFor($sessionStore.taps, target.utteranceId).find((s) => s.sighting === target.sighting) : undefined
	);
	const narrower = $derived(current ? narrowerTaxon(current, insectTypes) : null);

	function change(edit: Parameters<typeof editVoiceSighting>[2]) {
		if (!target) return;
		sessionStore.update((s) => editVoiceSighting(s, target, edit));
		persistLocal();
	}

	function remove() {
		if (!target) return;
		open = false;
		sessionStore.update((s) => removeVoiceSighting(s, target));
		persistLocal();
	}

	function done() {
		change({});
		open = false;
	}
</script>

<Drawer.Root bind:open>
	<Drawer.Content>
		{#if current}
			<Drawer.Header>
				<Drawer.Title class="text-lg font-medium">
					{#if narrower}
						<span class:italic={isItalicRank(narrower.rank)}>{narrower.name}</span>
					{:else}
						{$_(`insect.${current.group}`)}
					{/if}
				</Drawer.Title>
				{#if said}
					<Drawer.Description>{$_('observe.voice.edit.said', { values: { said } })}</Drawer.Description>
				{/if}
			</Drawer.Header>

			<div class="flex flex-col gap-5 overflow-y-auto px-4 pb-2">
				<section>
					<p class="mb-2 text-sm font-medium">{$_('observe.voice.edit.group')}</p>
					<div class="grid grid-cols-4 gap-1.5">
						{#each insectTypes as type (type.name)}
							{@const selected = type.name === current.group}
							<button
								type="button"
								aria-pressed={selected}
								class="flex flex-col items-center gap-0.5 rounded-lg border p-1.5 transition-colors {selected
									? 'border-primary bg-primary/10'
									: 'border-border bg-muted'}"
								onclick={() => change({ group: type })}
							>
								<img src={insectImage(type.name)} alt="" class="size-10" />
								<span class="text-center text-[11px] leading-tight text-muted-foreground">{$_(`insect.${type.name}`)}</span>
							</button>
						{/each}
					</div>
				</section>

				<section class="flex items-center justify-between gap-3">
					<div>
						<p class="text-sm font-medium">{$_('observe.voice.edit.howMany')}</p>
						{#if current.vague}
							<p class="text-xs text-muted-foreground">{$_('observe.voice.edit.vague')}</p>
						{/if}
					</div>
					<div class="flex items-center gap-3">
						<Button
							variant="outline"
							size="icon"
							aria-label={$_('observe.voice.edit.fewer')}
							disabled={current.count <= 1}
							onclick={() => change({ count: current.count - 1 })}
						>
							−
						</Button>
						<span class="min-w-8 text-center font-display text-2xl font-extrabold tabular-nums">{current.count}</span>
						<Button
							variant="outline"
							size="icon"
							aria-label={$_('observe.voice.edit.more')}
							onclick={() => change({ count: current.count + 1 })}
						>
							+
						</Button>
					</div>
				</section>
			</div>

			<Drawer.Footer>
				<Button class="w-full" onclick={done}>{$_('observe.voice.edit.done')}</Button>
				<Button variant="ghost" class="w-full text-destructive" onclick={remove}>{$_('observe.voice.edit.remove')}</Button>
			</Drawer.Footer>
		{/if}
	</Drawer.Content>
</Drawer.Root>
