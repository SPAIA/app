<script lang="ts">
	import { goto } from '$app/navigation';
	import * as Card from '$lib/components/ui/card';
	import { Button } from '$lib/components/ui/button';
	import { insectImage } from '$lib/insectImage';
	import {
		CONFIDENCE_BY_SAID_AS,
		PREVIEW_ENTRIES,
		SEASON_RADIUS_KM,
		type PhotoFocus,
		type PreviewEntry,
		type SaidAs,
		type SpeciesCard
	} from '$lib/speciesPreview';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	type CardState =
		| { status: 'loading' }
		| { status: 'ready'; card: SpeciesCard }
		| { status: 'error'; message: string };

	const MONTH_INITIALS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
	const MONTH_NAMES = [
		'January', 'February', 'March', 'April', 'May', 'June',
		'July', 'August', 'September', 'October', 'November', 'December'
	];
	const SAID_AS_LABEL: Record<SaidAs, string> = {
		latin: 'Latin name',
		common: 'Common name',
		description: 'Description'
	};
	const currentMonth = new Date().getMonth();

	let cards = $state<Record<string, CardState>>({});
	let selectedId = $state<string | null>(null);
	let mediaTab = $state<'photo' | '3d'>('photo');
	let frame: HTMLElement | undefined = $state();

	const selected = $derived(PREVIEW_ENTRIES.find((e) => e.id === selectedId) ?? null);
	const selectedCard = $derived.by(() => {
		const state = selected ? cards[selected.id] : undefined;
		return state?.status === 'ready' ? state.card : null;
	});
	/** Falls back to whichever medium the card actually has. */
	const tab = $derived.by(() => {
		if (!selectedCard) return mediaTab;
		if (mediaTab === '3d' && selectedCard.model) return '3d';
		if (!selectedCard.photo && selectedCard.model) return '3d';
		return 'photo';
	});

	// Fetch every card for the chosen spot, two at a time: GBIF rate-limits bursts.
	$effect(() => {
		const { lat, lng } = data.location;
		const controller = new AbortController();
		cards = Object.fromEntries(PREVIEW_ENTRIES.map((e) => [e.id, { status: 'loading' } as CardState]));
		const queue = [...PREVIEW_ENTRIES];

		async function work() {
			for (let entry = queue.shift(); entry; entry = queue.shift()) {
				try {
					const res = await fetch(
						`/api/admin/species-preview?entry=${entry.id}&lat=${lat}&lng=${lng}`,
						{ signal: controller.signal }
					);
					if (!res.ok) {
						const body = await res.json().catch(() => null);
						throw new Error(body?.message ?? res.statusText);
					}
					cards[entry.id] = { status: 'ready', card: await res.json() };
				} catch (err) {
					if (controller.signal.aborted) return;
					cards[entry.id] = { status: 'error', message: err instanceof Error ? err.message : String(err) };
				}
			}
		}
		work();
		work();
		return () => controller.abort();
	});

	function open(entry: PreviewEntry) {
		selectedId = entry.id;
		mediaTab = 'photo';
		frame?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}

	/**
	 * Positions a zoomed image so the focus point sits in the middle of its
	 * box. containerAspect is the box's width / height.
	 */
	function focusStyle(f: PhotoFocus, containerAspect: number): string {
		const left = 50 - f.x * f.zoom * 100;
		const top = 50 - ((f.y * f.zoom * containerAspect) / f.aspect) * 100;
		return `width:${f.zoom * 100}%;left:${left}%;top:${top}%`;
	}

	function quantityLabel(q: PreviewEntry['quantity']): string {
		return q === 'vague' ? 'Many (vague)' : `×${q}`;
	}

	function formatKm(km: number): string {
		return km < 10 ? km.toFixed(1) : Math.round(km).toLocaleString('en');
	}

	function formatDate(iso: string): string {
		return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
	}

	const MATCH_SHORT: Record<NonNullable<SpeciesCard['model']>['match'], string> = {
		species: 'Species',
		genus: 'Genus',
		family: 'Family',
		order: 'Order',
		class: 'Class',
		distant: 'Distant'
	};

	function matchLabel(model: NonNullable<SpeciesCard['model']>): string {
		switch (model.match) {
			case 'species':
				return 'Same species';
			case 'genus':
				return `Same genus · ${model.matchTaxon}`;
			case 'family':
				return `Same family · ${model.matchTaxon}`;
			case 'order':
				return `Same order · ${model.matchTaxon}`;
			case 'class':
				return `Same class · ${model.matchTaxon}`;
			default:
				return 'Different order';
		}
	}

	function collectedSentence(n: NonNullable<SpeciesCard['nearest']>): string {
		const where = n.locality ? `in ${n.locality}` : 'nearby';
		const when = n.date ? ` on ${formatDate(n.date)}` : n.year ? ` in ${n.year}` : '';
		const by = n.recordedBy ? ` by ${n.recordedBy}` : '';
		const undated = !n.date && !n.year ? ' The record has no date.' : '';
		const source = n.publisher ? ` Record from ${n.publisher}.` : '';
		return `Collected ${where}${when}${by}.${undated}${source}`;
	}

	function heatClass(value: number, max: number): string {
		if (!value || !max) return '';
		return `heat-${Math.max(1, Math.ceil((value / max) * 6))}`;
	}

	function seasonSummary(months: number[]): string {
		const max = Math.max(...months);
		if (!max) return `No records within ${SEASON_RADIUS_KM} km yet.`;
		const total = months.reduce((a, b) => a + b, 0);
		const share = months[currentMonth] / total;
		let text = `Most records are from ${MONTH_NAMES[months.indexOf(max)]}.`;
		if (share < 0.03) {
			const amount = share < 0.01 ? 'Under 1%' : `Only ${Math.round(share * 100)}%`;
			text += ` ${amount} of nearby records are from ${MONTH_NAMES[currentMonth]}.`;
		}
		return text;
	}
