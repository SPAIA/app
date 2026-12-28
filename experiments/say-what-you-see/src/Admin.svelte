<script lang="ts">
	// Listening and scoring. Photo answers need someone to write down what was
	// said; every version of the software is then scored against that. The
	// names people read are scored without help.
	import type { Verdict } from '../worker/score';
	import type { Tally } from '../worker/report';

	interface Row {
		id: string;
		item: string;
		kind: 'photo' | 'name';
		lang: string;
		skipped: boolean;
		hasAudio: boolean;
		selfOk: number | null;
		truth: string;
		refText: string | null;
		reference: { name: string; rank: string } | null;
		results: { variant: string; transcript: string | null; taxon: { name: string; rank: string } | null; error: string | null; verdict: Verdict | null }[];
	}
	interface Data {
		runs: { lang: string; started: number; finished: number }[];
		variants: { id: string; label: string }[];
		reports: Record<string, { rows: { variant: string; listed: Tally; unlisted: Tally; photo: Tally }[]; compared: number; waiting: number }>;
		answers: Row[];
	}

	let key = $state(sessionStorage.getItem('admin-key') ?? '');
	let test = $state(new URLSearchParams(location.search).has('test'));
	let show = $state<'todo' | 'photo' | 'name'>('todo');
	let data = $state<Data | null>(null);
	let problem = $state('');
	let progress = $state('');
	let lang = $state('all');
	const table = $derived(data?.reports[lang]);
	let audio = $state<Record<string, string>>({});
	let draft = $state<Record<string, { text: string; taxon: string }>>({});

	const get = (path: string, init: RequestInit = {}) => fetch(`/api/admin/${path}`, { ...init, headers: { 'x-admin-key': key } });

	async function load() {
		problem = '';
		const res = await get(`data${test ? '?test' : ''}`);
		if (!res.ok) {
			data = null;
			problem = res.status === 401 ? 'Wrong key.' : `Couldn't load the answers (HTTP ${res.status}).`;
			return;
		}
		sessionStorage.setItem('admin-key', key);
		data = (await res.json()) as Data;
		for (const a of data.answers) draft[a.id] ??= { text: a.refText ?? '', taxon: '' };
	}
	if (key) load();

	async function listen(id: string) {
		const res = await get(`audio/${id}`);
		if (!res.ok) return void (problem = 'That recording has been deleted.');
		audio[id] = URL.createObjectURL(await res.blob());
	}

	async function save(id: string, nothing = false) {
		problem = '';
		const res = await get(`reference/${id}`, { method: 'POST', body: JSON.stringify({ ...draft[id], nothing }) });
		if (!res.ok) return void (problem = ((await res.json()) as { error: string }).error);
		await load();
	}

	async function compare() {
		problem = '';
		let after: string | null = '';
		let ran = 0;
		let failed = 0;
		while (after !== null) {
			progress = `Running… ${ran} done`;
			const res = await get('compare', { method: 'POST', body: JSON.stringify({ after, test }) });
			if (!res.ok) {
				problem = `Stopped: HTTP ${res.status}. Run it again to carry on.`;
				break;
			}
			const step = (await res.json()) as { next: string | null; ran: number; failed: number };
			after = step.next;
			ran += step.ran;
			failed += step.failed;
		}
		progress = `${ran} new results${failed ? `, ${failed} failed. Run it again to retry those.` : ''}`;
		await load();
	}

	const rows = $derived(
		data?.answers.filter((a) => !a.skipped && (show === 'todo' ? a.kind === 'photo' && a.refText === null && a.hasAudio : a.kind === show)) ?? []
	);
	const label = (id: string) => data?.variants.find((v) => v.id === id)?.label ?? id;
	const SLICES = [
		['listed', 'Names on the Berlin list'],
		['unlisted', 'Names not on it'],
		['photo', 'Photo answers']
	] as const;
</script>

