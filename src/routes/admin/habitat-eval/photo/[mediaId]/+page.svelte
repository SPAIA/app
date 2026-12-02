<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import * as Card from '$lib/components/ui/card';
	import WarningCircleIcon from 'phosphor-svelte/lib/WarningCircle';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import { Button } from '$lib/components/ui/button';
	import { Badge } from '$lib/components/ui/badge';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Label } from '$lib/components/ui/label';
	import { Textarea } from '$lib/components/ui/textarea';
	import LabelGrid from '$lib/components/habitatEval/LabelGrid.svelte';
	import DescriptionPanel from '$lib/components/habitatEval/DescriptionPanel.svelte';
	import { TOGGLE_ON } from '$lib/components/habitatEval/styles';
	import {
		QUALITY_FLAGS,
		RUBRIC_PDF_URL,
		VIEWPOINT_VALUES,
		formatCapturedAt,
		isCondition,
		mediaUrl,
		type Presence,
		type Viewpoint
	} from '$lib/habitatEval';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const PRESENCE_OPTIONS = [
		{ value: 'present', label: 'Present' },
		{ value: 'absent', label: 'Absent' },
		{ value: 'unknown', label: 'Unknown' },
		{ value: 'not_assessable', label: 'Not assessable' }
	] as const satisfies readonly { value: Presence; label: string }[];

	function initial() {
		const values: Record<string, Presence | undefined> = {};
		const conditions: Record<string, string | undefined> = {};
		const hints: Record<string, string | undefined> = {};
		for (const f of data.features) {
			const l = data.labels.find((x) => x.feature_id === f.id);
			if (!l) continue;
			// A label made under an older definition isn't pre-filled — it has to be re-judged.
			if (l.feature_revision !== f.revision) {
				hints[f.id] = `Definition changed since you labelled this (was: ${l.presence}).`;
				continue;
			}
			values[f.id] = l.presence;
			if (l.presence !== 'present' || !f.conditions.length) continue;
			if (isCondition(f, l.condition)) conditions[f.id] = l.condition;
			else if (l.condition) hints[f.id] = `“${l.condition}” is no longer a condition for this feature — pick again.`;
			else hints[f.id] = 'Conditions were added since you labelled this — pick one.';
		}
		return { values, conditions, hints };
	}

	// Seeded by the effect below, which also re-seeds when navigating to the next photo.
	let values = $state<Record<string, Presence | undefined>>({});
	let conditions = $state<Record<string, string | undefined>>({});
	let hints = $state<Record<string, string | undefined>>({});
	let included = $state(true);
	let viewpoint = $state<Viewpoint>('handheld');
	let saving = $state(false);
	let formEl: HTMLFormElement;
	let nextBtn: HTMLButtonElement | null = $state(null);
	let grid: { focusFirstOpen(): boolean; openCount(): number } | undefined = $state();
	// Set when a save is refused for open features; the grid then marks them red.
	let showMissing = $state(false);

	$effect.pre(() => {
		void data.item.media_id;
		const init = initial();
		values = init.values;
		conditions = init.conditions;
		hints = init.hints;
		included = !!data.item.included;
		viewpoint = data.item.viewpoint;
		showMissing = false;
	});

	const done = $derived(
		data.features.filter((f) => values[f.id] && (values[f.id] !== 'present' || !f.conditions.length || conditions[f.id]))
			.length
	);
	const open = $derived(data.features.length - done);
	// Counts down live as open features are filled in, and goes once none are left.
	const openMessage = $derived(
		showMissing && included && open > 0 ? `${open} feature${open === 1 ? '' : 's'} still open, marked in red above.` : null
	);

	function onKeydown(e: KeyboardEvent) {
		if (e.key !== 'Enter' || (e.target as HTMLElement | null)?.closest('textarea, button') || !nextBtn) return;
		e.preventDefault();
		formEl.requestSubmit(nextBtn);
	}
</script>

<svelte:head>
	<title>Label photo · Habitat eval</title>
</svelte:head>

<svelte:window onkeydown={onKeydown} />

