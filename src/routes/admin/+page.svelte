<script lang="ts">
	import * as Card from '$lib/components/ui/card';
	import { Button } from '$lib/components/ui/button';
	import { RUBRIC_PDF_URL } from '$lib/habitatEval';

	const exports = [
		{
			table: 'observations',
			label: 'Sightings + spot + weather (joined)',
			description: 'One row per sighting, joined with its spot and matched weather reading — ready for charting.'
		},
		{ table: 'spots', label: 'Spots', description: 'All spots — location, name, status.' },
		{
			table: 'sessions',
			label: 'Sessions',
			description: 'Every observation session — spot, timing, weather link.'
		},
		{ table: 'sightings', label: 'Sightings', description: 'Every insect tap, tied to a session.' },
		{
			table: 'kinds',
			label: 'Kinds',
			description: 'One row per kind each count told apart (e.g. two kinds of fly): its name, whether the observer confirmed it, and how many were seen.'
		},
		{
			table: 'weather_observations',
			label: 'Weather observations',
			description: 'Raw weather readings (Bright Sky for Germany, Visual Crossing elsewhere).'
		},
		{
			table: 'email_signups',
			label: 'Email signups',
			description: 'Addresses left on no-account pages (e.g. /naturlabor), with the page they came from.'
		},
		{
			table: 'voice_utterances',
			label: 'Voice utterances',
			description: 'Every spoken utterance from voice counts — timing, how it ended, Smart Turn answers, transcript. No audio.'
		}
	];
</script>

<svelte:head>
	<title>Admin</title>
</svelte:head>

<div class="mx-auto max-w-2xl space-y-6 p-6">
	<h1 class="text-2xl font-semibold">Admin</h1>

	<Card.Root>
		<Card.Header>
			<Card.Title>Habitat feature eval set</Card.Title>
			<Card.Description>Label repeat photos of the same spot as reference data for comparing habitat models.</Card.Description>
		</Card.Header>
		<Card.Footer class="flex flex-wrap gap-2">
			<Button href="/admin/habitat-eval" variant="outline">Open</Button>
			<Button href={RUBRIC_PDF_URL} variant="ghost" target="_blank" rel="noreferrer">Labelling rubric (PDF)</Button>
		</Card.Footer>
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<Card.Title>Voice recordings</Card.Title>
			<Card.Description>Listen to what observers said during voice counts, with transcripts and how each utterance ended.</Card.Description>
		</Card.Header>
		<Card.Footer>
			<Button href="/admin/voice" variant="outline">Open</Button>
		</Card.Footer>
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<Card.Title>Species cards (preview)</Card.Title>
			<Card.Description>Mock-up of the end-of-count screen for voice IDs: museum specimen photos, the nearest specimen to a spot, the season, and 3D models for every insect group.</Card.Description>
		</Card.Header>
		<Card.Footer>
			<Button href="/admin/species-preview" variant="outline">Open</Button>
		</Card.Footer>
	</Card.Root>

	<Card.Root>
		<Card.Header>
			<Card.Title>Export data</Card.Title>
			<Card.Description>Download CSVs of spots, weather and sightings for data visualisations.</Card.Description>
		</Card.Header>
		<Card.Content class="space-y-3">
			{#each exports as item (item.table)}
				<div class="flex items-center justify-between gap-4">
					<div>
						<div class="font-medium">{item.label}</div>
						<div class="text-sm text-muted-foreground">{item.description}</div>
					</div>
					<Button href={`/api/admin/export/${item.table}`} variant="outline">Download</Button>
				</div>
			{/each}
		</Card.Content>
	</Card.Root>
</div>
