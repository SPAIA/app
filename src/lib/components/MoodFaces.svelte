<script lang="ts">
	import { _ } from 'svelte-i18n';

	/** 1–5, or null when nothing is picked. Tapping the picked face again clears it. */
	export let value: number | null = null;
	export let label: string;

	const FACES = ['😞', '😕', '😐', '🙂', '😄'];
</script>

<div class="flex w-full justify-between gap-1" role="radiogroup" aria-label={label}>
	{#each FACES as face, i}
		<button
			type="button"
			role="radio"
			aria-checked={value === i + 1}
			aria-label={$_(`mood.option.${i + 1}`)}
			class="flex size-14 items-center justify-center rounded-full border text-3xl transition-all {value === i + 1
				? 'scale-110 border-primary bg-primary/10'
				: 'border-border bg-muted opacity-70'}"
			onclick={() => (value = value === i + 1 ? null : i + 1)}
		>
			{face}
		</button>
	{/each}
</div>
