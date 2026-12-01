<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import * as Card from '$lib/components/ui/card';
	import WarningCircleIcon from 'phosphor-svelte/lib/WarningCircle';
	import { cn } from '$lib/utils';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import { Button } from '$lib/components/ui/button';
	import { Badge } from '$lib/components/ui/badge';
	import LabelGrid from '$lib/components/habitatEval/LabelGrid.svelte';
	import { TOGGLE_ON } from '$lib/components/habitatEval/styles';
	import {
		ALIGNMENT_VALUES,
		conditionLabel,
		formatCapturedAt,
		mediaUrl,
		suggestChange,
		type Alignment,
		type ChangeType,
		type EvalFeature,
		type Presence
	} from '$lib/habitatEval';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const CHANGE_OPTIONS = [
		{ value: 'appeared', label: 'Appeared' },
		{ value: 'disappeared', label: 'Disappeared' },
		{ value: 'increased', label: 'Increased' },
		{ value: 'decreased', label: 'Decreased' },
		{ value: 'unchanged', label: 'Unchanged' },
		{ value: 'uncertain', label: 'Uncertain' }
	] as const satisfies readonly { value: ChangeType; label: string }[];

	/** This reviewer's current-revision label for a feature in one of the two photos. */
	function photoLabel(mediaId: string, f: EvalFeature) {
		const l = data.photoLabels.find((x) => x.media_id === mediaId && x.feature_id === f.id);
		return l && l.feature_revision === f.revision ? l : undefined;
	}

	const photoPresence = (mediaId: string, f: EvalFeature): Presence | undefined => photoLabel(mediaId, f)?.presence;

	/** "present (mostly brown)" — the condition is what a pair most often changes in without anything appearing. */
	function describe(mediaId: string, f: EvalFeature): string | undefined {
		const l = photoLabel(mediaId, f);
		if (!l) return undefined;
		const c = l.presence === 'present' ? conditionLabel(f, l.condition) : undefined;
		return c ? `${l.presence} (${c.toLowerCase()})` : l.presence;
	}

	function initial() {
		const values: Record<string, ChangeType | undefined> = {};
		const hints: Record<string, string | undefined> = {};
		for (const f of data.features) {
			const l = data.labels.find((x) => x.feature_id === f.id);
			if (l && l.feature_revision === f.revision) {
				values[f.id] = l.change;
				continue;
			}
			if (l) hints[f.id] = `Definition changed since you labelled this (was: ${l.change}).`;
			const s = suggestChange(
				photoPresence(data.pair.from_media_id, f),
				photoPresence(data.pair.to_media_id, f),
				data.pair.kind
			);
			if (s) {
				values[f.id] = s;
				hints[f.id] = [hints[f.id], 'Pre-filled from your photo labels — check it.'].filter(Boolean).join(' ');
			}
		}
		return { values, hints };
	}

	// Seeded by the effect below, which also re-seeds when navigating to the next pair.
	let values = $state<Record<string, ChangeType | undefined>>({});
	let hints = $state<Record<string, string | undefined>>({});
	let alignment = $state<Alignment | null>(null);
	let saving = $state(false);
	let formEl: HTMLFormElement;
	let nextBtn: HTMLButtonElement | null = $state(null);
	let grid: { focusFirstOpen(): boolean; openCount(): number } | undefined = $state();
	let alignmentCard: HTMLElement | null = $state(null);
	// Set when a save is refused; the grid then marks open features red.
	let showMissing = $state(false);

	$effect.pre(() => {
		void data.pair.id;
		const init = initial();
		values = init.values;
		hints = init.hints;
		alignment = data.pair.alignment;
		showMissing = false;
	});

	const done = $derived(data.features.filter((f) => values[f.id]).length);
	const open = $derived(data.features.length - done);
	const alignmentMissing = $derived(showMissing && !alignment);
	// Updates live as the reviewer fills things in, and goes once nothing is left.
	const openMessage = $derived(
		!showMissing
			? null
			: !alignment
				? 'Set the alignment first.'
				: alignment !== 'not_comparable' && open > 0
					? `${open} feature${open === 1 ? '' : 's'} still open, marked in red above.`
					: null
	);

	function onKeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter' || (e.target as HTMLElement | null)?.closest('textarea, button') || !nextBtn) return;
		e.preventDefault();
		formEl.requestSubmit(nextBtn);
	}

	const KIND_LABEL = { consecutive: 'Consecutive', control_identical: 'A=A control', manual: 'Manual' } as const;
</script>

<svelte:head>
	<title>Label pair · Habitat eval</title>
</svelte:head>

<svelte:window onkeydown={onKeydown} />

