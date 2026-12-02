<script lang="ts">
	// What vision models wrote about a photo without the rubric
	// ($lib/habitatEvalDescribe): the app's own description from upload and any
	// from eval describe runs. The page only passes descriptions once the
	// reviewer has labelled the photo, so they can't steer the labels.
	import * as Card from '$lib/components/ui/card';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import { Badge } from '$lib/components/ui/badge';
	import { formatCapturedAt } from '$lib/habitatEval';
	import { DESCRIPTION_LISTS, type Description, type DescriptionList } from '$lib/habitatEvalDescribe';
	import { TOGGLE_ON } from './styles';

	interface StoredDescription {
		id: number;
		prompt_version: string;
		provider: string;
		model: string;
		run_id: string | null;
		created_at: string;
		description: Description;
	}

	let {
		descriptions,
		hidden,
		count
	}: {
		descriptions: StoredDescription[];
		/** True while the photo still needs labelling. */
		hidden: boolean;
		/** How many descriptions exist; null when the table doesn't exist yet. */
		count: number | null;
	} = $props();

	let selectedId = $state('');
	// Re-seeded when the page moves on to another photo.
	$effect.pre(() => {
		selectedId = String(descriptions[0]?.id ?? '');
	});
	const selected = $derived(descriptions.find((d) => String(d.id) === selectedId) ?? descriptions[0]);

	const SECTION_LABEL: Record<DescriptionList, string> = {
		ground_cover: 'Ground cover',
		plants: 'Plants',
		dead_material: 'Dead material',
		stones: 'Stones',
		water: 'Water',
		built: 'Built',
		animals: 'Animals',
		management: 'Management'
	};

	const source = (d: StoredDescription) => (d.run_id ? 'eval run' : 'app, on upload');
	// SQLite's datetime('now') is UTC without a zone marker.
	const created = (d: StoredDescription) => formatCapturedAt(`${d.created_at.replace(' ', 'T')}Z`);

	type Item = Record<string, unknown>;
	const text = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));

	// The details shown for an item, in this order, each with its unit. v1 and
	// v2 descriptions differ a little; fields an item lacks are skipped, and
	// anything not listed here is still in the JSON view below.
	const FIELDS: [string, (v: unknown) => string | null][] = [
		['where', text],
		['share_percent', (v) => `${v}%`],
		['patches', (v) => (v ? `${v} patches` : null)],
		['patch_size_cm', (v) => (v ? `about ${v} cm each` : null)],
		['count', (v) => `×${v}`],
		['size_cm', (v) => `${v} cm`],
		['height_cm', (v) => `${v} cm tall`],
		['extent', text],
		['amount', text],
		['size', text],
		['colour', text],
		['condition', text],
		['flowering', (v) => (v === 'none' ? null : text(v))],
		['open_flower_count', (v) => (Number(v) > 0 ? `${v} open flowers` : null)],
		['flower_colours', (v) => (Array.isArray(v) && v.length ? v.join(', ') : null)],
		['cut', (v) => (v === 'yes' ? 'cut' : v === 'unsure' ? 'maybe cut' : null)],
		['sward', (v) => (v ? `${v} sward` : null)],
		['notes', text]
	];

	function title(item: Item) {
		const main = text(item.kind) ?? text(item.surface) ?? text(item.sign) ?? 'item';
		const name = text(item.name);
		return name && name.toLowerCase() !== main.toLowerCase() ? `${main} (${name})` : main;
	}

	const details = (item: Item) =>
		FIELDS.flatMap(([key, format]) => (item[key] === null || item[key] === undefined || item[key] === '' ? [] : [format(item[key])])).filter(
			(d): d is string => !!d
		);
</script>

