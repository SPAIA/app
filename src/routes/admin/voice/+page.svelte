<script lang="ts">
	import { enhance } from '$app/forms';
	import * as Card from '$lib/components/ui/card';
	import { Badge } from '$lib/components/ui/badge';
	import { Button } from '$lib/components/ui/button';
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

	// Low confidence is what the observer should be asked to confirm later.
	const CONFIDENCE_VARIANT = { high: 'secondary', medium: 'outline', low: 'destructive' } as const;
	/** Genus and species names are set in italics, as in print. */
	const italic = (rank: string | null) => rank === 'genus' || rank === 'species' || rank === 'subspecies';
	let naming = $state<string | null>(null);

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

	{#if data.tally.length}
		<Card.Root>
			<Card.Header>
				<Card.Title>What the count would get</Card.Title>
				<Card.Description>
					Sightings named from these recordings, by count group. Vague amounts ("a lot of ants") are listed apart,
					since they aren't a number.
				</Card.Description>
			</Card.Header>
			<Card.Content class="flex flex-wrap gap-x-8 gap-y-4">
				{#each data.tally as t (t.group)}
					<div class="flex flex-col gap-1">
						<span class="spaia-inset-label text-muted-foreground">{t.group}</span>
						<span class="spaia-inset-value tabular">{t.counted}</span>
						{#if t.vague}<span class="text-xs text-muted-foreground">+ {t.vague} vague</span>{/if}
					</div>
				{/each}
			</Card.Content>
		</Card.Root>
	{/if}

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

				{#if u.transcript}
					<div class="space-y-2 rounded-lg border border-border p-3">
						{#if u.sightings?.length}
							<ul class="space-y-2">
								{#each u.sightings as s, i (i)}
									<li class="text-sm" class:opacity-50={s.replacedBy}>
										<div class="flex flex-wrap items-baseline gap-x-2 gap-y-1" class:line-through={s.replacedBy}>
											<span class="tabular font-semibold">{s.count === null ? 'many' : `${s.count}×`}</span>
											{#if s.taxonName}
												<span class:italic={italic(s.rank)}>{s.taxonName}</span>
												<span class="text-xs text-muted-foreground">{s.rank}</span>
											{:else}
												<span class="text-muted-foreground">No match for {s.unmatched.join(', ')}</span>
											{/if}
											<span class="font-medium">→ {s.group}</span>
											{#if s.confidence}
												<Badge variant={CONFIDENCE_VARIANT[s.confidence]}>{s.confidence}</Badge>
											{/if}
										</div>
										<p class="text-xs text-muted-foreground">
											“{s.said}” · {s.identifiedBy}{s.misheard ? ', misheard' : ''}{s.completesPrevious
												? ', finishes the previous recording'
												: ''}{s.replacedBy ? ' · replaced by the next recording' : ''}
										</p>
									</li>
								{/each}
							</ul>
						{:else if u.sightings}
							<p class="text-sm text-muted-foreground">No sightings in this recording.</p>
						{:else if u.resolutionError}
							<p class="text-sm text-destructive">Naming failed: {u.resolutionError}</p>
						{:else}
							<p class="text-sm text-muted-foreground">Not named yet.</p>
						{/if}
						{#if u.ignored.length}
							<p class="text-xs text-muted-foreground">Ignored: {u.ignored.map((w) => `“${w}”`).join(', ')}</p>
						{/if}
						<form
							method="POST"
							action="?/resolve"
							use:enhance={() => {
								naming = u.id;
								return async ({ update }) => {
									await update({ reset: false });
									naming = null;
								};
							}}
							class="flex flex-wrap items-center justify-between gap-2"
						>
							<span class="font-mono text-[10px] font-medium text-muted-foreground">
								{u.resolverVersion ?? ''}{u.resolverModel ? ` · ${u.resolverModel}` : ''}
							</span>
							<input type="hidden" name="id" value={u.id} />
							<Button type="submit" variant="ghost" size="sm" disabled={naming === u.id}>
								{naming === u.id ? 'Naming…' : u.sightings ? 'Name again' : 'Name it'}
							</Button>
						</form>
					</div>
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
