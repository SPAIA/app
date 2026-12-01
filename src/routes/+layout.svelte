<script lang="ts">
	import '../app.css';
	import { page } from '$app/stores';
	import { goto, afterNavigate } from '$app/navigation';
	import { onMount } from 'svelte';
	import { _ } from 'svelte-i18n';
	import { writable } from 'svelte/store';
	import { setContext } from 'svelte';
	import { readLocalSessionIds, clearLocalSessionIds } from '$lib/localSessions';
	import { listLocalSnapshots, removeLocalSnapshot } from '$lib/session/snapshot';
	import { track } from '$lib/analytics/track';
	import type { LayoutData } from './$types';

	export let data: LayoutData;

	const authUser = writable(data.user);
	setContext('authUser', authUser);

	$: authUser.set(data.user);

	// Link any anonymous observations this device made before the observer
	// signed in — independent of the email-claim flow on the summary screen.
	onMount(() => {
		if (!data.user) return;
		const sessionIds = readLocalSessionIds();
		if (sessionIds.length === 0) return;

		fetch('/api/sessions/claim-local', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ sessionIds })
		})
			.then((res) => {
				if (res.ok) clearLocalSessionIds();
			})
			.catch(() => {
				// offline — retried on the next authenticated page load
			});
	});

	// Push any session snapshot left behind by a crash, kill, or lost
	// connection on a previous visit — see $lib/session/snapshot +
	// $lib/session/sync. Same idempotent PUT as the live 30s sync, so a
	// completed snapshot whose earlier response never arrived is safe to
	// resend here. Best-effort; whatever doesn't land retries again on the
	// next app load. A completed snapshot is removed locally once the server
	// confirms it; an in-progress one is left in place (it isn't done yet).
	onMount(() => {
		for (const snapshot of listLocalSnapshots()) {
			fetch(`/api/sessions/${snapshot.id}`, {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(snapshot)
			})
				.then((res) => {
					// 403 on a completed snapshot means it's no longer this device's to
					// write — most likely it was already claimed by the owner through
					// another path (email/claim-local) after this device's original,
					// successful sync whose response never arrived. The data already
					// landed under that write; retrying forever here would be pointless.
					if (res.ok || (res.status === 403 && snapshot.status === 'complete')) {
						removeLocalSnapshot(snapshot.id);
					}
				})
				.catch(() => {
					// still offline — retried on the next app load
				});
		}
	});

	afterNavigate(() => {
		// Printed signs link with ?utm_source=qr so scans are distinguishable from
		// other traffic in analytics — folded into the pageview's props rather than
		// a dedicated event, so any future utm_source value works without new code.
		const utmSource = new URLSearchParams(location.search).get('utm_source');
		track('pageview', utmSource ? { utm_source: utmSource } : undefined);
	});

	const tabs = [
		{
			href: '/observe',
			labelKey: 'nav.observe',
			svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="22" height="22"><path d="M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/><path fill-rule="evenodd" d="M1.323 11.447C2.811 6.976 7.028 3.75 12.001 3.75c4.97 0 9.185 3.223 10.675 7.69.12.362.12.752 0 1.113-1.487 4.471-5.705 7.697-10.677 7.697-4.97 0-9.186-3.223-10.675-7.69a1.762 1.762 0 0 1 0-1.113ZM17.25 12a5.25 5.25 0 1 1-10.5 0 5.25 5.25 0 0 1 10.5 0Z" clip-rule="evenodd"/></svg>`
		},
		{
			href: '/sightings',
			labelKey: 'nav.sightings',
			svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="22" height="22"><path fill-rule="evenodd" d="M2.625 6.75a1.125 1.125 0 1 1 2.25 0 1.125 1.125 0 0 1-2.25 0Zm4.875 0A.75.75 0 0 1 8.25 6h12a.75.75 0 0 1 0 1.5h-12a.75.75 0 0 1-.75-.75ZM2.625 12a1.125 1.125 0 1 1 2.25 0 1.125 1.125 0 0 1-2.25 0ZM7.5 12a.75.75 0 0 1 .75-.75h12a.75.75 0 0 1 0 1.5h-12A.75.75 0 0 1 7.5 12Zm-4.875 5.25a1.125 1.125 0 1 1 2.25 0 1.125 1.125 0 0 1-2.25 0ZM7.5 17.25a.75.75 0 0 1 .75-.75h12a.75.75 0 0 1 0 1.5h-12a.75.75 0 0 1-.75-.75Z" clip-rule="evenodd"/></svg>`
		},
		{
			href: '/explore',
			labelKey: 'nav.explore',
			svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="22" height="22"><path fill-rule="evenodd" d="m11.54 22.351.07.04.028.016a.76.76 0 0 0 .723 0l.028-.015.071-.041a16.975 16.975 0 0 0 1.144-.742 19.58 19.58 0 0 0 2.683-2.282c1.944-2.003 3.5-4.697 3.5-8.327a8.25 8.25 0 0 0-16.5 0c0 3.63 1.556 6.324 3.5 8.327a19.58 19.58 0 0 0 2.683 2.282 16.975 16.975 0 0 0 1.144.742ZM12 13.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z" clip-rule="evenodd"/></svg>`
		},
		{
			href: '/profile',
			labelKey: 'nav.profile',
			svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" width="22" height="22"><path fill-rule="evenodd" d="M18.685 19.097A9.723 9.723 0 0 0 21.75 12c0-5.385-4.365-9.75-9.75-9.75S2.25 6.615 2.25 12a9.723 9.723 0 0 0 3.065 7.097A9.716 9.716 0 0 0 12 21.75a9.716 9.716 0 0 0 6.685-2.653Zm-12.54-1.285A7.486 7.486 0 0 1 12 15a7.486 7.486 0 0 1 5.855 2.812A8.224 8.224 0 0 1 12 20.25a8.224 8.224 0 0 1-5.855-2.438ZM15.75 9a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z" clip-rule="evenodd"/></svg>`
		}
	];

	$: currentPath = $page.url.pathname;

	// Pages can set `ogTitle`, `ogDescription` and `ogImage` (absolute URL) in their load data
	// to override these site-wide defaults.
	$: ogTitle = $page.data.ogTitle ?? 'SPAIA — Together we can understand the pulse of the planet.';
	$: ogDescription =
		$page.data.ogDescription ??
		'Take five minutes to get to know one small patch of the planet. Together, we can understand the pulse of the living systems around us.';
	$: ogImage = $page.data.ogImage ?? `${$page.url.origin}/spaia_logo.png`;

	function isActive(href: string, path: string) {
		return path === href || path.startsWith(href + '/');
	}

	/** Routes that own the whole frame (e.g. a fullscreen map editor) render without the tab bar or scroll chrome. */
	$: isFullscreenRoute = currentPath.startsWith('/space/boundary') || currentPath.startsWith('/spot/new');

	$: hideTabBar = isFullscreenRoute;

	/** Desktop tooling (admin) uses the full window width instead of the mobile frame; each page sets its own max width. */
	$: isWideRoute = currentPath === '/admin' || currentPath.startsWith('/admin/');