<!-- Sits in the labelling column, beside the pinned photo, so the two can be compared. -->
<Card.Root class="lg:col-start-2">
	<Card.Header>
		<Card.Title>What the model saw</Card.Title>
		<Card.Description>
			Descriptions written by a vision model without the rubric. Rubric runs scored from them never see the photo.
		</Card.Description>
	</Card.Header>
	<Card.Content class="flex flex-col gap-5">
		{#if count === null}
			<p class="text-sm text-muted-foreground">No descriptions table on this database yet (migration 0045).</p>
		{:else if hidden}
			<p class="text-sm text-muted-foreground">
				{count
					? `${count} description${count === 1 ? '' : 's'} of this photo will appear here once you've labelled it, so they can't steer your labels.`
					: 'Descriptions appear here once you have labelled the photo. None exist for it yet.'}
			</p>
		{:else if !selected}
			<p class="text-sm text-muted-foreground">No descriptions of this photo yet.</p>
		{:else}
			{#if descriptions.length > 1}
				<ToggleGroup.Root
					type="single"
					variant="outline"
					size="sm"
					class="flex-wrap justify-start"
					value={selectedId}
					onValueChange={(v) => v && (selectedId = v)}
					aria-label="Which description"
				>
					{#each descriptions as d (d.id)}
						<ToggleGroup.Item value={String(d.id)} class={TOGGLE_ON}>{d.prompt_version} · {source(d)}</ToggleGroup.Item>
					{/each}
				</ToggleGroup.Root>
			{/if}

			<div class="flex flex-col gap-2">
				<p class="font-mono text-[11px] tabular text-muted-foreground">
					{selected.prompt_version} · {selected.provider}/{selected.model} · {created(selected)} UTC{selected.run_id
						? ` · ${selected.run_id}`
						: ''}
				</p>
				<p class="text-[15px]">{selected.description.scene}</p>
				<p class="text-xs text-muted-foreground">
					{[
						text(selected.description.view.kind),
						selected.description.view.frame_width_m ? `about ${selected.description.view.frame_width_m} m across` : null,
						text(selected.description.view.scale_reference) ? `scale from ${selected.description.view.scale_reference}` : null,
						text(selected.description.view.quality)
					]
						.filter(Boolean)
						.join(' · ')}
				</p>
			</div>

			<div class="flex flex-col gap-5">
				{#each DESCRIPTION_LISTS as section (section)}
					{@const items = selected.description[section]}
					<section class="flex flex-col gap-1.5">
						<h3 class="text-sm font-semibold">
							{SECTION_LABEL[section]}
							<span class="font-normal text-muted-foreground tabular">{items.length || ''}</span>
						</h3>
						{#if !items.length}
							<p class="text-sm text-muted-foreground">None seen</p>
						{:else}
							<ul class="flex flex-col gap-1.5">
								{#each items as item, i (i)}
									<li class="text-sm">
										<span class="font-medium">{title(item)}</span>
										{#if item.confidence && item.confidence !== 'high'}<Badge variant="outline" class="ml-1">{item.confidence}</Badge>{/if}
										{#if details(item).length}<span class="text-muted-foreground"> · {details(item).join(' · ')}</span>{/if}
										{#if text(item.why)}<span class="block text-xs text-muted-foreground">Why: {item.why}</span>{/if}
									</li>
								{/each}
							</ul>
						{/if}
					</section>
				{/each}
			</div>

			<div class="flex flex-col gap-1.5">
				<h3 class="text-sm font-semibold">Background</h3>
				<p class="text-sm">{selected.description.background || '—'}</p>
			</div>
			{#if selected.description.unclear.length}
				<div class="flex flex-col gap-1.5">
					<h3 class="text-sm font-semibold">Couldn't identify</h3>
					<ul class="list-disc pl-5 text-sm">
						{#each selected.description.unclear as u, i (i)}<li>{u}</li>{/each}
					</ul>
				</div>
			{/if}

			<details>
				<summary class="cursor-pointer text-xs text-muted-foreground">JSON</summary>
				<pre class="mt-2 max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-[11px]">{JSON.stringify(
						selected.description,
						null,
						2
					)}</pre>
			</details>
		{/if}
	</Card.Content>
</Card.Root>
