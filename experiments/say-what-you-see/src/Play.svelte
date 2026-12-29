<script lang="ts">
	import { onDestroy } from 'svelte';
	import { finishRun, sendAnswer, type Run } from './api';
	import type { Copy } from './copy';
	import { INSECTS, insectSrc } from './insects';
	import type { Recorder } from './recorder';

	let { run, recorder, t, ondone }: { run: Run; recorder: Recorder; t: Copy; ondone: () => void } = $props();

	const MAX_MS = 15_000;
	const QUIET = 0.02;

	let index = $state(0);
	let interlude = $state(false);
	let phase = $state<'idle' | 'starting' | 'recording' | 'saving' | 'got'>('idle');
	let level = $state(0);
	let hint = $state('');
	let stage = $state<'items' | 'finishing' | 'stuck'>('items');
	let take: Blob | null = null;
	let limit = 0;
	let meter = 0;

	const item = $derived(run.items[index]);
	/** Answers on their way, or that need sending again. */
	const outbox = new Map<string, { wav: Blob | null; sent: Promise<boolean> }>();

	// The next photo is ready when they are.
	$effect(() => {
		for (const i of run.items) if (i.kind === 'photo') new Image().src = `/photos/${i.id}.webp`;
	});

	function send(id: string, wav: Blob | null) {
		const attempt = async () => {
			for (let i = 0; i < 3; i++) {
				if (i) await new Promise((r) => setTimeout(r, 1500 * i));
				try {
					await sendAnswer(run, id, wav);
					return true;
				} catch {
					// Try again.
				}
			}
			return false;
		};
		outbox.set(id, { wav, sent: attempt() });
	}

	async function record() {
		hint = '';
		phase = 'starting';
		try {
			await recorder.start();
		} catch {
			hint = t.micNo;
			phase = 'idle';
			return;
		}
		phase = 'recording';
		navigator.vibrate?.(20);
		limit = window.setTimeout(stop, MAX_MS);
		const watch = () => {
			level = recorder.level();
			meter = requestAnimationFrame(watch);
		};
		watch();
	}

	async function stop() {
		if (phase !== 'recording') return;
		phase = 'saving';
		clearTimeout(limit);
		try {
			const { wav, peak } = await recorder.stop();
			if (peak < QUIET) {
				hint = t.quiet;
				phase = 'idle';
			} else {
				take = wav;
				phase = 'got';
			}
		} catch {
			hint = t.noSound;
			phase = 'idle';
		}
		cancelAnimationFrame(meter);
		level = 0;
	}

	function next(wav: Blob | null) {
		send(item.id, wav);
		take = null;
		hint = '';
		phase = 'idle';
		if (index + 1 === run.items.length) return void finish();
		if (item.kind === 'photo' && run.items[index + 1].kind === 'name') interlude = true;
		index++;
	}

	async function finish() {
		stage = 'finishing';
		const sent = await Promise.all([...outbox.values()].map((o) => o.sent));
		try {
			if (!sent.every(Boolean)) throw new Error('unsent');
			await finishRun(run);
			ondone();
		} catch {
			stage = 'stuck';
		}
	}

	async function resend() {
		for (const [id, o] of outbox) if (!(await o.sent)) send(id, o.wav);
		await finish();
	}

	onDestroy(() => {
		clearTimeout(limit);
		cancelAnimationFrame(meter);
	});
</script>

