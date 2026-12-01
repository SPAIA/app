<script lang="ts" generics="V extends string">
	// One row per feature, one toggle per allowed value. Keyboard: the number
	// keys set the active row and move to the next one, ↑/↓ (or k/j) move
	// between rows. Values are posted as hidden `${name}.${featureId}` inputs.
	//
	// With `conditionFor` set, choosing that value on a feature that has
	// conditions opens a second row of choices for its condition (posted as
	// `condition.${featureId}`). The keyboard then waits on that row: the next
	// number key picks the condition and moves on.
	//
	// Each row shows whether it's done: a tick when it is, an empty circle when
	// it isn't, and — once `showMissing` is set after a refused save — a red
	// row saying what's still missing. `focusFirstOpen()` jumps to the first
	// open row for the page's save handler.
	import type { Snippet } from 'svelte';
	import CheckCircleIcon from 'phosphor-svelte/lib/CheckCircle';
	import CircleIcon from 'phosphor-svelte/lib/Circle';
	import WarningCircleIcon from 'phosphor-svelte/lib/WarningCircle';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import { cn } from '$lib/utils';
	import { conditionOptions, type EvalFeature } from '$lib/habitatEval';
	import { TOGGLE_KEY_HINT, TOGGLE_ON } from './styles';

	let {
		features,
		options,
		name,
		values = $bindable(),
		conditionFor,
		conditionValues = $bindable({}),
		hints = {},
		showMissing = false,
		rowExtra
	}: {
		features: EvalFeature[];
		options: readonly { value: V; label: string }[];
		name: string;
		values: Record<string, V | undefined>;
		/** The value (e.g. 'present') that asks for a condition on features that have them. */
		conditionFor?: V;
		conditionValues?: Record<string, string | undefined>;
		/** Small note under a row, e.g. a suggested value or a label made under an older definition. */
		hints?: Record<string, string | undefined>;
		/** Mark open rows red, after a save was refused for them. */
		showMissing?: boolean;
		rowExtra?: Snippet<[EvalFeature]>;
	} = $props();

	let active = $state(0);
	// True while the active row is waiting for its condition key.
	let pickingCondition = $state(false);
	let rows: HTMLElement[] = $state([]);

	const needsCondition = (f: EvalFeature) =>
		conditionFor !== undefined && values[f.id] === conditionFor && f.conditions.length > 0;

	const isComplete = (f: EvalFeature) => !!values[f.id] && (!needsCondition(f) || !!conditionValues[f.id]);

	const openFeatures = $derived(features.filter((f) => !isComplete(f)));

	/** How many rows still need a value or a condition. */
	export function openCount(): number {
		return openFeatures.length;
	}

	/** Makes the first open row active and scrolls it into view. False when every row is done. */
	export function focusFirstOpen(): boolean {
		const i = features.findIndex((f) => !isComplete(f));
		if (i === -1) return false;
		active = i;
		pickingCondition = !!values[features[i].id];
		rows[i]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
		return true;
	}

	function move(to: number) {
		active = Math.max(0, Math.min(features.length - 1, to));
		pickingCondition = false;
		rows[active]?.scrollIntoView({ block: 'nearest' });
	}

	function onKeydown(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (t?.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
		const n = Number(e.key);
		const f = features[active];
		if (Number.isInteger(n) && n >= 1 && f) {
			if (pickingCondition && needsCondition(f)) {
				const c = conditionOptions(f)[n - 1];
				if (!c) return;
				conditionValues[f.id] = c.id;
				e.preventDefault();
				move(active + 1);
				return;
			}
			const o = options[n - 1];
			if (!o) return;
			values[f.id] = o.value;
			e.preventDefault();
			if (needsCondition(f)) pickingCondition = true;
			else move(active + 1);
		} else if (e.key === 'ArrowDown' || e.key === 'j') {
			e.preventDefault();
			move(active + 1);
		} else if (e.key === 'ArrowUp' || e.key === 'k') {
			e.preventDefault();
			move(active - 1);
		}
	}
</script>

<svelte:window onkeydown={onKeydown} />

<div class="flex flex-col gap-1.5">
	{#each features as f, i (f.id)}
		{@const done = isComplete(f)}
		{@const missing = showMissing && !done}
		{@const waiting = i === active && pickingCondition && needsCondition(f)}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div
			bind:this={rows[i]}
			onclick={() => {
				if (active !== i) pickingCondition = false;
				active = i;
			}}
			class={cn(
				'flex flex-col gap-2 rounded-lg border p-3 transition-colors',
				done ? 'border-transparent' : 'border-dashed border-muted-foreground/40',
				missing && 'border-solid border-destructive bg-destructive/5',
				i === active && 'border-solid border-primary ring-1 ring-primary'
			)}
		>
			<div class="flex items-center gap-2">
				{#if done}
					<CheckCircleIcon weight="fill" class="size-5 shrink-0 text-primary" aria-label="Done" />
				{:else if missing}
					<WarningCircleIcon weight="fill" class="size-5 shrink-0 text-destructive" aria-label="Still open" />
				{:else}
					<CircleIcon class="size-5 shrink-0 text-muted-foreground" aria-label="Open" />
				{/if}
				<span class="text-sm font-semibold">{f.label}</span>
				<span class="ml-auto font-mono text-[10px] font-medium tracking-[0.13em] text-muted-foreground uppercase">{f.group_name}</span>
			</div>
			<p class="text-xs text-muted-foreground">{f.definition}</p>
			{@render rowExtra?.(f)}
			<ToggleGroup.Root
				type="single"
				variant="outline"
				size="sm"
				class={cn('flex-wrap', waiting && 'opacity-50')}
				value={values[f.id] ?? ''}
				onValueChange={(v) => {
					values[f.id] = (v || undefined) as V | undefined;
					active = i;
					pickingCondition = needsCondition(f) && !conditionValues[f.id];
				}}
				aria-label={f.label}
			>
				{#each options as o, n (o.value)}
					<ToggleGroup.Item value={o.value} class={TOGGLE_ON}>
						<span class={TOGGLE_KEY_HINT}>{n + 1}</span>
						{o.label}
					</ToggleGroup.Item>
				{/each}
			</ToggleGroup.Root>
			{#if needsCondition(f)}
				<div class={cn('flex flex-col gap-1.5 rounded-md border-l-2 pl-3', waiting ? 'border-primary' : 'border-border')}>
					<span class="font-mono text-[10px] font-medium tracking-[0.13em] text-muted-foreground uppercase">Condition</span>
					<ToggleGroup.Root
						type="single"
						variant="outline"
						size="sm"
						class="flex-wrap"
						value={conditionValues[f.id] ?? ''}
						onValueChange={(v) => {
							conditionValues[f.id] = v || undefined;
							pickingCondition = false;
						}}
						aria-label={`${f.label} condition`}
					>
						{#each conditionOptions(f) as c, n (c.id)}
							<ToggleGroup.Item value={c.id} class={TOGGLE_ON}>
								<span class={TOGGLE_KEY_HINT}>{n + 1}</span>
								{c.label}
							</ToggleGroup.Item>
						{/each}
					</ToggleGroup.Root>
					{#if conditionValues[f.id]}
						<input type="hidden" name={`condition.${f.id}`} value={conditionValues[f.id]} />
					{/if}
				</div>
			{/if}
			{#if missing}
				<p class="text-xs font-medium text-destructive">{values[f.id] ? 'Pick a condition.' : 'Pick a value.'}</p>
			{/if}
			{#if hints[f.id]}<p class="text-xs text-muted-foreground">{hints[f.id]}</p>{/if}
			{#if values[f.id]}<input type="hidden" name={`${name}.${f.id}`} value={values[f.id]} />{/if}
		</div>
	{/each}
</div>
