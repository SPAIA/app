<script lang="ts">
	import { onDestroy } from 'svelte';
	import { deserialize } from '$app/forms';
	import type { PageData } from './$types';
	import * as Card from '$lib/components/ui/card';
	import * as Select from '$lib/components/ui/select';
	import * as ToggleGroup from '$lib/components/ui/toggle-group';
	import * as Alert from '$lib/components/ui/alert';
	import { Button } from '$lib/components/ui/button';
	import { Badge } from '$lib/components/ui/badge';
	import { Input } from '$lib/components/ui/input';
	import { Label } from '$lib/components/ui/label';
	import { Spinner } from '$lib/components/ui/spinner';
	import { readExifDate } from '$lib/media/exifDate';
	import { VIEWPOINT_VALUES, mediaUrl, type Viewpoint } from '$lib/habitatEval';

	let { data }: { data: PageData } = $props();

	// Where the capture time came from, which says how far to trust it:
	// a camera clock with its zone, a camera clock read as this browser's
	// zone, or just the file's modified date (often the copy date — check it).
	type DateSource = 'exif_offset' | 'exif' | 'file';
	type Status = 'ready' | 'rejected' | 'uploading' | 'done' | 'duplicate' | 'error';

	interface Row {
		key: string;
		file: File;
		preview: string | null;
		/** datetime-local value, in this browser's zone. */
		when: string;
		source: DateSource;
		status: Status;
		message?: string;
		mediaId?: string;
	}

	let spotId = $state('');
	let viewpoint = $state<Viewpoint | ''>('');
	let rows = $state<Row[]>([]);
	let uploading = $state(false);
	let fileValue = $state('');

	const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
	const spot = $derived(data.spots.find((s) => String(s.id) === spotId));
	const pending = $derived(rows.filter((r) => r.status === 'ready' || r.status === 'error'));
	const saved = $derived(rows.filter((r) => r.status === 'done' || r.status === 'duplicate'));
	const canUpload = $derived(!!spot && !!viewpoint && pending.length > 0 && !uploading);

	const SOURCE_LABEL: Record<DateSource, string> = {
		exif_offset: 'camera time + zone',
		exif: 'camera time',
		file: 'file date · check'
	};

	/** A Date as "YYYY-MM-DDTHH:MM:SS" in this browser's zone — what a datetime-local input holds. */
	function toLocalInput(d: Date): string {
		const p = (n: number) => String(n).padStart(2, '0');
		return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
	}

	async function captureTime(file: File): Promise<{ when: string; source: DateSource }> {
		if (file.type === 'image/jpeg') {
			// EXIF sits in the first segments of the file; no need to read the image.
			const exif = readExifDate(await file.slice(0, 256 * 1024).arrayBuffer());
			if (exif?.offset) return { when: toLocalInput(new Date(exif.local + exif.offset)), source: 'exif_offset' };
			if (exif) return { when: exif.local, source: 'exif' };
		}
		return { when: toLocalInput(new Date(file.lastModified)), source: 'file' };
	}

	async function addFiles(list: FileList | null | undefined) {
		if (!list?.length) return;
		const added = await Promise.all(
			[...list].map(async (file): Promise<Row> => {
				const problem = !data.allowedTypes.includes(file.type)
					? `${file.type || 'This file type'} isn't supported. Export as JPEG first.`
					: file.size > data.maxBytes
						? 'Larger than 20 MB'
						: undefined;
				const { when, source } = await captureTime(file);
				return {
					key: crypto.randomUUID(),
					file,
					preview: problem ? null : URL.createObjectURL(file),
					when,
					source,
					status: problem ? 'rejected' : 'ready',
					message: problem
				};
			})
		);
		rows = [...rows, ...added].sort((a, b) => a.when.localeCompare(b.when));
		fileValue = '';
	}

	function remove(row: Row) {
		if (row.preview) URL.revokeObjectURL(row.preview);
		rows = rows.filter((r) => r.key !== row.key);
	}

	function clearFinished() {
		for (const r of saved) if (r.preview) URL.revokeObjectURL(r.preview);
		rows = rows.filter((r) => r.status !== 'done' && r.status !== 'duplicate');
	}

	async function upload() {
		if (!spot || !viewpoint) return;
		uploading = true;
		for (const row of rows) {
			if (row.status !== 'ready' && row.status !== 'error') continue;
			const captured = new Date(row.when);
			if (Number.isNaN(captured.getTime())) {
				row.status = 'error';
				row.message = 'Set a capture time';
				continue;
			}
			row.status = 'uploading';
			row.message = undefined;

			const body = new FormData();
			body.set('file', row.file);
			body.set('spot_id', String(spot.id));
			body.set('viewpoint', viewpoint);
			body.set('captured_at', captured.toISOString());
			try {
				const res = await fetch('?/upload', { method: 'POST', body, headers: { 'x-sveltekit-action': 'true' } });
				const result = deserialize(await res.text());
				if (result.type === 'success') {
					const out = result.data as { mediaId: string; duplicate: boolean };
					row.status = out.duplicate ? 'duplicate' : 'done';
					row.mediaId = out.mediaId;
				} else if (result.type === 'failure') {
					row.status = 'error';
					row.message = (result.data?.message as string | undefined) ?? 'Upload failed';
				} else if (result.type === 'error') {
					row.status = 'error';
					row.message = (result.error as { message?: string } | undefined)?.message ?? 'Upload failed';
				} else {
					row.status = 'error';
					row.message = 'Signed out? Reload the page and try again.';
				}
			} catch {
				row.status = 'error';
				row.message = 'Network error';
			}
		}
		uploading = false;
	}

	onDestroy(() => {
		for (const r of rows) if (r.preview) URL.revokeObjectURL(r.preview);
	});
