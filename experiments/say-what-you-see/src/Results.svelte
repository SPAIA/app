<script lang="ts">
	import type { Lang } from '../data/items';
	import { deleteRun, getResult, sendVerdict, type Result, type ResultItem, type Run } from './api';
	import type { Copy } from './copy';
	import { insectFor, insectSrc } from './insects';
	import { drawCard, share } from './share';

	let { run, t, lang, onhome }: { run: Run; t: Copy; lang: Lang; onhome: () => void } = $props();

	let result = $state<Result | null>(null);
	let failed = $state(false);
	let note = $state('');
	let sure = $state(false);
	let deleted = $state(false);

	async function load() {
		failed = false;
		for (let i = 0; i < 20; i++) {
			try {
				const r = await getResult(run);
				if (i === 19 || !r.items.some((x) => x.state === 'pending')) return void (result = r);
			} catch {
				if (i === 19) return void (failed = true);
			}
			await new Promise((done) => setTimeout(done, 1500));
		}
	}
	load();

	const names = $derived(result?.items.filter((i) => i.kind === 'name') ?? []);
	const photos = $derived(result?.items.filter((i) => i.kind === 'photo') ?? []);
	const score = $derived(names.filter((n) => n.verdict === 'kept').length);
	/** The name whose transcript looks least like it, if any is off. */
	const worst = $derived(
		names
			.filter((n) => n.transcript && n.likeness !== null && n.likeness < 0.8)
			.sort((a, b) => a.likeness! - b.likeness!)
			.at(0)
	);

	const isLatin = (rank: string) => ['genus', 'species', 'subspecies'].includes(rank);

	async function answer(i: ResultItem, ok: boolean) {
		i.selfOk = ok;
		await sendVerdict(run, i.id, ok).catch(() => (i.selfOk = null));
	}

	async function shareIt() {
		note = '';
		const image = await drawCard({
			title: t.title,
			number: result!.number,
			youAre: t.youAre,
			score,
			understood: t.understood,
			mishearing: worst ? { label: t.best, read: worst.text!, heard: worst.transcript! } : null
		});
		if ((await share(image, t.shareText(score), `${location.origin}/?lang=${lang}`)) === 'saved') note = t.saved;
	}

	async function remove() {
		try {
			await deleteRun(run);
			deleted = true;
		} catch {
			note = t.upload;
		}
	}
</script>

