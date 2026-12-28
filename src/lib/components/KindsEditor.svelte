<script lang="ts">
	import { _, locale } from 'svelte-i18n';
	import { sessionStore, type Kind, type SessionState, type Tap } from '$lib/stores/session';
	import { persistLocal } from '$lib/session/sync';
	import { kindsIn, moveToKind, nameKind, needsCheck, sortIntoKinds, tapsOf } from '$lib/session/kinds';
	import { isItalicRank } from '$lib/voice/count';
	import { insectImage } from '$lib/insectImage';
	import type { InsectType } from '$lib/types';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Spinner } from '$lib/components/ui/spinner';
	import * as Drawer from '$lib/components/ui/drawer';
	import CheckIcon from 'phosphor-svelte/lib/Check';

	/**
	 * Sorts one group's animals into kinds after the count — a hoverfly and a
	 * fruit fly are two kinds of fly — and settles each kind's name: confirm the
	 * one said aloud, or type a name or description to look one up. Every
	 * change applies at once and is saved like a tap.
	 */
	let {
		open = $bindable(false),
		group,
		insectTypes
	}: {
		open?: boolean;
		/** The count group being sorted, e.g. 'Flies'. */
		group: string | null;
		insectTypes: InsectType[];
	} = $props();

	type NameOption = { group: string; taxon: NonNullable<Kind['taxon']> };

	/** One line in a kind: a thing said aloud (all its animals move together), or the button taps (they move one at a time). */
	interface Row {
		key: string;
		said: string | null;
		count: number;
		vague: boolean;
		from: string;
		to: string;
		/** Which animals "move" takes. */
		moves: string[];
	}

	const view = $derived(sortIntoKinds($sessionStore, insectTypes));
	const kinds = $derived(group ? kindsIn(view, group) : []);
	const counted = $derived(group ? view.taps.filter((t) => t.name === group).length : 0);

	function rowsOf(taps: Tap[]): Row[] {
		const rows = new Map<string, Row>();
		const buttons = taps.filter((t) => !t.voice);
		for (const t of taps) {
			if (!t.voice) continue;
			const key = `${t.voice.utteranceId}:${t.voice.sighting}`;
			const row = rows.get(key);
			if (row) {
				row.count++;
				row.moves.push(t.id);
			} else {
				rows.set(key, {
					key,
					said: t.voice.said ?? t.voice.taxon?.name ?? null,
					count: 1,
					vague: t.voice.vague,
					from: t.tappedAt,
					to: t.tappedAt,
					moves: [t.id]
				});
			}
		}
		const out = [...rows.values()];
		if (buttons.length) {
			out.push({
				key: 'buttons',
				said: null,
				count: buttons.length,
				vague: false,
				from: buttons[0].tappedAt,
				to: buttons[buttons.length - 1].tappedAt,
				moves: [buttons[buttons.length - 1].id]
			});
		}
		return out.sort((a, b) => a.from.localeCompare(b.from));
	}

	const time = (iso: string) => new Date(iso).toLocaleTimeString($locale ?? undefined, { hour: '2-digit', minute: '2-digit' });

	const nameOf = (k: Kind) => k.taxon?.name ?? k.description ?? $_('cards.kinds.unnamed');

	function apply(change: (s: SessionState) => SessionState) {
		sessionStore.update(change);
		persistLocal();
	}

	function move(row: Row, to: string) {
		if (to) apply((s) => moveToKind(s, insectTypes, row.moves, to));
	}

	// Naming one kind at a time, in place.
	let naming = $state<string | null>(null);
	let text = $state('');
	let looking = $state(false);
	let options = $state<NameOption[] | null>(null);
	let failed = $state(false);
	let moved = $state<string | null>(null);

	function startNaming(k: Kind) {
		naming = k.id;
		text = k.description ?? '';
		options = null;
		failed = false;
	}

	function stopNaming() {
		naming = null;
		options = null;
	}

	async function lookUp(e: SubmitEvent) {
		e.preventDefault();
		const { sessionId, writeToken } = $sessionStore;
		if (!text.trim() || !sessionId || !writeToken || looking) return;
		looking = true;
		failed = false;
		options = null;
		try {
			const res = await fetch(`/api/sessions/${sessionId}/names`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'x-write-token': writeToken },
				body: JSON.stringify({ text: text.trim() })
			});
			if (!res.ok) throw new Error(`HTTP ${res.status}`);
			options = ((await res.json()) as { options: NameOption[] }).options;
		} catch {
			failed = true;
		} finally {
			looking = false;
		}
	}

	function pick(k: Kind, o: NameOption) {
		apply((s) => nameKind(s, insectTypes, k.id, { taxon: o.taxon, group: o.group, description: text }));
		moved = o.group !== k.group ? o.group : null;
		stopNaming();
	}

	function leaveUnnamed(k: Kind) {
		apply((s) => nameKind(s, insectTypes, k.id, { taxon: null, description: text }));
		stopNaming();
	}

	function confirm(k: Kind) {
		apply((s) => nameKind(s, insectTypes, k.id));
	}

	$effect(() => {
		if (!open) {
			stopNaming();
			moved = null;
		}
	});

	// Everything moved to other groups: nothing left to sort here.
	$effect(() => {
		if (open && group && !counted) open = false;
	});
