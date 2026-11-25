/** Sends one transactional email through Resend. Throws on a non-2xx response. */
export async function sendEmail(
	env: { RESEND_API_KEY: string; EMAIL_FROM: string },
	message: { to: string; subject: string; html: string }
) {
	const res = await fetch('https://api.resend.com/emails', {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${env.RESEND_API_KEY}`,
			'Content-Type': 'application/json'
		},
		body: JSON.stringify({ from: env.EMAIL_FROM, ...message })
	});
	if (!res.ok) {
		const detail = await res.text().catch(() => '');
		throw new Error(`Resend send failed (${res.status}): ${detail}`);
	}
}

const ADD_PLACE_COPY = {
	de: {
		subject: 'Dein Link: Füge deinen Ort hinzu 🐛',
		heading: 'Welcher Ort ist dir wichtig?',
		open: 'Öffne diesen Link, wenn du an deinem Ort bist – dann kannst du ihn direkt bei SPAIA hinzufügen.',
		help: 'Hilf uns, Stadtnatur in Deutschland besser zu verstehen – durch die Insekten, die dort leben.',
		button: 'Ort hinzufügen',
		fallback: 'Falls der Button nicht funktioniert, kopiere diesen Link in deinen Browser:',
		fine: 'Mit dem Klick bestätigst du auch deine E-Mail-Adresse. Du hast das nicht angefordert? Dann ignoriere diese E-Mail einfach – ohne Bestätigung schreiben wir dir nicht.'
	},
	en: {
		subject: 'Your link: add your place 🐛',
		heading: 'Which place matters to you?',
		open: 'Open this link when you are at your place – then you can add it to SPAIA right away.',
		help: 'Help us understand urban nature in Germany better – through the insects that live there.',
		button: 'Add place',
		fallback: "If the button doesn't work, copy this link into your browser:",
		fine: "Clicking also confirms your email address. Didn't request this? Just ignore this email – we won't write to you without confirmation."
	},
	nl: {
		subject: 'Jouw link: voeg je plek toe 🐛',
		heading: 'Welke plek ligt jou na aan het hart?',
		open: 'Open deze link als je bij je plek bent – dan kun je die meteen aan SPAIA toevoegen.',
		help: 'Help ons de stadsnatuur in Duitsland beter te begrijpen – via de insecten die er leven.',
		button: 'Plek toevoegen',
		fallback: 'Werkt de knop niet? Kopieer dan deze link naar je browser:',
		fine: 'Met de klik bevestig je ook je e-mailadres. Niet aangevraagd? Negeer deze e-mail dan gewoon – zonder bevestiging schrijven we je niet.'
	}
} as const;

/**
 * The "Nicht hier? Wir erinnern dich." email from /ort. One link does both
 * jobs: it confirms the address (double opt-in) and opens the add-place flow.
 */
export function addPlaceLinkEmail(linkUrl: string, lang: 'de' | 'en' | 'nl' = 'en') {
	const t = ADD_PLACE_COPY[lang];
	return {
		subject: t.subject,
		html: `
			<div style="font-family:system-ui,sans-serif;max-width:480px;margin:0 auto;padding:24px;color:#0C2464">
				<p style="font-size:32px;margin:0 0 8px">🐛</p>
				<h1 style="font-size:22px;margin:0 0 16px">${t.heading}</h1>
				<p style="line-height:1.55;margin:0 0 8px">${t.open}</p>
				<p style="line-height:1.55;margin:0">${t.help}</p>
				<p style="margin:24px 0">
					<a href="${linkUrl}" style="background:#3CF4A2;color:#0C2464;text-decoration:none;padding:14px 28px;border-radius:999px;display:inline-block;font-weight:700">${t.button}</a>
				</p>
				<p style="color:#5B6B8F;font-size:13px;line-height:1.5">${t.fallback}<br>${linkUrl}</p>
				<p style="color:#5B6B8F;font-size:12px;line-height:1.5">${t.fine}</p>
			</div>`
	};
}