<div class="mx-auto grid max-w-7xl gap-6 p-6 lg:grid-cols-[1fr_26rem]">
	<div class="flex flex-col gap-3 lg:sticky lg:top-6 lg:self-start">
		<a href="/admin/habitat-eval" class="text-sm text-muted-foreground">← Habitat eval</a>
		<a href={mediaUrl(data.item.media_id)} target="_blank" rel="noreferrer">
			<img
				src={mediaUrl(data.item.media_id)}
				alt={`Session photo at ${data.item.spot_name}`}
				class="max-h-[80vh] w-full rounded-xl bg-muted object-contain"
			/>
		</a>
		<div class="flex flex-wrap items-center gap-3">
			<span class="text-sm font-semibold">{data.item.spot_name}</span>
			<span class="font-mono text-[13px] tabular text-muted-foreground">{formatCapturedAt(data.item.captured_at)} UTC</span>
			<Badge variant="outline">{data.item.split}</Badge>
		</div>
		<p class="text-xs text-muted-foreground">
			Keys: <span class="font-mono">1–4</span> set the highlighted feature, then a number for its condition when it
			has one · <span class="font-mono">↑ ↓</span> move · <span class="font-mono">Enter</span> save and next ·
			<a href={RUBRIC_PDF_URL} target="_blank" rel="noreferrer" class="underline underline-offset-4">rubric (PDF)</a>
		</p>
	</div>

	<form
		method="POST"
		action="?/save"
		bind:this={formEl}
		use:enhance={({ cancel, submitter }) => {
			// Catch open features here rather than after a round trip, and take
			// the reviewer straight to the first one. The A=A button saves nothing.
			const isControl = submitter?.getAttribute('formaction') === '?/control';
			if (!isControl && included && grid && grid.openCount() > 0) {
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
		class="flex flex-col gap-4"
	>
		<Card.Root>
			<Card.Header class="flex flex-row items-center justify-between">
				<Card.Title>Features</Card.Title>
				<span class="font-mono text-[11px] tabular text-muted-foreground">{done}/{data.features.length}</span>
			</Card.Header>
			<Card.Content>
				<LabelGrid
					features={data.features}
					options={PRESENCE_OPTIONS}
					name="presence"
					bind:this={grid}
					bind:values
					conditionFor="present"
					bind:conditionValues={conditions}
					{hints}
					{showMissing}
				/>
			</Card.Content>
		</Card.Root>

		<Card.Root>
			<Card.Header>
				<Card.Title>Capture</Card.Title>
			</Card.Header>
			<Card.Content class="flex flex-col gap-4">
				<div class="flex items-center gap-2">
					<Checkbox id="included" name="included" bind:checked={included} />
					<Label for="included">Include in eval set</Label>
				</div>
				<div class="flex flex-col gap-2">
					<span class="text-sm font-medium">Viewpoint</span>
					<ToggleGroup.Root
						type="single"
						variant="outline"
						size="sm"
						value={viewpoint}
						onValueChange={(v) => v && (viewpoint = v as typeof viewpoint)}
						aria-label="Viewpoint"
					>
						{#each VIEWPOINT_VALUES as v (v)}
							<ToggleGroup.Item value={v} class={TOGGLE_ON}>{v}</ToggleGroup.Item>
						{/each}
					</ToggleGroup.Root>
					<input type="hidden" name="viewpoint" value={viewpoint} />
				</div>
				<fieldset class="flex flex-col gap-2">
					<legend class="mb-2 text-sm font-medium">Quality flags</legend>
					{#each QUALITY_FLAGS as q (q.id)}
						<div class="flex items-center gap-2">
							<Checkbox
								id={`q-${q.id}`}
								name="quality_flags"
								value={q.id}
								checked={data.qualityFlags.includes(q.id)}
							/>
							<Label for={`q-${q.id}`}>{q.label}</Label>
						</div>
					{/each}
				</fieldset>
				<div class="flex flex-col gap-2">
					<Label for="notes">Notes</Label>
					<Textarea id="notes" name="notes" rows={2} value={data.item.notes ?? ''} />
				</div>
			</Card.Content>
		</Card.Root>

		<div class="flex flex-col gap-2">
			<div class="flex flex-wrap gap-2">
				<Button type="submit" name="then" value="next" bind:ref={nextBtn} disabled={saving}>Save and next</Button>
				<Button type="submit" variant="outline" disabled={saving}>Save</Button>
				<Button type="submit" variant="ghost" formaction="?/control">Add A=A control pair</Button>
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

	<DescriptionPanel descriptions={data.descriptions} hidden={data.descriptionsHidden} count={data.descriptionCount} />
</div>
