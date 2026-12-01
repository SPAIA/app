<script lang="ts">
	import type { PageData } from './$types';
	import * as Card from '$lib/components/ui/card';
	import * as Alert from '$lib/components/ui/alert';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
	import { conditionLabel, formatCapturedAt, mediaUrl, type Presence } from '$lib/habitatEval';
	import { pct, type DisagreementKind } from '$lib/habitatEvalScore';

	let { data }: { data: PageData } = $props();

	const featureById = $derived(new Map(data.features.map((f) => [f.id, f])));
	const t = $derived(data.totals);

	// Neutral on purpose: a disagreement says the two differ, not who is right.
	const KIND_LABEL: Record<DisagreementKind, string> = {
		missed: 'Only you saw it',
		extra: 'Only the model saw it',
		condition: 'Condition differs',
		undecided: 'One of you unsure'
	};
	const KIND_VARIANT = {
		missed: 'destructive',
		extra: 'default',
		condition: 'secondary',
		undecided: 'outline'
	} as const;

	function describe(featureId: string, presence: Presence, condition: string | null) {
		const f = featureById.get(featureId);
		const p = presence.replace('_', ' ');
		const c = condition && f ? conditionLabel(f, condition) : null;
		return c ? `${p} · ${c}` : p;
	}

	const metrics = $derived([
		{ label: 'Presence agreement', value: pct(t.agree, t.compared), detail: `${t.agree} of ${t.compared} labels` },
		{
			label: 'Your “present” it found',
			value: pct(t.bothPresent, t.bothPresent + t.missed),
			detail: `${t.bothPresent} of ${t.bothPresent + t.missed}`
		},
		{
			label: 'Its “present” you agree with',
			value: pct(t.bothPresent, t.bothPresent + t.extra),
			detail: `${t.bothPresent} of ${t.bothPresent + t.extra}`
		},
		{
			label: 'Condition agreement',
			value: pct(t.conditionAgree, t.conditionCompared),
			detail: `${t.conditionAgree} of ${t.conditionCompared} where both gave one`
		}
	]);
</script>

<svelte:head>
	<title>Model run · Habitat eval</title>
</svelte:head>