</script>

<svelte:head>
	<title>Upload photos · Habitat eval · Admin</title>
</svelte:head>

<div class="mx-auto flex max-w-5xl flex-col gap-6 p-6">
	<div class="flex flex-col gap-1">
		<a href="/admin/habitat-eval" class="text-sm text-muted-foreground">← Habitat eval set</a>
		<h1 class="text-2xl font-semibold">Upload photos</h1>
		<p class="text-sm text-muted-foreground">
			Adds photos straight to the eval set, dated by when they were taken. No observation session is created, no
			vision model runs, and they don't show anywhere in the public app.
		</p>
	</div>

	<Card.Root>
		<Card.Header>
			<Card.Title>Where and how</Card.Title>
		</Card.Header>
		<Card.Content class="flex flex-col gap-5">
			<div class="flex flex-col gap-2">
				<Label for="spot">Spot</Label>
				<Select.Root type="single" bind:value={spotId} disabled={uploading}>
					<Select.Trigger id="spot" class="w-full sm:w-96">{spot?.name ?? 'Choose a spot'}</Select.Trigger>
					<Select.Content>
						{#each data.spots as s (s.id)}
							<Select.Item value={String(s.id)} label={s.name}>
								<span class="flex w-full items-center justify-between gap-3">
									<span>{s.name}</span>
									{#if s.enrolled}
										<span class="font-mono text-[11px] tabular text-muted-foreground">{s.enrolled} in set</span>
									{/if}
								</span>
							</Select.Item>
						{/each}
					</Select.Content>
				</Select.Root>
			</div>

			<div class="flex flex-col gap-2">
				<span class="text-sm font-medium">Viewpoint</span>
				<ToggleGroup.Root
					type="single"
					variant="outline"
					size="sm"
					value={viewpoint}
					onValueChange={(v) => (viewpoint = (v as Viewpoint) || '')}
					disabled={uploading}
					aria-label="Viewpoint"
				>
					{#each VIEWPOINT_VALUES as v (v)}
						<ToggleGroup.Item value={v}>{v}</ToggleGroup.Item>
					{/each}
				</ToggleGroup.Root>
				<p class="text-xs text-muted-foreground">
					Fixed means a mounted camera, or a marked position with the same framing every time. Applies to every photo in
					this upload; you can still change it per photo while labelling.
				</p>
			</div>

			<div class="flex flex-col gap-2">
				<Label for="files">Photos</Label>
				<Input
					id="files"
					type="file"
					multiple
					accept={data.allowedTypes.join(',')}
					bind:value={fileValue}
					onchange={(e) => addFiles(e.currentTarget.files)}
					disabled={uploading}
					class="sm:w-96"
				/>
				<p class="text-xs text-muted-foreground">
					JPEG, PNG or WebP, up to 20 MB each. Capture times come from the photo's camera data where it has it; camera
					times without a zone are read as <span class="font-mono">{timeZone}</span>.
				</p>
			</div>
		</Card.Content>
	</Card.Root>

	{#if rows.length}
		<Card.Root>
			<Card.Header class="flex flex-row items-center justify-between">
				<Card.Title>{rows.length} photo{rows.length === 1 ? '' : 's'}</Card.Title>
				{#if saved.length && !uploading}
					<Button variant="ghost" size="sm" onclick={clearFinished}>Clear finished</Button>
				{/if}
			</Card.Header>
			<Card.Content class="flex flex-col divide-y">
				{#each rows as row (row.key)}
					<div class="flex flex-wrap items-center gap-4 py-3">
						{#if row.preview}
							<img src={row.preview} alt="" class="aspect-[4/3] w-28 shrink-0 rounded-lg bg-muted object-cover" />
						{:else}
							<div class="aspect-[4/3] w-28 shrink-0 rounded-lg bg-muted"></div>
						{/if}

						<div class="flex min-w-0 flex-1 flex-col gap-2">
							<span class="truncate font-mono text-[13px] tracking-[0.02em]">{row.file.name}</span>
							<div class="flex flex-wrap items-center gap-2">
								<Input
									type="datetime-local"
									step="1"
									bind:value={row.when}
									disabled={row.status !== 'ready' && row.status !== 'error'}
									aria-label={`Capture time for ${row.file.name}`}
									class="w-auto font-mono tabular"
								/>
								<Badge variant={row.source === 'file' ? 'destructive' : 'outline'}>{SOURCE_LABEL[row.source]}</Badge>
							</div>
						</div>

						<div class="flex w-40 shrink-0 flex-col items-end gap-1 text-right">
							{#if row.status === 'uploading'}
								<Spinner />
							{:else if row.status === 'done'}
								<Badge variant="secondary">saved</Badge>
							{:else if row.status === 'duplicate'}
								<Badge variant="outline">already in set</Badge>
							{:else if row.status === 'error' || row.status === 'rejected'}
								<span class="text-xs text-destructive">{row.message}</span>
							{/if}

							{#if row.mediaId}
								<a href={`/admin/habitat-eval/photo/${row.mediaId}`} class="text-xs underline underline-offset-4">Label</a>
							{:else if row.status !== 'uploading' && !uploading}
								<Button variant="ghost" size="sm" onclick={() => remove(row)}>Remove</Button>
							{/if}
						</div>
					</div>
				{/each}
			</Card.Content>
			<Card.Footer class="flex flex-wrap items-center gap-3">
				<Button onclick={upload} disabled={!canUpload}>
					{#if uploading}<Spinner />{/if}
					Upload {pending.length} photo{pending.length === 1 ? '' : 's'}
				</Button>
				{#if pending.length && !uploading}
					<span class="text-xs text-muted-foreground">
						{#if !spot}Choose a spot first.{:else if !viewpoint}Choose a viewpoint first.{:else}To {spot.name}, as {viewpoint}.{/if}
					</span>
				{/if}
			</Card.Footer>
		</Card.Root>
	{/if}

	{#if saved.length && !pending.length && !uploading}
		<Alert.Root>
			<Alert.Description class="flex flex-col gap-2">
				<span>
					{saved.length} photo{saved.length === 1 ? ' is' : 's are'} in the set. Back on the overview, press “Generate
					consecutive pairs” so the new photos get paired with their neighbours.
				</span>
				<span class="flex gap-4">
					<a href="/admin/habitat-eval" class="underline underline-offset-4">Eval overview</a>
					<a href={`/admin/habitat-eval/photo/${saved[0].mediaId}`} class="underline underline-offset-4">Label the first one</a>
				</span>
			</Alert.Description>
		</Alert.Root>
	{/if}
</div>
