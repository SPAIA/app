import { browser } from '$app/environment';

/**
 * Voice ID is in testing: hidden unless this device has opted in by opening
 * any page with ?voice=1 (and ?voice=0 turns it off again).
 */
const FLAG_KEY = 'spaia:voice-beta';
const CONSENT_KEY = 'spaia:voice-consent';

export function isVoiceBetaEnabled(): boolean {
	if (!browser) return false;
	try {
		const param = new URL(window.location.href).searchParams.get('voice');
		if (param === '1') localStorage.setItem(FLAG_KEY, '1');
		if (param === '0') localStorage.removeItem(FLAG_KEY);
		return localStorage.getItem(FLAG_KEY) === '1';
	} catch {
		return false;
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
