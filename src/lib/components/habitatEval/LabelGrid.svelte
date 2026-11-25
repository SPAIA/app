<script lang="ts" generics="V extends string">
	// One row per feature, one toggle per allowed value. Keyboard: the number
	// keys set the active row and move to the next one, ↑/↓ (or k/j) move
	// between rows. Values are posted as hidden `${name}.${featureId}` inputs.
	import type { Snippet } from 'svelte';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import { cn } from '$lib/utils';
	import type { EvalFeature } from '$lib/habitatEval';

	let {
		features,
		options,
		name,
		values = $bindable(),
		hints = {},
		rowExtra
	}: {
		features: EvalFeature[];
		options: readonly { value: V; label: string }[];
		name: string;
		values: Record<string, V | undefined>;
		/** Small note under a row, e.g. a suggested value or a label made under an older definition. */
		hints?: Record<string, string | undefined>;
		rowExtra?: Snippet<[EvalFeature]>;
	} = $props();

	let active = $state(0);
	let rows: HTMLElement[] = $state([]);

	function move(to: number) {
		active = Math.max(0, Math.min(features.length - 1, to));
		rows[active]?.scrollIntoView({ block: 'nearest' });
	}

	function onKeydown(e: KeyboardEvent) {
		const t = e.target as HTMLElement | null;
		if (t?.closest('input, textarea, select, [contenteditable]') || e.metaKey || e.ctrlKey || e.altKey) return;
		const n = Number(e.key);
		if (Number.isInteger(n) && n >= 1 && n <= options.length) {
			const f = features[active];
			if (!f) return;
			values[f.id] = options[n - 1].value;
			e.preventDefault();
			move(active + 1);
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

<div class="flex flex-col gap-1">
	{#each features as f, i (f.id)}
		<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
		<div
			bind:this={rows[i]}
			onclick={() => (active = i)}
			class={cn(
				'flex flex-col gap-2 rounded-lg border border-transparent p-3',
				i === active && 'border-border bg-muted',
				!values[f.id] && 'border-dashed border-border'
			)}
		>
			<div class="flex items-baseline justify-between gap-3">
				<span class="text-sm font-semibold">{f.label}</span>
				<span class="font-mono text-[10px] font-medium tracking-[0.13em] text-muted-foreground uppercase">{f.group_name}</span>
			</div>
			<p class="text-xs text-muted-foreground">{f.definition}</p>
			{@render rowExtra?.(f)}
			<ToggleGroup.Root
				type="single"
				variant="outline"
				size="sm"
				class="flex-wrap"
				value={values[f.id] ?? ''}
				onValueChange={(v) => (values[f.id] = (v || undefined) as V | undefined)}
				aria-label={f.label}
			>
				{#each options as o, n (o.value)}
					<ToggleGroup.Item value={o.value}>
						<span class="font-mono text-[10px] font-medium text-muted-foreground">{n + 1}</span>
						{o.label}
					</ToggleGroup.Item>
				{/each}
			</ToggleGroup.Root>
			{#if hints[f.id]}<p class="text-xs text-muted-foreground">{hints[f.id]}</p>{/if}
			{#if values[f.id]}<input type="hidden" name={`${name}.${f.id}`} value={values[f.id]} />{/if}
		</div>
	{/each}
</div>
