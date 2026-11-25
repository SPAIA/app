<script lang="ts">
	import { _ } from 'svelte-i18n';
	import { Button } from '$lib/components/ui/button';
	import type { PageData } from './$types';

	export let data: PageData;

	// Donut order and ink follow the poster: clockwise from 12 o'clock, navy / grey / mint overprint.
	const GROUPS = [
		{ name: 'Bees', tone: 'navy' },
		{ name: 'Flies', tone: 'grey' },
		{ name: 'Beetles', tone: 'mint' },
		{ name: 'Butterflies', tone: 'navy' },
		{ name: 'Wasps', tone: 'mint' },
		{ name: 'Other', tone: 'grey' }
	] as const;
	const TONE_FILL = { navy: 'var(--primary)', mint: 'var(--accent)', grey: '#B4B4B0' };
	const TONE_TEXT = { navy: 'var(--primary)', mint: 'var(--accent)', grey: '#9A9A96' };

	// Anything not one of the named groups (ants, spiders, bugs…) folds into "Other".
	$: counts = (() => {
		const byName = new Map<string, number>(GROUPS.map((g) => [g.name, 0]));
		for (const i of data.summary.insectCounts) {
			const key = byName.has(i.name) ? i.name : 'Other';
			byName.set(key, (byName.get(key) ?? 0) + i.count);
		}
		return byName;
	})();
	$: total = [...counts.values()].reduce((a, b) => a + b, 0);
	$: shares = GROUPS.map((g) => ({
		...g,
		count: counts.get(g.name) ?? 0,
		pct: total ? Math.round(((counts.get(g.name) ?? 0) / total) * 100) : 0
	}));

	// Donut geometry (viewBox 440 x 440): a thick ring split into dasharray segments,
	// each with a dot on its midpoint and an elbow leader out to a label, as in the poster.
	const CX = 220;
	const CY = 220;
	const R = 90;
	const RING = 60;
	const C = 2 * Math.PI * R;
	const ELBOW_R = 138;
	$: segments = (() => {
		let offset = 0;
		return shares.map((s) => {
			const len = total ? (s.count / total) * C : 0;
			const mid = ((offset + len / 2) / C) * 2 * Math.PI; // radians clockwise from 12 o'clock
			const sin = Math.sin(mid);
			const cos = -Math.cos(mid);
			const side: 'left' | 'right' | 'bottom' | 'top' =
				Math.abs(sin) < 0.3 ? (cos > 0 ? 'bottom' : 'top') : sin > 0 ? 'right' : 'left';
			const seg = {
				...s,
				len,
				offset,
				side,
				dot: { x: CX + R * sin, y: CY + R * cos },
				elbow: { x: CX + ELBOW_R * sin, y: CY + ELBOW_R * cos }
			};
			offset += len;
			return seg;
		});
	})();

	// Line chart.
	const W = 640;
	const H = 260;
	const PAD = { top: 44, right: 24, bottom: 36, left: 36 };
	// One point per calendar day: several observations on the same day are averaged.
	function parseAt(sqlite: string) {
		return new Date(sqlite.includes('T') ? sqlite : `${sqlite.replace(' ', 'T')}Z`);
	}
	$: points = (() => {
		const days = new Map<string, typeof data.series>();
		for (const s of data.series) {
			const d = parseAt(s.completedAt);
			const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
			days.set(key, [...(days.get(key) ?? []), s]);
		}
		return [...days.values()].map((day) => {
			const last = day[day.length - 1];
			const avg = day.reduce((sum, s) => sum + s.totalCount, 0) / day.length;
			return {
				completedAt: last.completedAt,
				totalCount: Math.round(avg * 10) / 10,
				weather: last.weather,
				observations: day.length
			};
		});
	})();
	$: maxY = Math.max(5, Math.ceil(Math.max(...points.map((p) => p.totalCount))));
	$: xAt = (i: number) =>
		points.length <= 1 ? W / 2 : PAD.left + (i / (points.length - 1)) * (W - PAD.left - PAD.right);
	$: yAt = (v: number) => PAD.top + (1 - v / maxY) * (H - PAD.top - PAD.bottom);
	$: linePath = points.map((p, i) => `${i ? 'L' : 'M'}${xAt(i)},${yAt(p.totalCount)}`).join(' ');
	$: areaPath = points.length
		? `${linePath} L${xAt(points.length - 1)},${H - PAD.bottom} L${xAt(0)},${H - PAD.bottom} Z`
		: '';
	$: yTicks = [0, Math.round(maxY / 2), maxY];

	function shortDate(sqlite: string) {
		const iso = sqlite.includes('T') ? sqlite : `${sqlite.replace(' ', 'T')}Z`;
		return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
	}
	function longDate(sqlite: string) {
		const iso = sqlite.includes('T') ? sqlite : `${sqlite.replace(' ', 'T')}Z`;
		return new Date(iso).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
	}
	let selected: number | null = null;
	$: if (selected !== null && selected >= points.length) selected = null;
	// Label roughly 5 evenly spaced dates so they don't collide.
	$: labelEvery = Math.max(1, Math.ceil(points.length / 5));