</script>

<svelte:head>
	<title>Species cards — Admin</title>
</svelte:head>

{#snippet tag(text: string, extra = '')}
	<span
		class="inline-flex items-center rounded border border-border px-1.5 py-0.5 font-mono text-[10px] leading-none font-medium tracking-[0.14em] uppercase {extra}"
	>
		{text}
	</span>
{/snippet}

{#snippet specimenImage(
	photo: NonNullable<SpeciesCard['photo']>,
	containerAspect: number,
	fit: 'cover' | 'contain',
	alt: string
)}
	{#if photo.focus}
		<img
			src={photo.url}
			{alt}
			class="absolute max-w-none"
			style={focusStyle(photo.focus, containerAspect)}
			loading="lazy"
			referrerpolicy="no-referrer"
		/>
	{:else}
		<img
			src={photo.url}
			{alt}
			class="size-full {fit === 'cover' ? 'object-cover' : 'object-contain'}"
			loading="lazy"
			referrerpolicy="no-referrer"
		/>
	{/if}
{/snippet}

{#snippet eyebrow(text: string)}
	<p class="font-mono text-[11px] leading-[1.3] font-medium tracking-[0.16em] text-muted-foreground uppercase">{text}</p>
{/snippet}

<!-- The root layout keeps every page, admin included, in a 420px column, so this stacks. -->
<div class="space-y-6 px-4 py-6">
	<div>
		<a href="/admin" class="text-sm text-muted-foreground">← Admin</a>
		<h1 class="mt-2 text-[28px] leading-[1.2] font-bold tracking-[-0.015em]">Species cards</h1>
		<p class="mt-1 max-w-2xl text-[15px] leading-[1.55] text-muted-foreground">
			A mock-up of what an observer could see after a voice count. The twelve voice IDs are made up, one per insect
			group. Everything else is live: museum specimens and seasons from GBIF, 3D models from Sketchfab, and the
			spot's counts from this database. Only admins can see this page.
		</p>
	</div>

	<div class="flex flex-wrap items-center gap-3">
		<label for="spot-select" class="spaia-inset-label">Spot</label>
		{#if data.spots.length}
			<select
				id="spot-select"
				class="h-9 rounded-md border border-input bg-card px-3 text-sm"
				value={data.location.id}
				onchange={(e) =>
					goto(`?spot=${e.currentTarget.value}`, { replaceState: true, noScroll: true, keepFocus: true })}
			>
				{#each data.spots as s (s.id)}
					<option value={s.id}>{s.name} ({s.sightings} sightings)</option>
				{/each}
			</select>
		{:else}
			<span class="text-sm">{data.location.name} (no spots with coordinates yet)</span>
		{/if}
		<span class="tabular font-mono text-[13px] tracking-[0.02em] text-muted-foreground">
			{data.location.lat.toFixed(4)}, {data.location.lng.toFixed(4)}
		</span>
	</div>

	<div class="space-y-6">
		<!-- The observer's phone -->
		<section
			bind:this={frame}
			class="w-full scroll-mt-4 overflow-hidden rounded-[28px] border border-border bg-background shadow-sm"
		>
			{#if !selected}
				<div class="px-5 pt-6 pb-2">
					{@render eyebrow(`Count finished · ${data.location.name}`)}
					<h2 class="mt-2 text-[28px] leading-[1.2] font-bold tracking-[-0.015em]">
						{PREVIEW_ENTRIES.length} kinds today
					</h2>
					<p class="mt-1 text-[13px] leading-[1.5] text-muted-foreground">
						Tap one to see where museums have found it near here.
					</p>
				</div>
				<ul class="px-2 pb-4">
					{#each PREVIEW_ENTRIES as entry (entry.id)}
						{@const state = cards[entry.id]}
						{@const ready = state?.status === 'ready' ? state.card : null}
						<li class="border-b border-border last:border-0">
							<button
								type="button"
								class="flex w-full items-center gap-4 rounded-xl px-3 py-3 text-left transition-colors hover:bg-muted"
								onclick={() => open(entry)}
							>
								<div class="relative size-[72px] shrink-0 overflow-hidden rounded-lg bg-white">
									{#if ready?.photo}
										{@render specimenImage(ready.photo, 1, 'cover', '')}
									{:else if ready?.model?.thumbnail}
										<img src={ready.model.thumbnail} alt="" class="size-full object-cover" loading="lazy" />
									{:else}
										<img
											src={insectImage(entry.group)}
											alt=""
											class="size-full object-contain p-3 {state?.status === 'loading' ? 'animate-pulse' : ''}"
										/>
									{/if}
								</div>
								<div class="min-w-0 flex-1">
									<p class="font-mono text-[10px] leading-[1.3] font-medium tracking-[0.13em] text-muted-foreground uppercase">
										{entry.group}{entry.quantity !== 1 ? ` · ${quantityLabel(entry.quantity)}` : ''}
									</p>
									<p class="spaia-title mt-0.5 text-[19px] leading-[1.25]">{entry.commonName}</p>
									<p class="text-[13px] leading-[1.5] text-muted-foreground italic">{entry.name}</p>
								</div>
							</button>
						</li>
					{/each}
				</ul>
			{:else}
				{@const card = selectedCard}
				{@const state = cards[selected.id]}
				{@const g = data.groups[selected.group]}
				<div class="px-5 pt-5">
					<button type="button" class="text-sm text-muted-foreground" onclick={() => (selectedId = null)}>
						← All {PREVIEW_ENTRIES.length}
					</button>
				</div>

				<!-- Photo or 3D -->
				<div class="mt-3 px-5">
					{#if card?.photo && card.model}
						<div class="mb-3 flex gap-2">
							<Button
								size="sm"
								class="flex-1"
								variant={tab === 'photo' ? 'default' : 'outline'}
								onclick={() => (mediaTab = 'photo')}
							>
								Specimen
							</Button>
							<Button
								size="sm"
								class="flex-1"
								variant={tab === '3d' ? 'default' : 'outline'}
								onclick={() => (mediaTab = '3d')}
							>
								3D
							</Button>
						</div>
					{/if}

					<div
						class="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-xl {tab === '3d' && card?.model
							? 'bg-[#061634]'
							: 'bg-card'}"
					>
						{#if state?.status === 'error'}
							<p class="px-6 text-center text-sm text-destructive">Lookup failed: {state.message}</p>
						{:else if !card}
							<img src={insectImage(selected.group)} alt="" class="size-24 animate-pulse object-contain" />
						{:else if tab === '3d' && card.model}
							{#key card.model.uid}
								<iframe
									title="3D model of {card.model.taxon}"
									src={card.model.embedUrl}
									class="size-full border-0"
									allow="autoplay; fullscreen; xr-spatial-tracking; accelerometer; gyroscope"
									allowfullscreen
								></iframe>
							{/key}
						{:else if card.photo}
							<a
								href={card.photo.occurrenceUrl}
								target="_blank"
								rel="noreferrer"
								class="relative block size-full overflow-hidden bg-white"
							>
								{@render specimenImage(
									card.photo,
									4 / 3,
									'contain',
									`Museum specimen of ${card.photo.taxon ?? card.taxon.name}`
								)}
							</a>
						{:else}
							<div class="text-center">
								<img src={insectImage(selected.group)} alt="" class="mx-auto size-24 object-contain" />
								<p class="mt-2 text-[13px] text-muted-foreground">No openly licensed specimen photo yet</p>
							</div>
						{/if}
					</div>

					{#if card}
						<p class="mt-2 text-[12px] leading-[1.45] text-muted-foreground">
							{#if tab === '3d' && card.model}
								3D:
								<a href={card.model.viewerUrl} target="_blank" rel="noreferrer" class="underline"
									><i>{card.model.taxon}</i></a
								>
								by {card.model.author} · {card.model.license}
							{:else if card.photo}
								{#if card.photo.taxon}Photo of <i>{card.photo.taxon}</i>:{:else}Photo:{/if}
								{card.photo.publisher ?? 'unknown publisher'} · {card.photo.license}
								{#if card.photo.catalogNumber}
									· <span class="font-mono text-[11px]">{card.photo.catalogNumber}</span>
								{/if}
							{/if}
						</p>
						{#if tab === '3d' && card.model}
							<div class="mt-2 flex flex-wrap gap-1.5">
								{@render tag(
									matchLabel(card.model),
									card.model.match === 'species' ? 'border-transparent bg-accent text-accent-foreground' : ''
								)}
								{#if !card.model.commercialUse}
									{@render tag('Non-commercial licence', 'border-destructive/40 text-destructive')}
								{/if}
							</div>
						{/if}
						{#if selected.larva}
							<p class="mt-2 text-[12px] leading-[1.45] text-muted-foreground">
								Collections rarely keep caterpillars, so the photo and specimen show the adult moth.
							</p>
						{/if}
					{/if}
				</div>

				<!-- Name -->
				<div class="px-5 pt-5">
					{@render eyebrow(selected.group)}
					<h2 class="mt-1 text-[28px] leading-[1.2] font-bold tracking-[-0.015em]">{selected.commonName}</h2>
					<p class="mt-1 flex flex-wrap items-center gap-2 text-[15px] leading-[1.55] text-muted-foreground">
						<i>{card?.taxon.name ?? selected.name}</i>
						{#if card && card.taxon.rank !== 'species'}
							{@render tag(card.taxon.rank)}
						{:else if card?.taxon.family}
							<span>· {card.taxon.family}</span>
						{/if}
					</p>
				</div>

				<!-- What was said -->
				<div class="spaia-inset mx-5 mt-4">
					<p class="spaia-inset-label">You said</p>
					<p class="mt-1 text-[15px] leading-[1.55]">“{selected.said}”</p>
					<div class="mt-2 flex flex-wrap gap-1.5">
						{@render tag(selected.saidLang)}
						{@render tag(SAID_AS_LABEL[selected.saidAs])}
						{@render tag(`${CONFIDENCE_BY_SAID_AS[selected.saidAs]} confidence`)}
						{@render tag(quantityLabel(selected.quantity))}
					</div>
				</div>

				<!-- Nearest specimen -->
				<section class="px-5 pt-6">
					{@render eyebrow('Nearest museum specimen')}
					{#if !card}
						<div class="mt-3 h-16 animate-pulse rounded-md bg-muted"></div>
					{:else if card.nearest}
						<p class="mt-2 flex items-baseline gap-2">
							<span class="tabular font-display text-[34px] leading-none font-extrabold tracking-[-0.02em]">
								{formatKm(card.nearest.distanceKm)}
							</span>
							<span class="text-[15px] text-muted-foreground">km from this spot</span>
						</p>
						<p class="mt-2 text-[15px] leading-[1.55]">{collectedSentence(card.nearest)}</p>
						<p class="mt-2 text-[12px] leading-[1.45] text-muted-foreground">
							{#if card.nearest.catalogNumber}
								<span class="font-mono text-[11px]">{card.nearest.catalogNumber}</span> ·
							{/if}
							<a href={card.nearest.occurrenceUrl} target="_blank" rel="noreferrer" class="underline">View on GBIF</a>
							· <span class="tabular">{card.nearbySpecimenCount.toLocaleString('en')}</span> specimens within
							{card.nearestSearchKm} km
						</p>
					{:else}
						<p class="mt-2 text-[15px] leading-[1.55]">
							No museum specimen with coordinates within {card.nearestSearchKm} km.
						</p>
					{/if}
				</section>

				<!-- Season -->
				<section class="px-5 pt-6">
					{@render eyebrow('When it’s around')}
					{#if !card}
						<div class="mt-3 h-7 animate-pulse rounded-md bg-muted"></div>
					{:else}
						{@const max = Math.max(...card.months)}
						<div class="heat-grid mt-3 grid-cols-12">
							{#each card.months as value, i (i)}
								<div
									class="heat-cell h-7 {heatClass(value, max)} {i === currentMonth
										? 'ring-2 ring-foreground ring-offset-1 ring-offset-background'
										: ''}"
									title="{MONTH_NAMES[i]}: {value.toLocaleString('en')} records"
								></div>
							{/each}
						</div>
						<div class="mt-1 grid grid-cols-12 gap-[2px]">
							{#each MONTH_INITIALS as m, i (i)}
								<span
									class="text-center font-mono text-[9.5px] leading-none font-medium tracking-[0.04em] {i === currentMonth
										? 'text-foreground'
										: 'text-muted-foreground'}">{m}</span
								>
							{/each}
						</div>
						<p class="mt-2 text-[13px] leading-[1.5] text-muted-foreground">
							{seasonSummary(card.months)} GBIF records within {SEASON_RADIUS_KM} km, by month.
						</p>
					{/if}
				</section>

				<!-- This spot -->
				<section class="px-5 pt-6 pb-6">
					{@render eyebrow(`At ${data.location.name}`)}
					<div class="mt-3 grid grid-cols-2 gap-2">
						<div class="spaia-inset">
							<p class="spaia-inset-label">{selected.group} counted</p>
							<p class="spaia-inset-value mt-1">{g?.total ?? 0}</p>
						</div>
						<div class="spaia-inset">
							<p class="spaia-inset-label">Counts with {selected.group}</p>
							<p class="spaia-inset-value mt-1">
								{g?.sessions ?? 0}<span class="font-sans text-[15px] font-normal text-muted-foreground">
									/ {data.sessionCount}</span
								>
							</p>
						</div>
					</div>
					<p class="mt-2 text-[12px] leading-[1.45] text-muted-foreground">
						{#if g?.firstThisYear}
							First this year: <span class="font-mono text-[11px]">{formatDate(g.firstThisYear)}</span>.
						{/if}
						Counts record the group, not the species, so these cover every {selected.group} sighting.
					</p>
				</section>
			{/if}
		</section>

		<!-- Admin-only context -->
		<div class="min-w-0 space-y-6">
			<Card.Root>
				<Card.Header>
					<Card.Title>What each group gets</Card.Title>
					<Card.Description>
						Photos: CC0 or CC BY museum specimen photos on GBIF, worldwide. Nearest: the closest preserved specimen
						to this spot. 3D: how close the hand-picked model is to what was seen.
					</Card.Description>
				</Card.Header>
				<Card.Content class="overflow-x-auto">
					<table class="w-full text-left text-[14px] leading-[1.45]">
						<thead>
							<tr>
								<th class="spaia-inset-label py-2 pr-2">Seen</th>
								<th class="spaia-inset-label py-2 pr-2 text-right">Photos</th>
								<th class="spaia-inset-label py-2 pr-2 text-right">Nearest</th>
								<th class="spaia-inset-label py-2">3D</th>
							</tr>
						</thead>
						<tbody>
							{#each PREVIEW_ENTRIES as entry (entry.id)}
								{@const state = cards[entry.id]}
								<tr class="border-t border-border align-top">
									<td class="py-2 pr-2">
										<button type="button" class="text-left" onclick={() => open(entry)}>
											<span
												class="block font-mono text-[10px] leading-[1.3] font-medium tracking-[0.13em] text-muted-foreground uppercase"
												>{entry.group}</span
											>
											<i class="underline-offset-2 hover:underline">{entry.name}</i>
										</button>
									</td>
									{#if state?.status === 'ready'}
										{@const c = state.card}
										<td class="py-2 pr-2 text-right whitespace-nowrap">
											{c.photoCount.toLocaleString('en')}
											<span class="block text-[12px] text-muted-foreground">
												{c.photo ? (c.photo.picked ? 'by hand' : 'auto') : 'none usable'}
											</span>
										</td>
										<td class="py-2 pr-2 text-right whitespace-nowrap">
											{c.nearest ? `${formatKm(c.nearest.distanceKm)} km` : 'none'}
										</td>
										<td class="py-2 whitespace-nowrap">
											{#if c.model}
												{MATCH_SHORT[c.model.match]}
												<span
													class="block text-[12px] {c.model.commercialUse ? 'text-muted-foreground' : 'text-destructive'}"
													>{c.model.license}</span
												>
											{:else}
												<span class="text-muted-foreground">none</span>
											{/if}
										</td>
									{:else if state?.status === 'error'}
										<td colspan="3" class="py-2 text-destructive">{state.message}</td>
									{:else}
										<td colspan="3" class="py-2 text-muted-foreground">Loading…</td>
									{/if}
								</tr>
							{/each}
						</tbody>
					</table>
				</Card.Content>
			</Card.Root>

			<Card.Root>
				<Card.Header>
					<Card.Title>Notes</Card.Title>
				</Card.Header>
				<Card.Content class="space-y-3 text-[14px] leading-[1.55]">
					<p>
						Most specimen photos on GBIF show labels, drawers, nests, jars of alcohol or microscope slides. Automatic
						picks only take images whose filename names a whole-animal view (Naturalis "habitus", AntWeb profile),
						which rules most species out. The peacock, ant and cinnabar moth photos are picked by hand, and a
						real version would need a person to choose a photo for each species.
					</p>
					<p>
						The colour models are from DISC3D, the Darmstadt insect scanner that went to the Museum für Naturkunde
						Berlin. The grey bumblebee is a micro-CT scan from the ETAIN project.
					</p>
					<p>
						3D runs in Sketchfab's player here. For the app I'd download the glTF files once, shrink them, and serve
						them from R2 with <code class="font-mono text-[13px]">&lt;model-viewer&gt;</code>, because Sketchfab is
						being folded into Epic's Fab store.
					</p>
					<p>
						The common darter model is CC BY-NC, so it can't go in the app as it is. The others are CC BY or CC0 and
						need a credit line.
					</p>
					<p>
						Spot numbers are per group because sightings store the group. Once voice IDs save a taxon, they can be
						per species.
					</p>
					<p>
						GBIF lookups are cached for a day. The first load of a spot is slow because GBIF throttles bursts of
						requests.
					</p>
				</Card.Content>
			</Card.Root>
		</div>
	</div>
</div>