{#snippet noted(i: ResultItem)}
	{#if i.state === 'skipped'}
		<p class="quiet">{t.skipped}</p>
	{:else if i.state !== 'done'}
		<p class="quiet">{t.failed}</p>
	{:else}
		<dl>
			<dt>{t.heard}</dt>
			<dd>{i.transcript ? `“${i.transcript}”` : t.nothing}</dd>
			<dt>{t.noted}</dt>
			<dd>{#if i.heard}<span class:latin={isLatin(i.heard.rank)}>{i.heard.name}</span>{#if i.heard.common}{' '}({i.heard.common}){/if}{:else}{t.nothing}{/if}</dd>
			{#if i.heard?.confidence}
				<dt>{t.confidence}</dt>
				<dd>{t.confidenceLevel[i.heard.confidence]}</dd>
			{/if}
		</dl>
	{/if}
{/snippet}

<main>
	{#if deleted}
		<div class="wait"><h2>{t.deleted}</h2><button class="btn" onclick={onhome}>{t.home}</button></div>
	{:else if failed}
		<div class="wait"><h2>{t.upload}</h2><button class="btn" onclick={load}>{t.retry}</button></div>
	{:else if !result}
		<div class="wait" role="status"><h2>{t.working}</h2></div>
	{:else}
		<header>
			<img class="me" src={insectSrc(insectFor(result.number ?? 1).name)} alt="" />
			<h2>{result.number ? `${t.youAre} ${result.number.toLocaleString(lang)}` : t.thanks}</h2>
			<p class="score">{score}<span>/5</span></p>
			<p>{t.understood}</p>
		</header>
		{#if worst}
			<section class="worst">
				<p class="quiet">{t.best}</p>
				<p>{t.bestSaid} <b class:latin={worst.text === worst.truth.name}>{worst.text}</b>. {t.bestHeard}:</p>
				<p class="quote">“{worst.transcript}”</p>
			</section>
		{/if}
		<button class="btn wide" onclick={shareIt}>{t.share}</button>
		{#if note}<p class="quiet" role="status">{note}</p>{/if}

		<h2>{t.photosTitle}</h2>
		<p class="quiet">{t.confidenceHelp}</p>
		<ul>
			{#each photos as i (i.id)}
				<li class="seen">
					<img src="/photos/{i.id}.webp" alt="" />
					<div>
						<p>{t.was} <b>{i.truth.common}</b> <span class="latin quiet">{i.truth.name}</span></p>
						{@render noted(i)}
						{#if i.state === 'done'}
							<div class="vote" role="group" aria-label={t.catch}>
								<span>{t.catch}</span>
								<button aria-pressed={i.selfOk === true} onclick={() => answer(i, true)}>{t.yes}</button>
								<button aria-pressed={i.selfOk === false} onclick={() => answer(i, false)}>{t.no}</button>
							</div>
						{/if}
					</div>
				</li>
			{/each}
		</ul>

		<h2>{t.namesTitle}</h2>
		<ul>
			{#each names as i (i.id)}
				<li>
					<p class="head">
						<b class:latin={i.text === i.truth.name}>{i.text}</b>
						{#if i.verdict}<span class="tag {i.verdict}">{t.verdict[i.verdict]}</span>{/if}
					</p>
					{@render noted(i)}
				</li>
			{/each}
		</ul>

		<footer>
			<p>{t.code}: <code>{run.id.slice(0, 8)}</code></p>
			{#if sure}
				<p role="alert">{t.delSure}</p>
				<button class="btn ghost" onclick={remove}>{t.del}</button>
				<button class="link" onclick={() => (sure = false)}>{t.back}</button>
			{:else}
				<button class="link" onclick={() => (sure = true)}>{t.del}</button>
				<button class="link" onclick={onhome}>{t.home}</button>
			{/if}
			<p class="credits">
				{t.credits}: {#each photos as i, n}{n ? '; ' : ''}<a href={i.credit!.url}>{i.truth.name}</a> {i.credit!.text}{/each}
			</p>
		</footer>
	{/if}
</main>

<style>
	main { max-width: 600px; margin: 0 auto; padding: 32px 20px 56px; display: grid; gap: 20px; }
	.wait { min-height: 70dvh; display: grid; place-content: center; justify-items: center; text-align: center; gap: 20px; }
	header { text-align: center; background: var(--surface); border: 1px solid var(--line); border-radius: 24px; padding: 24px 16px 30px; }
	.me { width: 150px; animation: arrive 0.9s cubic-bezier(0.3, 1.5, 0.5, 1); }
	.score { font: 800 112px/1.12 var(--display); letter-spacing: -0.02em; color: var(--green-ink); font-variant-numeric: tabular-nums; }
	.score span { font-size: 48px; color: var(--quiet); }
	.worst { background: var(--navy); color: var(--paper); border-radius: 24px; padding: 22px; text-align: center; }
	.worst .quiet { color: #b7c8e9; }
	.quote { font: 800 26px/1.25 var(--display); color: var(--mint); margin-top: 8px; overflow-wrap: anywhere; }
	.quiet { color: var(--quiet); }
	.wide { width: 100%; min-height: 64px; border-radius: 32px; font-size: 19px; }
	main > h2 { margin-top: 20px; }
	ul { list-style: none; padding: 0; display: grid; gap: 12px; }
	li { background: var(--surface); border: 1px solid var(--line); border-radius: 20px; padding: 18px; }
	.seen { display: grid; grid-template-columns: 104px 1fr; gap: 16px; }
	.seen img { width: 104px; height: 104px; object-fit: cover; border-radius: 12px; }
	.head { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
	.tag { font-size: 13px; font-weight: 700; padding: 5px 12px; border-radius: 14px; background: var(--line); text-align: center; }
	.tag.kept { background: var(--mint); color: var(--navy); }
	.tag.broader, .tag.narrower { background: var(--amber); color: var(--navy); }
	.tag.wrong { background: var(--red); color: #2a0d06; }
	dl { display: grid; grid-template-columns: auto 1fr; gap: 2px 12px; margin-top: 8px; font-size: 15px; }
	dt { color: var(--quiet); }
	dd { margin: 0; overflow-wrap: anywhere; }
	.vote { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 12px; font-size: 14px; }
	.vote button { min-height: 44px; min-width: 56px; padding: 0 14px; border-radius: 22px; box-shadow: inset 0 0 0 1.5px #5372b8; font-weight: 700; }
	.vote button[aria-pressed='true'] { background: var(--navy); color: var(--paper); }
	footer { margin-top: 20px; display: grid; gap: 8px; justify-items: center; text-align: center; font-size: 14px; }
	code { font: 400 14px var(--mono); }
	.credits { margin-top: 16px; font-size: 12px; color: var(--quiet); }
	@keyframes arrive { from { transform: translateY(-120px) rotate(-200deg) scale(0.2); opacity: 0; } }
	@media (max-width: 420px) { .seen { grid-template-columns: 1fr; } .seen img { width: 100%; height: 150px; } }
</style>
