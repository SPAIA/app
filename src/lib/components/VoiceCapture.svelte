<script lang="ts">
	import { _, locale } from 'svelte-i18n';
	import { onDestroy, onMount } from 'svelte';
	import { get } from 'svelte/store';
	import MicrophoneIcon from 'phosphor-svelte/lib/Microphone';
	import { sessionStore } from '$lib/stores/session';
	import { nowISO } from '$lib/time';
	import { Button } from '$lib/components/ui/button';
	import * as Dialog from '$lib/components/ui/dialog';
	import { startVoiceCapture, type SessionAuth, type VoiceCaptureHandle } from '$lib/voice/capture';
	import { uploadUtterance, type UploadState } from '$lib/voice/uploads';
	import { getVoiceConsent, recordVoiceConsent } from '$lib/voice/beta';
	import type { CapturedUtterance, SegmenterPhase } from '$lib/voice/segmenter';

	/**
	 * Hands-free voice capture during a count (testing — see $lib/voice/beta).
	 * Records what the observer says, one utterance at a time, and stores
	 * each recording with its transcript. Nothing is counted from it yet: the
	 * tap grid stays the record of the count.
	 */

	type Status = 'off' | 'starting' | SegmenterPhase | 'error';

	let status = $state<Status>('off');
	let consentOpen = $state(false);
	let heard = $state<{ id: string; state: UploadState; transcript: string | null }[]>([]);

	/** Set from the first tap until stop — phase updates from a capture that's being torn down are ignored. */
	let active = $state(false);
	let handle: VoiceCaptureHandle | null = null;
	let consentedAt: string | null = null;
	let wakeLock: WakeLockSentinel | null = null;

	const listening = $derived(status === 'idle' || status === 'speaking' || status === 'pending');

	function getAuth(): SessionAuth | null {
		const s = get(sessionStore);
		return s.sessionId && s.writeToken ? { sessionId: s.sessionId, writeToken: s.writeToken } : null;
	}

	function handleUtterance(utterance: CapturedUtterance) {
		// Confirms the end of what they said was caught, without looking at the screen.
		navigator.vibrate?.(40);

		const auth = getAuth();
		if (!auth || !consentedAt) return;
		heard = [{ id: utterance.id, state: 'saving' as UploadState, transcript: null }, ...heard].slice(0, 2);

		const language = get(locale)?.slice(0, 2) ?? null;
		void uploadUtterance(utterance, { auth, language, consentedAt }).then((outcome) => {
			heard = heard.map((h) => (h.id === utterance.id ? { ...h, ...outcome } : h));
		});
	}

	function toggle() {
		if (active) {
			void stop();
			return;
		}
		consentedAt = getVoiceConsent();
		if (!consentedAt) {
			consentOpen = true;
			return;
		}
		void start();
	}

	function agree() {
		consentedAt = nowISO();
		recordVoiceConsent(consentedAt);
		consentOpen = false;
		void start();
	}

	// Called synchronously from a tap (toggle/agree) so the AudioContext inside counts as user-initiated.
	async function start() {
		active = true;
		status = 'starting';
		try {
			const started = await startVoiceCapture({
				getAuth,
				onUtterance: handleUtterance,
				onPhase: (phase) => {
					if (active) status = phase;
				}
			});
			if (!active) {
				// Turned off again while the microphone was starting.
				await started.stop();
				return;
			}
			handle = started;
			status = 'idle';
			void keepScreenOn();
		} catch (err) {
			console.error('Voice capture failed to start', err);
			active = false;
			status = 'error';
		}
	}

	async function stop() {
		active = false;
		status = 'off';
		const current = handle;
		handle = null;
		void wakeLock?.release().catch(() => {});
		wakeLock = null;
		await current?.stop();
	}

	/** The microphone stops when the phone locks, so keep the screen awake while listening, where supported. */
	async function keepScreenOn() {
		if (!active || !('wakeLock' in navigator)) return;
		try {
			wakeLock = await navigator.wakeLock.request('screen');
		} catch {
			// Refused (battery saver, unsupported) — the on-screen hint still tells them.
		}
	}

	function onVisibilityChange() {
		// The browser drops the wake lock whenever the page is hidden; take it again on return.
		if (document.visibilityState === 'visible' && active) void keepScreenOn();
	}

	onMount(() => {
		document.addEventListener('visibilitychange', onVisibilityChange);
		return () => document.removeEventListener('visibilitychange', onVisibilityChange);
	});

	// The count ending unmounts this: stop, keeping anything mid-sentence. Its upload carries on in the background.
	onDestroy(() => {
		if (active) void stop();
	});
</script>

<div class="mt-3 flex flex-col items-center gap-1.5">
	<Button
		variant={active ? 'default' : 'outline'}
		size="sm"
		aria-pressed={active}
		disabled={status === 'starting'}
		onclick={toggle}
	>
		<MicrophoneIcon weight={active ? 'fill' : 'regular'} />
		{active ? $_('observe.voice.stop') : $_('observe.voice.start')}
	</Button>

	{#if status === 'starting'}
		<p class="text-xs text-muted-foreground">{$_('observe.voice.starting')}</p>
	{:else if listening}
		<p class="flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
			<span
				class="size-2 rounded-full"
				class:bg-primary={status === 'speaking'}
				class:animate-pulse={status === 'speaking'}
				class:bg-amber-500={status === 'pending'}
				class:bg-muted-foreground={status === 'idle'}
			></span>
			{#if status === 'speaking'}
				{$_('observe.voice.hearing')}
			{:else if status === 'pending'}
				{$_('observe.voice.waiting')}
			{:else}
				{$_('observe.voice.listening')}
			{/if}
		</p>
		<p class="text-center text-xs text-muted-foreground">{$_('observe.voice.keepScreenOn')}</p>
	{:else if status === 'error'}
		<p class="text-center text-xs text-destructive">{$_('observe.voice.micError')}</p>
	{/if}

	{#if heard.length}
		<ul class="flex w-full flex-col gap-1">
			{#each heard as item (item.id)}
				<li class="truncate rounded-lg bg-background px-3 py-1.5 text-center text-[13px]">
					{#if item.state === 'saving'}
						<span class="text-muted-foreground">{$_('observe.voice.saving')}</span>
					{:else if item.state === 'failed'}
						<span class="text-destructive">{$_('observe.voice.failed')}</span>
					{:else if item.transcript}
						“{item.transcript}”
					{:else}
						<span class="text-muted-foreground">{$_('observe.voice.noWords')}</span>
					{/if}
				</li>
			{/each}
		</ul>
	{/if}
</div>

<Dialog.Root bind:open={consentOpen}>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>{$_('observe.voice.consent.title')}</Dialog.Title>
			<Dialog.Description>{$_('observe.voice.consent.body')}</Dialog.Description>
		</Dialog.Header>
		<Dialog.Footer>
			<Button variant="secondary" size="sm" onclick={() => (consentOpen = false)}>
				{$_('observe.voice.consent.cancel')}
			</Button>
			<Button size="sm" onclick={agree}>{$_('observe.voice.consent.agree')}</Button>
		</Dialog.Footer>
	</Dialog.Content>
</Dialog.Root>