</script>

<svelte:head>
	<title>{data.spot.name} — {$_('app.name')}</title>
</svelte:head>

<main class="mx-auto flex min-h-screen max-w-xl flex-col gap-10 px-5 pb-16 pt-8">
	<header class="flex flex-col gap-3">
		<p class="font-mono text-xs uppercase tracking-wider text-muted-foreground">{data.spot.locality}</p>
		<h1 class="font-display text-5xl font-black leading-[0.95] tracking-tight text-primary">
			Who visits<br />{data.spot.name}?
		</h1>
		{#if data.cover}
			<img src="/api/media/{data.cover.id}" alt="" class="mt-2 h-48 w-full rounded-xl object-cover" />
		{/if}
	</header>

	<section aria-label="Visitors" class="flex flex-col gap-5">
		{#if total === 0}
			<p class="text-[15px] text-muted-foreground">No visitors counted here yet — be the first to observe.</p>
		{:else}
			<svg viewBox="0 0 440 440" class="mx-auto h-auto w-full max-w-md" role="img" aria-label="Share of visitors by group">
				<g transform="rotate(-90 {CX} {CY})">
					{#each segments as s}
						{#if s.len > 0}
							<circle
								cx={CX}
								cy={CY}
								r={R}
								fill="none"
								stroke={TONE_FILL[s.tone]}
								stroke-width={RING}
								stroke-dasharray="{Math.max(0, s.len - 2)} {C}"
								stroke-dashoffset={-s.offset}
							/>
						{/if}
					{/each}
				</g>

				<text x={CX} y={CY + 8} text-anchor="middle" class="fill-primary font-display" font-size="40" font-weight="900">{total}</text>
				<text x={CX} y={CY + 28} text-anchor="middle" class="fill-muted-foreground" font-size="12">counted</text>

				{#each segments as s}
					{#if s.len > 0}
						{@const ex = s.elbow.x}
						{@const ey = s.elbow.y}
						{@const ink = TONE_TEXT[s.tone]}
						{@const lead = s.tone === 'mint' ? 'var(--primary)' : ink}
						{#if s.side === 'right' || s.side === 'left'}
							{@const dir = s.side === 'right' ? 1 : -1}
							<polyline points="{s.dot.x},{s.dot.y} {ex},{ey} {ex + dir * 14},{ey}" fill="none" stroke={lead} stroke-width="2" />
							<text x={ex + dir * 20} y={ey - 6} text-anchor={s.side === 'right' ? 'start' : 'end'} font-size="15" font-weight="800" fill={ink} class="font-display">{s.name}</text>
							<text x={ex + dir * 20} y={ey + 26} text-anchor={s.side === 'right' ? 'start' : 'end'} font-size="38" font-weight="900" fill={ink} class="font-display">{s.pct}%</text>
						{:else}
							{@const down = s.side === 'bottom'}
							<polyline points="{s.dot.x},{s.dot.y} {ex},{ey}" fill="none" stroke={lead} stroke-width="2" />
							<text x={ex} y={down ? ey + 24 : ey - 44} text-anchor="middle" font-size="15" font-weight="800" fill={ink} class="font-display">{s.name}</text>
							<text x={ex} y={down ? ey + 58 : ey - 10} text-anchor="middle" font-size="38" font-weight="900" fill={ink} class="font-display">{s.pct}%</text>
						{/if}
						<circle cx={s.dot.x} cy={s.dot.y} r="7" fill="var(--background)" stroke={lead} stroke-width="2.5" />
					{/if}
				{/each}
			</svg>
		{/if}
	</section>

	<section aria-label="Observations over time" class="flex flex-col gap-3">
		<h2 class="font-display text-3xl font-black leading-none tracking-tight text-primary">
			Visitors over time
		</h2>
		<p class="text-sm text-muted-foreground">
			{data.summary.observationCount} observation{data.summary.observationCount === 1 ? '' : 's'} ·
			{Math.round(data.summary.totalMinutesObserved)} min watched
		</p>

		{#if points.length === 0}
			<p class="text-[15px] text-muted-foreground">No observations yet.</p>
		{:else}
			<div class="relative rounded-xl bg-card p-3">
				<svg viewBox="0 0 {W} {H}" class="h-auto w-full" role="img" aria-label="Average insects counted per day">
					{#each yTicks as t}
						<line x1={PAD.left} x2={W - PAD.right} y1={yAt(t)} y2={yAt(t)} stroke="var(--primary)" stroke-opacity="0.12" />
						<text x={PAD.left - 8} y={yAt(t) + 4} text-anchor="end" class="fill-muted-foreground font-mono" font-size="11">{t}</text>
					{/each}

					{#if points.length > 1}
						<path d={areaPath} fill="var(--accent)" fill-opacity="0.35" />
					{/if}
					<path d={linePath} fill="none" stroke="var(--primary)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" />

					{#each points as p, i}
						<circle cx={xAt(i)} cy={yAt(p.totalCount)} r={selected === i ? 7 : 5} fill="var(--accent)" stroke="var(--primary)" stroke-width="2.5" />
						<circle
							cx={xAt(i)}
							cy={yAt(p.totalCount)}
							r="16"
							fill="transparent"
							class="cursor-pointer"
							role="button"
							tabindex="0"
							aria-label="{longDate(p.completedAt)}: {p.totalCount} insects{p.observations > 1 ? ` (average of ${p.observations} observations)` : ''}"
							on:click={() => (selected = selected === i ? null : i)}
							on:keydown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), (selected = selected === i ? null : i))}
						/>
						{#if p.weather}
							<g transform="translate({xAt(i) - 11} {PAD.top - 36})" fill="none" stroke="var(--primary)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label={$_(`weather.${p.weather}`)}>
								{#if p.weather === 'sunny' || p.weather === 'partly'}
									<g transform={p.weather === 'partly' ? 'translate(-2 -1) scale(0.7)' : ''}>
										<circle cx="11" cy="11" r="4.5" fill="var(--accent)" />
										<path d="M11 1.5v2.5M11 18v2.5M1.5 11H4M18 11h2.5M4.3 4.3l1.8 1.8M15.9 15.9l1.8 1.8M4.3 17.7l1.8-1.8M15.9 6.1l1.8-1.8" />
									</g>
								{/if}
								{#if p.weather !== 'sunny'}
									<path d="M6.5 17.5h10a3.5 3.5 0 0 0 .4-6.97A5 5 0 0 0 7.3 9.6 3.9 3.9 0 0 0 6.5 17.5z" fill="var(--card)" transform={p.weather === 'partly' ? 'translate(2 3)' : p.weather === 'rainy' ? 'translate(0 -3)' : 'translate(0 1)'} />
								{/if}
								{#if p.weather === 'rainy'}
									<path d="M8 17.5l-1 3M12 17.5l-1 3M16 17.5l-1 3" />
								{/if}
							</g>
						{/if}
						{#if i % labelEvery === 0 || i === points.length - 1}
							<text x={xAt(i)} y={H - 12} text-anchor="middle" class="fill-muted-foreground font-mono" font-size="11">{shortDate(p.completedAt)}</text>
						{/if}
					{/each}
				</svg>
				{#if selected !== null && points[selected]}
					{@const sp = points[selected]}
					<div
						class="absolute z-10 -translate-x-1/2 -translate-y-full rounded-lg bg-primary px-3 py-2 text-primary-foreground shadow-lg"
						style="left: {Math.min(85, Math.max(15, (xAt(selected) / W) * 100))}%; top: calc(0.75rem + {(yAt(sp.totalCount) / H) * 100}% * 0.9 - 10px);"
						role="dialog"
						aria-label="Observation details"
					>
						<button class="absolute right-1 top-0 text-sm leading-none opacity-70" aria-label="Close" on:click={() => (selected = null)}>×</button>
						<p class="pr-4 font-mono text-[11px] uppercase tracking-wider opacity-80">{longDate(sp.completedAt)}</p>
						<p class="font-display text-2xl font-black leading-tight">{sp.totalCount} <span class="text-sm font-normal">insect{sp.totalCount === 1 ? '' : 's'}</span></p>
						{#if sp.weather}<p class="text-xs opacity-80">{$_(`weather.${sp.weather}`)}</p>{/if}
						{#if sp.observations > 1}<p class="text-xs opacity-80">Average of {sp.observations} observations</p>{/if}
					</div>
				{/if}
			</div>
			<p class="text-xs text-muted-foreground">Weather icons show conditions during each observation.</p>
		{/if}
	</section>

	<Button href="/observe/{data.spot.slug}" size="lg" class="w-full">Observe this place</Button>
</main>
