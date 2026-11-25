<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { insectImage } from '$lib/insectImage';

	export let name: string;
	export let count: number;
</script>

<div class="flex min-w-0 items-center gap-2">
	<img src={insectImage(name)} alt="" class="h-6 w-6 shrink-0 object-contain" />
	<span class="min-w-0 flex-1 break-words text-sm leading-tight text-foreground">{$_(`insect.${name}`)}</span>
	<span class="shrink-0 text-sm font-bold tabular-nums text-foreground">{count}</span>
</div>