<div class="mx-auto flex max-w-7xl flex-col gap-6 p-6">
	<div class="flex flex-wrap items-center gap-3">
		<a href="/admin/habitat-eval" class="text-sm text-muted-foreground">← Habitat eval</a>
		<span class="text-sm font-semibold">{data.pair.spot_name}</span>
		<Badge variant="outline">{KIND_LABEL[data.pair.kind]}</Badge>
	</div>

	<div class="grid gap-4 md:grid-cols-2">
		{#each [{ id: data.pair.from_media_id, at: data.pair.from_captured_at, tag: 'A' }, { id: data.pair.to_media_id, at: data.pair.to_captured_at, tag: 'B' }] as side (side.tag)}
			<div class="flex flex-col gap-2">
				<a href={mediaUrl(side.id)} target="_blank" rel="noreferrer">
					<img src={mediaUrl(side.id)} alt={`Photo ${side.tag}`} class="max-h-[60vh] w-full rounded-xl bg-muted object-contain" />
				</a>
				<span class="font-mono text-[13px] tabular text-muted-foreground">
					{side.tag} · {formatCapturedAt(side.at)} UTC
				</span>
			</div>
		{/each}
	</div>

	<form
		method="POST"
		action="?/save"
		bind:this={formEl}
		use:enhance={({ cancel }) => {
			// Catch what's missing before the round trip and take the reviewer to it.
			if (!alignment) {
				cancel();
				showMissing = true;
				alignmentCard?.scrollIntoView({ block: 'center', behavior: 'smooth' });
				return;
			}
			if (alignment !== 'not_comparable' && grid && grid.openCount() > 0) {
				cancel();
				showMissing = true;
				grid.focusFirstOpen();
				return;
			}
			saving = true;
			return async ({ result, update }) => {
				await update({ reset: false });
				saving = false;
				if (result.type === 'failure') {
					showMissing = true;
					grid?.focusFirstOpen();
				}
			};
		}}
		class="mx-auto flex w-full max-w-3xl flex-col gap-4"
	>
		<Card.Root bind:ref={alignmentCard} class={cn(alignmentMissing && 'border-destructive ring-1 ring-destructive')}>
			<Card.Header>
				<Card.Title>Alignment</Card.Title>
				<Card.Description>How far the viewpoint moved between A and B. “Not comparable” skips the features.</Card.Description>
			</Card.Header>
			<Card.Content>
				<ToggleGroup.Root
					type="single"
					variant="outline"
					size="sm"
					value={alignment ?? ''}
					onValueChange={(v) => (alignment = (v || null) as Alignment | null)}
					aria-label="Alignment"
				>
					{#each ALIGNMENT_VALUES as a (a)}
						<ToggleGroup.Item value={a} class={TOGGLE_ON}>{a.replace('_', ' ')}</ToggleGroup.Item>
					{/each}
				</ToggleGroup.Root>
				{#if alignment}<input type="hidden" name="alignment" value={alignment} />{/if}
			</Card.Content>
		</Card.Root>

		{#if alignment !== 'not_comparable'}
			<Card.Root>
				<Card.Header class="flex flex-row items-center justify-between">
					<Card.Title>Change A → B</Card.Title>
					<span class="font-mono text-[11px] tabular text-muted-foreground">{done}/{data.features.length}</span>
				</Card.Header>
				<Card.Content class="flex flex-col gap-2">
					<p class="text-xs text-muted-foreground">
						Visible change only — not why it changed. Keys: <span class="font-mono">1–6</span> set ·
						<span class="font-mono">↑ ↓</span> move · <span class="font-mono">Enter</span> save and next
					</p>
					<LabelGrid
						bind:this={grid}
						features={data.features}
						options={CHANGE_OPTIONS}
						name="change"
						bind:values
						{hints}
						{showMissing}
					>
						{#snippet rowExtra(f)}
							{@const a = describe(data.pair.from_media_id, f)}
							{@const b = describe(data.pair.to_media_id, f)}
							{#if a || b}
								<span class="font-mono text-[10px] font-medium tracking-[0.04em] text-muted-foreground">
									your photo labels: {a ?? '—'} → {b ?? '—'}
								</span>
							{/if}
						{/snippet}
					</LabelGrid>
				</Card.Content>
			</Card.Root>
		{/if}

		<div class="flex flex-col gap-2">
			<div class="flex flex-wrap gap-2">
				<Button type="submit" name="then" value="next" bind:ref={nextBtn} disabled={saving}>Save and next</Button>
				<Button type="submit" variant="outline" disabled={saving}>Save</Button>
			</div>
			{#if openMessage || form?.error}
				<p role="alert" class="flex items-center gap-1.5 text-sm font-medium text-destructive">
					<WarningCircleIcon weight="fill" class="size-4 shrink-0" />
					{openMessage ?? form?.error}
				</p>
			{:else if form?.saved}
				<p class="text-sm text-muted-foreground">Saved.</p>
			{/if}
		</div>
	</form>
</div>