</script>

<Drawer.Root bind:open>
	<Drawer.Content>
		{#if group}
			<Drawer.Header>
				<Drawer.Title class="flex items-center gap-2 text-lg font-medium">
					<img src={insectImage(group)} alt="" class="size-7" />
					{$_(`insect.${group}`)}
				</Drawer.Title>
				<Drawer.Description>
					{$_('cards.kinds.summary', { values: { count: counted, kinds: kinds.length } })}
				</Drawer.Description>
			</Drawer.Header>

			<div class="flex flex-col gap-3 overflow-y-auto px-4 pb-2">
				<p class="text-xs text-muted-foreground">{$_('cards.kinds.sortHelp')}</p>
				{#if moved}
					<p class="rounded-lg bg-accent px-3 py-2 text-xs text-accent-foreground" aria-live="polite">
						{$_('cards.kinds.moved', { values: { group: $_(`insect.${moved}`) } })}
					</p>
				{/if}

				{#each kinds as kind, i (kind.id)}
					{@const taps = tapsOf(view, kind.id)}
					{@const check = needsCheck(view, kind)}
					<section
						class="flex flex-col gap-2.5 rounded-xl border p-3 {check ? 'border-amber-500 bg-amber-500/5' : 'border-border'}"
						aria-label={$_('cards.kinds.kindN', { values: { n: i + 1 } })}
					>
						<div class="flex items-start gap-2.5">
							<span
								class="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-xs font-semibold tabular-nums text-primary"
								aria-hidden="true"
							>
								{i + 1}
							</span>
							<div class="min-w-0 flex-1">
								<p class="text-sm font-medium leading-snug text-foreground">
									<span class:italic={!!kind.taxon && isItalicRank(kind.taxon.rank)}>{nameOf(kind)}</span>
									{#if kind.taxon}
										<span class="font-normal text-muted-foreground">· {$_(`cards.kinds.rank.${kind.taxon.rank}`, { default: kind.taxon.rank })}</span>
									{/if}
								</p>
								{#if kind.taxon && kind.description}
									<p class="text-xs text-muted-foreground">“{kind.description}”</p>
								{/if}
								{#if kind.checked}
									<p class="mt-0.5 flex items-center gap-1 text-xs text-primary">
										<CheckIcon class="size-3.5" weight="bold" />
										{kind.taxon ? $_('cards.kinds.confirmed') : $_('cards.kinds.leftUnnamed')}
									</p>
								{:else if check}
									<p class="mt-0.5 text-xs font-medium text-amber-700 dark:text-amber-400">{$_('cards.kinds.checkName')}</p>
								{/if}
							</div>
							<span class="shrink-0 font-display text-base font-extrabold tabular-nums text-foreground">{taps.length}</span>
						</div>

						{#if naming === kind.id}
							<form class="flex flex-col gap-2 rounded-lg bg-muted p-2.5" onsubmit={lookUp}>
								<label for="kind-name-{kind.id}" class="text-xs font-medium text-foreground">{$_('cards.kinds.name.label')}</label>
								<div class="flex gap-2">
									<Input
										id="kind-name-{kind.id}"
										class="bg-background text-sm"
										maxlength={200}
										placeholder={$_('cards.kinds.name.placeholder')}
										bind:value={text}
									/>
									<Button type="submit" size="sm" disabled={!text.trim() || looking}>
										{#if looking}<Spinner size="sm" />{/if}
										{$_('cards.kinds.name.lookUp')}
									</Button>
								</div>
								{#if failed}
									<p class="text-xs text-destructive">{$_('cards.kinds.name.failed')}</p>
								{:else if options && !options.length}
									<p class="text-xs text-muted-foreground">{$_('cards.kinds.name.none')}</p>
								{:else if options}
									<p class="text-xs text-muted-foreground">{$_('cards.kinds.name.pick')}</p>
									<ul class="flex flex-col gap-1">
										{#each options as o (o.taxon.key)}
											<li>
												<button
													type="button"
													class="flex w-full items-center gap-2 rounded-lg border border-border bg-background px-2.5 py-2 text-left text-sm"
													onclick={() => pick(kind, o)}
												>
													<span class="min-w-0 flex-1">
														<span class:italic={isItalicRank(o.taxon.rank)}>{o.taxon.name}</span>
														<span class="text-muted-foreground">· {$_(`cards.kinds.rank.${o.taxon.rank}`, { default: o.taxon.rank })}</span>
													</span>
													{#if o.group !== kind.group}
														<span class="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
															<img src={insectImage(o.group)} alt="" class="size-4" />
															{$_(`insect.${o.group}`)}
														</span>
													{/if}
												</button>
											</li>
										{/each}
									</ul>
								{/if}
								<div class="flex flex-wrap justify-end gap-1">
									<Button variant="ghost" size="sm" onclick={() => leaveUnnamed(kind)}>{$_('cards.kinds.name.unknown')}</Button>
									<Button variant="ghost" size="sm" onclick={stopNaming}>{$_('cards.kinds.name.cancel')}</Button>
								</div>
							</form>
						{:else if kind.checked}
							<Button variant="ghost" size="sm" class="self-start text-muted-foreground" onclick={() => startNaming(kind)}>
								{$_('cards.kinds.change')}
							</Button>
						{:else if kind.taxon}
							<div class="flex gap-2">
								<Button variant="outline" size="sm" onclick={() => confirm(kind)}>
									<CheckIcon class="size-4" weight="bold" />
									{$_('cards.kinds.confirm')}
								</Button>
								<Button variant="ghost" size="sm" onclick={() => startNaming(kind)}>{$_('cards.kinds.change')}</Button>
							</div>
						{:else}
							<Button variant="outline" size="sm" class="self-start" onclick={() => startNaming(kind)}>
								{$_('cards.kinds.nameIt')}
							</Button>
						{/if}

						<ul class="flex flex-col divide-y divide-border border-t border-border">
							{#each rowsOf(taps) as row (row.key)}
								{@const canSplit = taps.length > row.moves.length}
								<li class="flex items-center gap-2 py-2 last:pb-0">
									<span class="shrink-0 font-mono text-[11px] tracking-[0.02em] tabular-nums text-muted-foreground">
										{time(row.from)}{#if time(row.to) !== time(row.from)}–{time(row.to)}{/if}
									</span>
									<span class="min-w-0 flex-1 truncate text-sm text-foreground">
										{#if row.said}
											“{row.said}”
										{:else}
											<span class="text-muted-foreground">{$_('cards.kinds.tapped')}</span>
										{/if}
										{#if row.vague}
											<span class="text-muted-foreground">· {$_('observe.voice.many')}</span>
										{:else if row.count > 1}
											<span class="tabular-nums text-muted-foreground">· {row.count}×</span>
										{/if}
									</span>
									{#if kinds.length > 1 || canSplit}
										<select
											class="h-8 max-w-28 shrink-0 rounded-md border border-border bg-background px-1.5 text-xs text-foreground"
											aria-label={row.said
												? $_('cards.kinds.moveSaid', { values: { said: row.said } })
												: $_('cards.kinds.moveTapped')}
											onchange={(e) => {
												move(row, e.currentTarget.value);
												e.currentTarget.value = '';
											}}
										>
											<option value="" selected disabled>{row.said ? $_('cards.kinds.move') : $_('cards.kinds.moveOne')}</option>
											{#each kinds as other, j (other.id)}
												{#if other.id !== kind.id}
													<option value={other.id}>{$_('cards.kinds.toKind', { values: { n: j + 1, name: nameOf(other) } })}</option>
												{/if}
											{/each}
											{#if canSplit}
												<option value="new">{$_('cards.kinds.toNew')}</option>
											{/if}
										</select>
									{/if}
								</li>
							{/each}
						</ul>
					</section>
				{/each}
			</div>

			<Drawer.Footer>
				<Button class="w-full" onclick={() => (open = false)}>{$_('cards.kinds.done')}</Button>
			</Drawer.Footer>
		{/if}
	</Drawer.Content>
</Drawer.Root>