<main>
	<h2>Say what you see: scoring</h2>
	<form onsubmit={(e) => { e.preventDefault(); load(); }}>
		<label>Admin key <input type="password" bind:value={key} autocomplete="current-password" /></label>
		<label><input type="checkbox" bind:checked={test} onchange={load} /> Test runs</label>
		<button class="btn ghost">Load</button>
	</form>
	{#if problem}<p class="problem" role="alert">{problem}</p>{/if}

	{#if data}
		<p>
			{data.runs.map((r) => `${r.lang.toUpperCase()}: ${r.finished} finished of ${r.started} started`).join(' · ') || 'No runs yet.'}
		</p>

		<h3>Which version keeps the names?</h3>
		<p class="quiet">
			Each cell: kept / total, then broader · too exact · wrong · missing. {table?.compared} recordings compared, {table?.waiting} waiting for a comparison run.
			Photo answers count once you've written down what was said.
		</p>
		<p class="tabs">
			{#each ['all', 'en', 'de', 'nl'] as l}<button aria-pressed={lang === l} onclick={() => (lang = l)}>{l === 'all' ? 'All languages' : l.toUpperCase()}</button>{/each}
		</p>
		{#if lang !== 'en'}<p class="quiet">Nova-3 only takes a vocabulary in English, so those two versions show under EN.</p>{/if}
		<div class="scroll">
			<table>
				<thead><tr><th>Version</th>{#each SLICES as [, name]}<th>{name}</th>{/each}</tr></thead>
				<tbody>
					{#each table?.rows ?? [] as r}
						<tr>
							<th>{label(r.variant)}</th>
							{#each SLICES as [slice]}
								{@const c = r[slice]}
								<td>{#if c.total}<b>{c.kept}/{c.total}</b> <span class="quiet">{c.broader} · {c.narrower} · {c.wrong} · {c.missing}</span>{:else}–{/if}</td>
							{/each}
						</tr>
					{/each}
				</tbody>
			</table>
		</div>
		<p><button class="btn ghost" disabled={progress.startsWith('Running')} onclick={compare}>Run comparisons</button> <span class="quiet" role="status">{progress}</span></p>

		<h3>Recordings</h3>
		<p class="tabs">
			{#each [['todo', 'To listen to'], ['photo', 'Photos'], ['name', 'Names read']] as const as [id, name]}
				<button aria-pressed={show === id} onclick={() => (show = id)}>{name}</button>
			{/each}
		</p>
		{#each rows as a (a.id)}
			<article>
				<div class="top">
					<!-- The photo would lead the listener too. -->
					{#if a.kind === 'photo' && a.refText !== null}<img src="/photos/{a.item}.webp" alt="" />{/if}
					<div>
						<p><span class="mono">{a.lang}</span> {#if a.kind === 'photo' && a.refText === null}Photo answer. You'll see the photo once you've saved what they said.{:else}{a.kind === 'photo' ? 'Photo of' : 'Read'} <i>{a.truth}</i>{#if a.selfOk !== null}. They said the software {a.selfOk ? 'got it' : 'missed it'}{/if}{/if}</p>
						{#if audio[a.id]}<!-- svelte-ignore a11y_media_has_caption --><audio controls autoplay src={audio[a.id]}></audio>
						{:else if a.hasAudio}<button class="btn ghost" onclick={() => listen(a.id)}>Listen</button>{:else}<p class="quiet">Recording deleted</p>{/if}
					</div>
				</div>
				{#if a.kind === 'photo'}
					<form onsubmit={(e) => { e.preventDefault(); save(a.id); }}>
						<label>What they said <input bind:value={draft[a.id].text} required /></label>
						<label>Scientific name, if the software reads that wrong <input bind:value={draft[a.id].taxon} /></label>
						<button class="btn ghost">Save</button>
						<button type="button" class="link" onclick={() => save(a.id, true)}>Names no animal</button>
					</form>
					{#if a.refText !== null}<p>Those words mean: <b>{a.reference ? `${a.reference.name} (${a.reference.rank})` : 'no animal'}</b></p>{/if}
				{/if}
				<!-- Hidden until it's scored, so the software's answer doesn't lead the listener. -->
				{#if a.kind === 'name' || a.refText !== null}
					<details>
						<summary>What the software made of it</summary>
						<ul>
							{#each a.results as r}
								<li><span class="quiet">{label(r.variant)}:</span> {r.error ? `failed: ${r.error}` : `“${r.transcript}” → ${r.taxon?.name ?? 'nothing'}`} {#if r.verdict}<b>{r.verdict}</b>{/if}</li>
							{/each}
						</ul>
					</details>
				{/if}
			</article>
		{:else}
			<p class="quiet">Nothing here.</p>
		{/each}
	{/if}
</main>

<style>
	main { max-width: 1000px; margin: 0 auto; padding: 32px 20px; display: grid; gap: 18px; }
	main > * { min-width: 0; }
	form { display: flex; flex-wrap: wrap; gap: 14px; align-items: end; }
	label { display: grid; gap: 4px; font-size: 13px; color: var(--quiet); }
	label:has([type='checkbox']) { display: flex; align-items: center; min-height: 44px; }
	input:not([type='checkbox']) { min-height: 44px; min-width: 240px; padding: 0 12px; border-radius: 10px; border: 1.5px solid var(--line); background: var(--deep); color: var(--ink); font: inherit; font-size: 16px; }
	.btn { min-height: 44px; font-size: 14.5px; padding: 0 20px; }
	.quiet { color: var(--quiet); }
	.problem { color: var(--amber); }
	.scroll { overflow-x: auto; }
	table { border-collapse: collapse; width: 100%; font-size: 14px; font-variant-numeric: tabular-nums; }
	th, td { text-align: left; padding: 10px 14px 10px 0; border-bottom: 1px solid var(--line); vertical-align: top; }
	tbody th { font-weight: 500; }
	.tabs { display: flex; gap: 6px; }
	.tabs button { min-height: 44px; padding: 0 16px; border-radius: 22px; }
	.tabs button[aria-pressed='true'] { background: var(--ink); color: var(--navy); font-weight: 700; }
	article { background: var(--navy); border-radius: 18px; padding: 18px; display: grid; gap: 14px; }
	.top { display: flex; gap: 16px; }
	.top div { display: grid; gap: 10px; align-content: start; justify-items: start; }
	.top img { width: 110px; height: 110px; object-fit: cover; border-radius: 12px; }
	details li { margin: 6px 0; overflow-wrap: anywhere; }
	summary { cursor: pointer; min-height: 32px; }
</style>
