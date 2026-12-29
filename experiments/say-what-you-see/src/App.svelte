<script lang="ts">
	import { LANGS, type Lang } from '../data/items';
	import { getPeople, startRun, type Run } from './api';
	import { COPY, LANG_NAMES } from './copy';
	import Play from './Play.svelte';
	import { Recorder } from './recorder';
	import Results from './Results.svelte';
	import Swarm from './Swarm.svelte';

	const params = new URLSearchParams(location.search);
	/** ?test: try it out without being counted or scored. */
	const test = params.has('test');

	function firstLang(): Lang {
		const wanted = [params.get('lang'), ...navigator.languages].map((l) => l?.slice(0, 2));
		return (wanted.find((l) => LANGS.includes(l as Lang)) as Lang) ?? 'en';
	}

	let lang = $state<Lang>(firstLang());
	let screen = $state<'home' | 'consent' | 'play' | 'results'>('home');
	let people = $state<number | null>(null);
	let shown = $state(0);
	let agreed = $state(false);
	let starting = $state(false);
	let problem = $state('');
	let run = $state.raw<Run | null>(null);
	let recorder = $state.raw<Recorder | null>(null);
	const t = $derived(COPY[lang]);

	$effect(() => {
		document.documentElement.lang = lang;
		document.title = `${t.title} · SPAIA`;
	});
	$effect(() => {
		screen;
		scrollTo(0, 0);
	});

	async function loadPeople() {
		const n = await getPeople().catch(() => null);
		people = n;
		if (!n) return;
		if (matchMedia('(prefers-reduced-motion: reduce)').matches) return void (shown = n);
		const from = performance.now();
		const tick = (now: number) => {
			const p = Math.min(1, (now - from) / 1200);
			shown = Math.round(n * (1 - (1 - p) ** 3));
			if (p < 1) requestAnimationFrame(tick);
		};
		requestAnimationFrame(tick);
	}
	loadPeople();

	async function begin() {
		starting = true;
		problem = '';
		try {
			recorder ??= await Recorder.open();
		} catch {
			problem = t.micNo;
			starting = false;
			return;
		}
		try {
			run = await startRun(lang, test);
			screen = 'play';
		} catch {
			problem = t.busy;
			closeMic();
		}
		starting = false;
	}

	function closeMic() {
		recorder?.close();
		recorder = null;
	}
	function leaveConsent() {
		closeMic();
		screen = 'home';
	}
	function home() {
		run = null;
		agreed = false;
		screen = 'home';
		loadPeople();
	}
</script>