<main>
	<div class="round"><span class="mono">{item.kind === 'photo' ? t.roundPhoto : t.roundName}</span><span class="mono">{Math.min(index + 1, run.items.length)} / {run.items.length}</span></div>
	<!-- Each answer hatches an insect. -->
	<div class="trail" role="img" aria-label="{Math.min(index + 1, run.items.length)} {t.of} {run.items.length}">
		{#each run.items as _, i}
			<span class:now={i === index && stage === 'items'}>
				{#if i < index || stage !== 'items'}<img src={insectSrc(INSECTS[i % INSECTS.length].name)} alt="" />{/if}
			</span>
		{/each}
	</div>

	{#if stage !== 'items'}
		<div class="middle" role="status">
			{#if stage === 'finishing'}
				<div class="buzz">{#each INSECTS.slice(0, 3) as b}<img src={insectSrc(b.name)} alt="" />{/each}</div>
				<h2>{t.working}</h2>
			{:else}
				<h2>{t.upload}</h2>
				<button class="btn" onclick={resend}>{t.retry}</button>
			{/if}
		</div>
	{:else if interlude}
		<div class="middle">
			<h2>{t.halfway}</h2>
			<p>{t.halfwayText}</p>
			<button class="btn" onclick={() => (interlude = false)}>{t.ready}</button>
		</div>
	{:else}
		{#key item.id}
			<div class="card" class:photo={item.kind === 'photo'}>
				{#if item.kind === 'photo'}
					<img src="/photos/{item.id}.webp" alt={t.photoAsk} />
				{:else}
					<p class="mono">{t.nameAsk}</p>
					<p class="word">{item.text}</p>
				{/if}
			</div>
		{/key}
		<div class="ask">
			{#if item.kind === 'photo'}<h2>{t.photoAsk}</h2>{/if}
			<p role="status">{hint || (phase === 'recording' ? t.listening : phase === 'got' ? t.got : item.kind === 'photo' ? t.photoHelp : t.nameHelp)}</p>
		</div>
		<div class="controls">
			{#if phase === 'got'}
				<button class="btn big" onclick={() => next(take)}>{t.next}</button>
				<button class="link" onclick={record}>{t.again}</button>
			{:else}
				<button
					class="mic"
					class:on={phase === 'recording'}
					style:--level={level}
					disabled={phase === 'starting' || phase === 'saving'}
					aria-label={phase === 'recording' ? t.stop : t.rec}
					onclick={phase === 'recording' ? stop : record}
				>
					<span class="dot"></span>
				</button>
				<p class="record-label">{phase === 'recording' ? t.stop : t.rec}</p>
				<button class="link" disabled={phase !== 'idle'} style:visibility={phase === 'idle' ? 'visible' : 'hidden'} onclick={() => next(null)}>
					{item.kind === 'photo' ? t.skip : t.skipName}
				</button>
			{/if}
		</div>
	{/if}
</main>

<style>
	main { height: 100dvh; min-height: 600px; max-width: 560px; margin: 0 auto; padding: 16px 20px 20px; display: flex; flex-direction: column; gap: 16px; }
	.round { display: flex; justify-content: space-between; gap: 8px; align-items: baseline; }
	.round span:last-child { white-space: nowrap; }
	.record-label { font-weight: 700; font-size: 14px; color: var(--navy); }
	.trail { display: flex; justify-content: space-between; gap: 4px; }
	.trail span { flex: 1; max-width: 36px; aspect-ratio: 1; display: grid; place-items: center; }
	.trail span::before { content: ''; grid-area: 1/1; width: 8px; height: 8px; border-radius: 50%; background: var(--line); }
	.trail span.now::before { background: var(--mint); transform: scale(1.4); }
	.trail span:has(img)::before { display: none; }
	.trail img { width: 100%; animation: hatch 0.5s cubic-bezier(0.3, 1.8, 0.5, 1); }
	.card { flex: 1; min-height: 0; border-radius: 28px; overflow: hidden; background: var(--surface); border: 1px solid var(--line); color: var(--navy); display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 24px; text-align: center; animation: deal 0.35s ease-out; }
	.card .mono { color: #5b6b8f; }
	.card.photo { padding: 0; background: var(--navy); }
	.card img { width: 100%; height: 100%; object-fit: cover; }
	.word { font: 800 clamp(2rem, 10vw, 3.25rem) / 1.15 var(--display); letter-spacing: -0.02em; overflow-wrap: anywhere; hyphens: auto; }
	.ask { text-align: center; min-height: 82px; }
	.ask p { color: var(--quiet); }
	.controls { display: flex; flex-direction: column; align-items: center; gap: 8px; min-height: 170px; justify-content: flex-end; }
	.big { width: 100%; min-height: 64px; border-radius: 32px; font-size: 19px; margin-bottom: 16px; }
	.mic { position: relative; width: 88px; height: 88px; border-radius: 50%; background: var(--surface); border: 1px solid var(--line); display: grid; place-items: center; }
	.mic::before { content: ''; position: absolute; inset: 0; border-radius: 50%; background: var(--red); opacity: 0; transform: scale(calc(1 + var(--level) * 0.7)); transition: transform 0.08s linear; }
	.mic.on::before { opacity: 0.4; }
	.dot { position: relative; width: 60px; height: 60px; border-radius: 50%; background: #d63d20; transition: border-radius 0.2s, transform 0.2s; }
	.mic.on .dot { border-radius: 12px; transform: scale(0.55); }
	.mic:disabled { opacity: 0.6; }
	.middle { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 16px; }
	.middle p { color: var(--quiet); max-width: 26em; }
	.buzz { display: flex; gap: 10px; }
	.buzz img { width: 72px; animation: buzz 0.9s ease-in-out infinite alternate; }
	.buzz img:nth-child(2) { animation-delay: -0.3s; }
	.buzz img:nth-child(3) { animation-delay: -0.6s; }
	@keyframes hatch { from { transform: scale(0) rotate(-90deg); } }
	@keyframes deal { from { transform: translateX(40px); opacity: 0; } }
	@keyframes buzz { from { transform: translateY(6px) rotate(-8deg); } to { transform: translateY(-6px) rotate(8deg); } }
</style>
