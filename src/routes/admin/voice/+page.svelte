<script lang="ts">
	import * as Card from '$lib/components/ui/card';
	import { Badge } from '$lib/components/ui/badge';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const reasonLabels: Record<string, string> = {
		smart_turn: 'Smart Turn',
		silence_timeout: 'Pause limit',
		max_length: 'Length cap',
		stopped: 'Stopped'
	};

	const reasonCounts = $derived(
		data.utterances.reduce<Record<string, number>>((acc, u) => {
			acc[u.closeReason] = (acc[u.closeReason] ?? 0) + 1;
			return acc;
		}, {})
	);

	/** Utterances where Smart Turn said "finished" but the speaker carried on — splits it would have made. */
	const wouldHaveSplit = $derived(
		data.utterances.filter((u) => u.turnChecks.some((c) => c.superseded && c.isComplete)).length
	);

	function formatTime(iso: string) {
		return new Date(iso).toLocaleString(undefined, {
			month: 'short',
			day: 'numeric',
			hour: '2-digit',
			minute: '2-digit',
			second: '2-digit'
		});
	}
</script>

<svelte:head>
	<title>Voice recordings — Admin</title>
</svelte:head>

<div class="mx-auto max-w-3xl space-y-6 p-6">
	<div>
		<a href="/admin" class="text-sm text-muted-foreground">← Admin</a>
		<h1 class="mt-2 text-2xl font-semibold">Voice recordings</h1>
		<p class="mt-1 text-sm text-muted-foreground">
			The latest {data.utterances.length} utterances from voice-enabled counts, newest first.
		</p>
	</div>

	<Card.Root>
		<Card.Header>
			<Card.Title>How utterances ended</Card.Title>
			<Card.Description>
				"Pause limit" means Smart Turn didn't call the end (or didn't answer in time). "Would have split" counts
				utterances where Smart Turn said the speaker had finished, but they kept talking.
			</Card.Description>
		</Card.Header>
		<Card.Content class="flex flex-wrap gap-x-6 gap-y-2 text-sm">
			{#each Object.entries(reasonLabels) as [reason, label] (reason)}
				<span>{label}: <span class="tabular font-mono">{reasonCounts[reason] ?? 0}</span></span>
			{/each}
			<span>Would have split: <span class="tabular font-mono">{wouldHaveSplit}</span></span>
		</Card.Content>
	</Card.Root>

	{#each data.utterances as u (u.id)}
		<Card.Root>
			<Card.Content class="space-y-3">
				<div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
					<span class="tabular font-mono">{formatTime(u.speechStartedAt)}</span>
					<span class="tabular font-mono">{(u.durationMs / 1000).toFixed(1)} s</span>
					{#if u.spotName}<span>{u.spotName}</span>{/if}
					{#if u.language}<span class="font-mono uppercase">{u.language}</span>{/if}
					<Badge variant="outline">{reasonLabels[u.closeReason] ?? u.closeReason}</Badge>
				</div>

				{#if u.transcript}
					<p class="text-[15px] leading-normal">“{u.transcript}”</p>
				{:else if u.sttError}
					<p class="text-sm text-destructive">Transcription failed: {u.sttError}</p>
				{:else}
					<p class="text-sm text-muted-foreground">No transcript</p>
				{/if}

				{#if u.hasAudio}
					<audio controls preload="none" src="/api/admin/voice/{u.id}/audio" class="w-full"></audio>
				{:else}
					<p class="text-xs text-muted-foreground">Audio deleted</p>
				{/if}

				{#if u.turnChecks.length}
					<div class="flex flex-wrap gap-1.5">
						{#each u.turnChecks as check, i (i)}
							<span
								class="tabular rounded border border-border px-1.5 py-0.5 font-mono text-[10px] font-medium"
								class:opacity-50={check.superseded}
								title={check.superseded ? 'Speaker resumed before this answer arrived' : ''}
							>
								{(check.atMs / 1000).toFixed(1)}s ·
								{#if check.error}
									error
								{:else}
									{check.probability?.toFixed(2)}{check.isComplete ? ' done' : ''}
								{/if}
								· {check.latencyMs}ms
							</span>
						{/each}
					</div>
				{/if}
			</Card.Content>
		</Card.Root>
	{:else}
		<p class="text-sm text-muted-foreground">No recordings yet. Open the app with ?voice=1 to turn on voice capture.</p>
	{/each}
</div>
