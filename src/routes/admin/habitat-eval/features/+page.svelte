<script lang="ts">
	import { enhance } from '$app/forms';
	import type { ActionData, PageData } from './$types';
	import * as Card from '$lib/components/ui/card';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { Textarea } from '$lib/components/ui/textarea';
	import { Label } from '$lib/components/ui/label';
	import { Checkbox } from '$lib/components/ui/checkbox';
	import { Badge } from '$lib/components/ui/badge';
	import { formatConditionList } from '$lib/habitatEval';

	let { data, form }: { data: PageData; form: ActionData } = $props();

	const nextSortOrder = $derived(Math.max(0, ...data.features.map((f) => f.sort_order)) + 10);
	const keepValues = () => async ({ update }: { update: (o?: { reset?: boolean }) => Promise<void> }) =>
		update({ reset: false });
</script>

<svelte:head>
	<title>Features · Habitat eval</title>
</svelte:head>

<div class="mx-auto flex max-w-3xl flex-col gap-6 p-6">
	<div class="flex flex-col gap-1">
		<a href="/admin/habitat-eval" class="text-sm text-muted-foreground">← Habitat eval</a>
		<h1 class="text-2xl font-semibold">Feature list</h1>
		<p class="text-sm text-muted-foreground">
			IDs are permanent once created. Changing a definition bumps its revision and puts every photo and pair labelled
			under the old one back in your queue; changing the label, group or order doesn't. Deactivate a feature instead of
			deleting it.
		</p>
		<p class="text-sm text-muted-foreground">
			Conditions are the visible states a present feature can be in, one per line as
			<span class="font-mono text-[13px]">id: Label</span>. “Unclear” is always offered on top. Editing them keeps your
			presence labels; only photos whose condition was removed from the list go back in the queue. Don't reuse an id for
			a different meaning — add a new id instead.
		</p>
	</div>

	{#if form?.error}
		<Alert.Root variant="destructive">
			<Alert.Description>{form.error}</Alert.Description>
		</Alert.Root>
	{/if}

	{#each data.features as f (f.id)}
		<Card.Root class={f.active ? '' : 'opacity-60'}>
			<form method="POST" action="?/update" use:enhance={keepValues} class="contents">
				<input type="hidden" name="id" value={f.id} />
				<Card.Header class="flex flex-row items-center justify-between gap-3">
					<Card.Title class="font-mono text-[13px] font-normal tracking-[0.02em]">{f.id}</Card.Title>
					<div class="flex items-center gap-2">
						<Badge variant="outline" class="font-mono tabular">rev {f.revision}</Badge>
						{#if form?.saved === f.id}<Badge variant="secondary">saved</Badge>{/if}
					</div>
				</Card.Header>
				<Card.Content class="flex flex-col gap-4">
					<div class="grid gap-4 sm:grid-cols-[1fr_10rem_6rem]">
						<div class="flex flex-col gap-2">
							<Label for={`label-${f.id}`}>Label</Label>
							<Input id={`label-${f.id}`} name="label" value={f.label} required />
						</div>
						<div class="flex flex-col gap-2">
							<Label for={`group-${f.id}`}>Group</Label>
							<Input id={`group-${f.id}`} name="group_name" value={f.group_name} />
						</div>
						<div class="flex flex-col gap-2">
							<Label for={`order-${f.id}`}>Order</Label>
							<Input id={`order-${f.id}`} name="sort_order" type="number" value={f.sort_order} />
						</div>
					</div>
					<div class="flex flex-col gap-2">
						<Label for={`def-${f.id}`}>Observable definition</Label>
						<Textarea id={`def-${f.id}`} name="definition" value={f.definition} rows={2} required />
					</div>
					<div class="flex flex-col gap-2">
						<Label for={`cond-${f.id}`}>Conditions</Label>
						<Textarea
							id={`cond-${f.id}`}
							name="conditions"
							value={formatConditionList(f.conditions)}
							rows={Math.max(2, f.conditions.length)}
							placeholder="Empty: presence only"
							class="font-mono text-[13px]"
						/>
					</div>
				</Card.Content>
				<Card.Footer class="flex items-center justify-between gap-3">
					<div class="flex items-center gap-2">
						<Checkbox id={`active-${f.id}`} name="active" checked={!!f.active} />
						<Label for={`active-${f.id}`}>Active</Label>
					</div>
					<Button type="submit" variant="outline" size="sm">Save</Button>
				</Card.Footer>
			</form>
		</Card.Root>
	{/each}

	<Card.Root>
		<form method="POST" action="?/create" use:enhance class="contents">
			<Card.Header>
				<Card.Title>Add a feature</Card.Title>
				<Card.Description>Only add one once its definition is clear enough that two reviewers would agree.</Card.Description>
			</Card.Header>
			<Card.Content class="flex flex-col gap-4">
				<div class="grid gap-4 sm:grid-cols-[1fr_1fr]">
					<div class="flex flex-col gap-2">
						<Label for="new-id">ID</Label>
						<Input id="new-id" name="id" placeholder="standing_water" class="font-mono" required />
					</div>
					<div class="flex flex-col gap-2">
						<Label for="new-label">Label</Label>
						<Input id="new-label" name="label" placeholder="Standing water" required />
					</div>
				</div>
				<div class="grid gap-4 sm:grid-cols-[1fr_6rem]">
					<div class="flex flex-col gap-2">
						<Label for="new-group">Group</Label>
						<Input id="new-group" name="group_name" placeholder="ground_cover" />
					</div>
					<div class="flex flex-col gap-2">
						<Label for="new-order">Order</Label>
						<Input id="new-order" name="sort_order" type="number" value={nextSortOrder} />
					</div>
				</div>
				<div class="flex flex-col gap-2">
					<Label for="new-def">Observable definition</Label>
					<Textarea id="new-def" name="definition" rows={2} required />
				</div>
				<div class="flex flex-col gap-2">
					<Label for="new-cond">Conditions</Label>
					<Textarea
						id="new-cond"
						name="conditions"
						rows={3}
						placeholder={'Empty: presence only. Otherwise one per line:\nwet: Visibly wet\ndry: Dry surface'}
						class="font-mono text-[13px]"
					/>
				</div>
				<input type="hidden" name="active" value="on" />
			</Card.Content>
			<Card.Footer>
				<Button type="submit">Add feature</Button>
			</Card.Footer>
		</form>
	</Card.Root>
</div>