</script>

<svelte:head>
	<meta property="og:title" content={ogTitle} />
	<meta property="og:description" content={ogDescription} />
	<meta property="og:image" content={ogImage} />
	<meta name="twitter:card" content={$page.data.ogImage ? 'summary_large_image' : 'summary'} />
</svelte:head>

<div class="flex min-h-dvh flex-col items-center bg-muted">
	<div class="relative flex w-full flex-1 flex-col bg-background {isWideRoute ? '' : 'max-w-[420px]'}">
		<!-- Wide routes skip overflow-y-auto: the window scrolls either way, and an overflow box on <main> breaks `position: sticky` inside it. -->
		<main class={isFullscreenRoute ? '' : isWideRoute ? 'flex-1 pb-24' : 'flex-1 overflow-y-auto pb-24'}>
			<slot />
		</main>

		{#if !hideTabBar}
			<nav class="fixed bottom-0 left-1/2 w-full max-w-[420px] -translate-x-1/2 bg-background border-t border-border px-4 py-3">
				<div class="flex items-center justify-around gap-2">
					{#each tabs as tab}
						<button
							class="flex flex-1 items-center justify-center rounded-lg py-3 transition-colors {isActive(tab.href, currentPath)
								? 'bg-primary text-primary-foreground'
								: 'bg-muted text-muted-foreground hover:bg-accent hover:text-foreground'}"
							onclick={() => goto(tab.href)}
							aria-label={$_(tab.labelKey)}
						>
							{@html tab.svg}
						</button>
					{/each}
				</div>
			</nav>
		{/if}
	</div>
</div>