<div class="mx-auto flex max-w-5xl flex-col gap-6 p-6">
	<div class="flex flex-col gap-1">
		<a href="/admin/habitat-eval" class="text-sm text-muted-foreground">← Habitat eval</a>
		<h1 class="text-2xl font-semibold">Model run</h1>
		<p class="font-mono text-[13px] tabular text-muted-foreground">
			{data.run.provider}/{data.run.model} · {formatCapturedAt(data.run.created_at)} UTC · prompt {data.run.prompt_version}
			{#if data.run.settings.effort}· effort {data.run.settings.effort}{/if}
			· {data.predicted} photos
		</p>
		{#if data.run.notes}<p class="text-sm text-muted-foreground">{data.run.notes}</p>{/if}
	</div>

	<Card.Root>
		<Card.Header>
			<Card.Title>Against your labels</Card.Title>
			<Card.Description>
				{data.photosScored} photos you've labelled. Presence counts only labels where you both said present or
				absent; {t.undecided} with “unknown” or “not assessable” on either side are left out.
			</Card.Description>
		</Card.Header>
		<Card.Content class="flex flex-wrap gap-8">
			{#each metrics as m (m.label)}
				<div class="flex flex-col gap-1">
					<span class="spaia-inset-label text-muted-foreground">{m.label}</span>
					<span class="spaia-inset-value tabular">{m.value ?? '–'}{m.value === null ? '' : '%'}</span>
					<span class="text-xs tabular text-muted-foreground">{m.detail}</span>
				</div>
			{/each}
		</Card.Content>
	</Card.Root>

	{#if data.resaved}
		<Alert.Root>
			<Alert.Description>
				You've saved {data.resaved} of these photos again since this run. Their labels may now reflect its answers,
				which would flatter its score.
			</Alert.Description>
		</Alert.Root>
	{/if}
	{#if data.staleLabels || data.hiddenPredictions || data.errors.length}
		<ul class="flex flex-col gap-1 text-sm text-muted-foreground">
			{#if data.staleLabels}
				<li>{data.staleLabels} of your labels were made under an older feature definition, so they're left out.</li>
			{/if}
			{#if data.hiddenPredictions}
				<li>
					The model also labelled {data.hiddenPredictions} photos you haven't. Those answers stay hidden so your
					labelling stays blind.
				</li>
			{/if}
			{#if data.errors.length}
				<li>
					{data.errors.length} photos got no usable answer:
					<span class="font-mono text-[11px]">{data.errors.map((e) => `${e.media_id.slice(0, 8)} (${e.error})`).join(', ')}</span>
				</li>
			{/if}
		</ul>
	{/if}

	<Card.Root>
		<Card.Header>
			<Card.Title>By feature</Card.Title>
		</Card.Header>
		<Card.Content class="overflow-x-auto">
			<table class="w-full text-sm">
				<thead>
					<tr class="border-b text-left">
						<th class="py-2 pr-4 font-medium">Feature</th>
						<th class="py-2 pr-4 text-right font-medium">Agree</th>
						<th class="py-2 pr-4 text-right font-medium">Only you</th>
						<th class="py-2 pr-4 text-right font-medium">Only model</th>
						<th class="py-2 pr-4 text-right font-medium">Unsure</th>
						<th class="py-2 text-right font-medium">Condition</th>
					</tr>
				</thead>
				<tbody>
					{#each data.featureScores as s (s.featureId)}
						<tr class="border-b last:border-0">
							<td class="py-2 pr-4">{featureById.get(s.featureId)?.label ?? s.featureId}</td>
							<td class="py-2 pr-4 text-right tabular">{s.agree} / {s.compared}</td>
							<td class="py-2 pr-4 text-right tabular">{s.missed || ''}</td>
							<td class="py-2 pr-4 text-right tabular">{s.extra || ''}</td>
							<td class="py-2 pr-4 text-right tabular text-muted-foreground">{s.undecided || ''}</td>
							<td class="py-2 text-right tabular">
								{s.conditionCompared ? `${s.conditionAgree} / ${s.conditionCompared}` : ''}
							</td>
						</tr>
					{/each}
				</tbody>
			</table>
		</Card.Content>
	</Card.Root>

	<div class="flex flex-col gap-1">
		<h2 class="text-xl font-semibold">Disagreements</h2>
		<p class="text-sm text-muted-foreground">
			Look at each one again. Where the model is right, fix your label in the labeller; where it isn't, leave
			yours. The model's note says what it saw and where.
		</p>
	</div>

	{#if !data.photos.length}
		<p class="text-sm text-muted-foreground">None on the photos you've labelled.</p>
	{/if}

	{#each data.photos as photo (photo.media_id)}
		<Card.Root>
			<Card.Content class="flex flex-col gap-4 sm:flex-row">
				<a href={`/admin/habitat-eval/photo/${photo.media_id}`} class="shrink-0 sm:w-64">
					<img src={mediaUrl(photo.media_id)} alt="" loading="lazy" class="w-full rounded-lg bg-muted object-cover" />
				</a>
				<div class="flex min-w-0 flex-1 flex-col gap-3">
					<div class="flex flex-wrap items-baseline justify-between gap-2">
						<span class="font-semibold">{photo.spot_name}</span>
						<span class="font-mono text-[11px] tabular text-muted-foreground">
							{formatCapturedAt(photo.captured_at)} · {photo.media_id.slice(0, 8)}
						</span>
					</div>
					{#if photo.scene}<p class="text-xs text-muted-foreground">Model: “{photo.scene}”</p>{/if}
					<ul class="flex flex-col">
						{#each photo.disagreements as d (d.featureId)}
							<li class="flex flex-col gap-1 border-t py-2">
								<div class="flex flex-wrap items-center gap-2">
									<span class="text-sm font-semibold">{featureById.get(d.featureId)?.label ?? d.featureId}</span>
									<Badge variant={KIND_VARIANT[d.kind]}>{KIND_LABEL[d.kind]}</Badge>
								</div>
								<div class="grid grid-cols-[auto_1fr] gap-x-3 text-sm">
									<span class="text-muted-foreground">You</span>
									<span>{describe(d.featureId, d.reviewer.presence, d.reviewer.condition)}</span>
									<span class="text-muted-foreground">Model</span>
									<span>{describe(d.featureId, d.model.presence, d.model.condition)}</span>
								</div>
								{#if d.model.evidence}<p class="text-xs text-muted-foreground">“{d.model.evidence}”</p>{/if}
							</li>
						{/each}
					</ul>
					<div>
						<Button href={`/admin/habitat-eval/photo/${photo.media_id}`} variant="outline" size="sm">Open in labeller</Button>
					</div>
				</div>
			</Card.Content>
		</Card.Root>
	{/each}
</div>
