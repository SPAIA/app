import { browser } from '$app/environment';

/**
 * The voice button shows in every count. Opening any page with ?voice=0 hides
 * it on this device, and ?voice=1 brings it back. Nothing is recorded until
 * the observer taps it and agrees.
 */
const FLAG_KEY = 'spaia:voice-beta';
const CONSENT_KEY = 'spaia:voice-consent';

export function isVoiceEnabled(): boolean {
	if (!browser) return false;
	try {
		const param = new URL(window.location.href).searchParams.get('voice');
		if (param === '0') localStorage.setItem(FLAG_KEY, '0');
		if (param === '1') localStorage.removeItem(FLAG_KEY);
		return localStorage.getItem(FLAG_KEY) !== '0';
	} catch {
		// No storage (private mode): still offer it.
		return true;
	}
}

/** When this device's observer agreed to voice recording, if they have. Sent with every utterance. */
export function getVoiceConsent(): string | null {
	if (!browser) return null;
	try {
		return localStorage.getItem(CONSENT_KEY);
	} catch {
		return null;
	}
}

export function recordVoiceConsent(at: string): void {
	try {
		localStorage.setItem(CONSENT_KEY, at);
	} catch {
		// No storage (private mode): consent holds for this page only, and they'll be asked again next time.
	}
}