{#if screen === 'home'}
	<main class="home">
		{#if people !== null}{#key lang}<Swarm {people} keepClear="h1, .intro, .challenge, .kicker, .hero .small, .count p" />{/key}{/if}
		<div class="top">
			<a class="brand" href="https://spaia.earth" aria-label="SPAIA">SPAIA</a>{#if test}<span class="mono">TEST</span>{/if}
			<div class="langs" role="group" aria-label="Language">
				{#each LANGS as l}
					<button lang={l} aria-pressed={lang === l} onclick={() => (lang = l)}>{LANG_NAMES[l]}</button>
				{/each}
			</div>
		</div>
		<div class="hero">
			<p class="mono kicker">{t.kicker}</p>
			<h1>{t.titleLead}<br /><span>{t.titleAccent}</span></h1>
			<p class="challenge">{t.challenge}</p>
			<p class="intro">{t.intro}</p>
			<button class="btn" onclick={() => (screen = 'consent')}>{t.start} <span aria-hidden="true">→</span></button>
			<p class="small">{t.time}</p>
		</div>
		<div class="count" aria-live="off">
			{#if people}
				<p><strong>{shown.toLocaleString(lang)}</strong> <span>{people === 1 ? t.peopleOne : t.people}</span></p>
				<p class="small">{t.swarm}</p>
			{:else if people === 0}
				<p class="small">{t.first}</p>
			{/if}
		</div>
	</main>
	<section class="why">
		<h2>{t.why}</h2>
		<p>{t.whyText}</p>
		<p><a href="https://spaia.earth">spaia.earth</a> · <a href="https://playstateprojects.com/impressum">Impressum</a></p>
	</section>
{:else if screen === 'consent'}
	<main class="consent">
		<h2>{t.consentTitle}</h2>
		<ul>
			{#each t.consent as line}<li>{line}</li>{/each}
		</ul>
		<label><input type="checkbox" bind:checked={agreed} /> <span>{t.adult}</span></label>
		{#if problem}<p class="problem" role="alert">{problem}</p>{/if}
		<div class="row">
			<button class="btn" disabled={!agreed || starting} onclick={begin}>{t.go}</button>
			<button class="link" onclick={leaveConsent}>{t.back}</button>
		</div>
	</main>
{:else if screen === 'play' && run && recorder}
	<Play {run} {recorder} {t} ondone={() => { closeMic(); screen = 'results'; }} />
{:else if screen === 'results' && run}
	<Results {run} {t} {lang} onhome={home} />
{/if}

<style>
	.home { position: relative; min-height: 100dvh; display: flex; flex-direction: column; justify-content: space-between; gap: 32px; padding: 20px 24px 28px; overflow: hidden; isolation: isolate; }
	/* Text sits above the insects but lets taps through to them. */
	.top, .hero, .count { position: relative; pointer-events: none; }
	.top :global(button), .top .brand, .hero .btn { pointer-events: auto; }
	.top { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
	.langs { display: flex; gap: 2px; background: color-mix(in srgb, var(--deep) 85%, transparent); border-radius: 22px; box-shadow: inset 0 0 0 1.5px var(--line); }
	.langs button { min-height: 44px; padding: 0 14px; border-radius: 22px; font-size: 14px; color: var(--quiet); }
	.langs button[aria-pressed='true'] { background: var(--navy); color: var(--paper); font-weight: 700; }
	.brand { font: 800 29px/1 var(--display); letter-spacing: -0.07em; text-decoration: none; }
	.hero { max-width: 690px; }
	.kicker { margin-bottom: 20px; }
	h1 span { color: var(--green-ink); }
	.challenge { font: 700 clamp(1.15rem, 3vw, 1.65rem)/1.3 var(--display); margin-top: 20px; max-width: 25em; text-shadow: 0 0 12px var(--deep); }
	.intro { font-size: 19px; line-height: 1.5; margin: 10px 0 24px; max-width: 30em; text-shadow: 0 0 12px var(--deep), 0 0 4px var(--deep); }
	h1 { text-shadow: 0 0 24px var(--deep); }
	.hero .btn { min-width: 200px; min-height: 64px; border-radius: 32px; font-size: 19px; }
	.small { font-size: 14px; color: var(--quiet); text-shadow: 0 0 8px var(--deep), 0 0 3px var(--deep); }
	.hero .small { margin-top: 14px; }
	.count { min-height: 74px; }
	.count p:first-child:not(.small) { display: flex; align-items: baseline; gap: 12px; flex-wrap: wrap; }
	.count strong { font: 800 56px/1 var(--display); letter-spacing: -0.02em; font-variant-numeric: tabular-nums; color: var(--green-ink); text-shadow: 0 0 16px var(--deep); }
	.count span { font-size: 17px; text-shadow: 0 0 8px var(--deep); }
	.why { background: var(--navy); color: var(--paper); padding: 48px max(24px, calc((100vw - 1060px) / 2)) 56px; }
	.why h2 { color: var(--mint); }
	.why > * { max-width: 36em; }
	.why p { margin-top: 14px; }
	.consent { max-width: 600px; margin: 0 auto; padding: 48px 24px; }
	.consent ul { padding-left: 20px; margin: 20px 0 28px; display: grid; gap: 12px; }
	.consent li::marker { color: var(--mint); }
	.consent label { display: flex; gap: 14px; align-items: center; padding: 16px; min-height: 60px; border-radius: 16px; background: var(--surface); border: 1px solid var(--line); font-weight: 500; cursor: pointer; }
	.consent input { width: 24px; height: 24px; flex: none; accent-color: var(--mint); }
	.row { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; margin-top: 24px; }
	.problem { margin-top: 18px; color: var(--error-ink); }
	.home::before { content: ""; position: absolute; z-index: -1; inset: 12% -10% 12% 48%; background-image: radial-gradient(circle, #00865f33 1px, transparent 1.5px); background-size: 7px 7px; mask-image: radial-gradient(ellipse at center, black 5%, transparent 68%); pointer-events: none; }
	@media (min-width: 800px) { .home { padding: 32px max(40px, calc((100vw - 1060px) / 2)); min-height: min(860px, 100dvh); } }
	@media (max-width: 460px) { .home { padding: 18px 20px 24px; gap: 24px; } .intro { font-size: 17px; } .langs button { padding: 0 10px; } }
</style>
