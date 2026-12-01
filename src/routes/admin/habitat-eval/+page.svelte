<script lang="ts">
	import { enhance } from '$app/forms';
	import { invalidateAll } from '$app/navigation';
	import type { ActionData, PageData } from './$types';
	import * as Card from '$lib/components/ui/card';
	import * as Alert from '$lib/components/ui/alert';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import { Button } from '$lib/components/ui/button';
	import { Badge } from '$lib/components/ui/badge';
	import { cn } from '$lib/utils';
	import { RUBRIC_PDF_URL, SPLIT_VALUES, formatCapturedAt, mediaUrl, parseQualityFlags } from '$lib/habitatEval';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const itemsBySpot = $derived(Map.groupBy(data.items, (i) => i.spot_id));
	const pairsBySpot = $derived(Map.groupBy(data.pairs, (p) => p.spot_id));
	const capturedAt = $derived(new Map(data.items.map((i) => [i.media_id, i.captured_at])));

	const included = $derived(data.items.filter((i) => i.included));
	const photosDone = $derived(included.filter((i) => i.labelled).length);
	const pairsDone = $derived(data.pairs.filter((p) => p.labelled).length);

	async function setSplit(spotId: number, split: string) {
		const body = new FormData();
		body.set('spot_id', String(spotId));
		body.set('split', split);
		await fetch('?/split', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
		await invalidateAll();
	}

	const PAIR_KIND_LABEL = { consecutive: 'next', control_identical: 'A=A', manual: 'manual' } as const;
</script>

<svelte:head>
	<title>Habitat eval · Admin</title>
</svelte:head>

<div class="mx-auto flex max-w-5xl flex-col gap-6 p-6">
	<div class="flex flex-col gap-1">
		<a href="/admin" class="text-sm text-muted-foreground">← Admin</a>
		<h1 class="text-2xl font-semibold">Habitat feature eval set</h1>
		<p class="text-sm text-muted-foreground">
			Reference labels for scoring habitat-feature models. Labels are per reviewer and you only ever see your own.
		</p>
	</div>

	{#if form?.message}
		<Alert.Root>
			<Alert.Description>{form.message}</Alert.Description>
		</Alert.Root>
	{/if}

	<Card.Root>
		<Card.Header>
			<Card.Title>Your progress</Card.Title>
			<Card.Description>
				{data.featureCount} active features ·
				<a href="/admin/habitat-eval/features" class="underline underline-offset-4">edit feature list</a> ·
				<a href={RUBRIC_PDF_URL} target="_blank" rel="noreferrer" class="underline underline-offset-4">labelling rubric (PDF)</a>
			</Card.Description>
		</Card.Header>
		<Card.Content class="flex flex-wrap gap-8">
			<div class="flex flex-col gap-1">
				<span class="spaia-inset-label text-muted-foreground">Photos</span>
				<span class="spaia-inset-value tabular">{photosDone} / {included.length}</span>
			</div>
			<div class="flex flex-col gap-1">
				<span class="spaia-inset-label text-muted-foreground">Pairs</span>
				<span class="spaia-inset-value tabular">{pairsDone} / {data.pairs.length}</span>
			</div>
		</Card.Content>
		<Card.Footer class="flex flex-wrap gap-2">
			<form method="POST" action="?/nextPhoto" use:enhance>
				<Button type="submit" disabled={!included.length}>Label photos</Button>
			</form>
			<form method="POST" action="?/nextPair" use:enhance>
				<Button type="submit" variant="secondary" disabled={!data.pairs.length}>Label pairs</Button>
			</form>
			<form method="POST" action="?/import" use:enhance>
				<Button type="submit" variant="outline">Import session photos</Button>
			</form>
			<Button href="/admin/habitat-eval/upload" variant="outline">Upload photos</Button>
			<form method="POST" action="?/pairs" use:enhance>
				<Button type="submit" variant="outline" disabled={!included.length}>Generate consecutive pairs</Button>
			</form>
		</Card.Footer>
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<Card.Title>Model runs</Card.Title>
			<Card.Description>
				Models labelling the same photos, scored against your labels. Start one with
				<code class="font-mono text-[13px]">npm run eval:run -- --remote</code>.
			</Card.Description>
		</Card.Header>
		{#if data.runs.length}
			<Card.Content class="flex flex-col">
				{#each data.runs as run (run.id)}
					<a
						href={`/admin/habitat-eval/runs/${encodeURIComponent(run.id)}`}
						class="flex flex-wrap items-baseline justify-between gap-2 border-t py-2 first:border-0 hover:bg-muted/50"
					>
						<span class="flex flex-wrap items-baseline gap-2">
							<span class="font-mono text-[13px]">{run.provider}/{run.model}</span>
							{#if run.note}<Badge variant={run.note.startsWith('majority') ? 'default' : 'outline'}>{run.note}</Badge>{/if}
						</span>
						<span class="font-mono text-[11px] tabular text-muted-foreground">
							{formatCapturedAt(run.created_at)} · {run.prompt_version} · {run.predictions} photos{run.errors
								? ` · ${run.errors} errors`
								: ''}
						</span>
					</a>
				{/each}
			</Card.Content>
		{/if}
	</Card.Root>

	{#if !data.spots.length}
		<p class="text-sm text-muted-foreground">
			Nothing enrolled yet. “Import session photos” adds every session photo at spots with more than one; “Upload
			photos” adds photos from your computer.
		</p>
	{/if}

	{#each data.spots as spot (spot.spot_id)}
		{@const items = itemsBySpot.get(spot.spot_id) ?? []}
		{@const pairs = pairsBySpot.get(spot.spot_id) ?? []}
		<Card.Root>
			<Card.Header class="flex flex-wrap items-start justify-between gap-3">
				<div class="flex flex-col gap-1">
					<Card.Title>{spot.name}</Card.Title>
					<Card.Description>
						{items.filter((i) => i.included).length} of {items.length} photos included · {pairs.length} pairs
					</Card.Description>
				</div>
				<ToggleGroup.Root
					type="single"
					variant="outline"
					size="sm"
					value={spot.split}
					onValueChange={(v) => v && setSplit(spot.spot_id, v)}
					aria-label="Train/test split for this spot"
				>
					{#each SPLIT_VALUES as s (s)}
						<ToggleGroup.Item value={s}>{s}</ToggleGroup.Item>
					{/each}
				</ToggleGroup.Root>
			</Card.Header>
			<Card.Content class="flex flex-col gap-4">
				<div class="flex gap-3 overflow-x-auto pb-2">
					{#each items as item (item.media_id)}
						{@const flags = parseQualityFlags(item.quality_flags)}
						<a
							href={`/admin/habitat-eval/photo/${item.media_id}`}
							class={cn('flex w-32 shrink-0 flex-col gap-1', !item.included && 'opacity-40')}
						>
							<img
								src={mediaUrl(item.media_id)}
								alt=""
								loading="lazy"
								class={cn(
									'aspect-[4/3] w-full rounded-lg bg-muted object-cover',
									item.labelled && item.included && 'ring-2 ring-accent'
								)}
							/>
							<span class="font-mono text-[11px] tabular text-muted-foreground">{formatCapturedAt(item.captured_at)}</span>
							<span class="flex flex-wrap gap-1">
								{#if !item.included}<Badge variant="outline">excluded</Badge>{/if}
								{#if item.labelled}<Badge variant="secondary">labelled</Badge>{/if}
								{#if flags.length}<Badge variant="destructive">{flags.length} flag{flags.length > 1 ? 's' : ''}</Badge>{/if}
							</span>
						</a>
					{/each}
				</div>
				{#if pairs.length}
					<div class="flex flex-wrap gap-2">
						{#each pairs as pair (pair.id)}
							<a href={`/admin/habitat-eval/pair/${pair.id}`}>
								<Badge variant={pair.labelled ? 'secondary' : 'outline'} class="font-mono tabular">
									{PAIR_KIND_LABEL[pair.kind]}
									{formatCapturedAt(capturedAt.get(pair.from_media_id) ?? '').slice(5, 10)}→{formatCapturedAt(
										capturedAt.get(pair.to_media_id) ?? ''
									).slice(5, 10)}
									{#if pair.alignment === 'not_comparable'}✕{/if}
									{#if pair.labelled}✓{/if}
								</Badge>
							</a>
						{/each}
					</div>
				{/if}
			</Card.Content>
		</Card.Root>
	{/each}
</div>
