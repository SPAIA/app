// Writes a description of an uploaded photo without any rubric
// ($lib/habitatEvalDescribe) and keeps it in media_descriptions, so habitat
// can be scored, and scored again when the rubric changes, from text alone.
//
// Runs after the upload has answered (platform.ctx.waitUntil), so nobody
// waits on it, and never throws: a failure is stored as that row's error.
// Uses Workers AI through the app's AI binding: the same DeepSeek model the
// eval runs use through Verda, with no extra secret to manage.

import { DESCRIBE_PROMPT_VERSION, buildDescribePrompt, parseDescription } from '$lib/habitatEvalDescribe';
import { bytesToBase64 } from '$lib/server/base64';
import type { D1Database } from '$lib/server/db/d1';
import { saveMediaDescription } from '$lib/server/db/mediaDescriptions';

export const DESCRIBE_MODEL = '@cf/deepseek-ai/deepseek-v4.1-flash-1017';
const ATTEMPTS = 2;

interface AiBinding {
	run(model: string, input: unknown): Promise<unknown>;
}

interface ChatCompletion {
	choices?: { finish_reason?: string; message?: { content?: string | null } }[];
}

export async function describeAndStore(
	env: { AI?: unknown; DB: D1Database },
	media: { id: string; bytes: ArrayBuffer; mimeType: string }
): Promise<void> {
	const started = Date.now();
	let description: string | null = null;
	let error: string | null = null;
	try {
		if (!env.AI) throw new Error('No AI binding');
		const ai = env.AI as AiBinding;
		const image = `data:${media.mimeType};base64,${bytesToBase64(new Uint8Array(media.bytes))}`;
		for (let attempt = 1; attempt <= ATTEMPTS && !description; attempt++) {
			const out = (await ai.run(DESCRIBE_MODEL, {
				max_completion_tokens: 16000,
				response_format: { type: 'json_object' },
				// Reasoning made no measurable difference in the eval runs, at twice the time.
				reasoning_effort: 'none',
				chat_template_kwargs: { enable_thinking: false },
				messages: [
					{ role: 'system', content: buildDescribePrompt() },
					{
						role: 'user',
						content: [
							{ type: 'image_url', image_url: { url: image } },
							{ type: 'text', text: 'Describe this photo. Return the JSON object.' }
						]
					}
				]
			})) as ChatCompletion;
			const text = out.choices?.[0]?.message?.content;
			if (!text) {
				error = `Empty answer (${out.choices?.[0]?.finish_reason ?? 'no finish reason'})`;
				continue;
			}
			let parsed: ReturnType<typeof parseDescription>;
			try {
				parsed = parseDescription(JSON.parse(text));
			} catch {
				parsed = 'Answer is not valid JSON.';
			}
			if (typeof parsed === 'string') error = parsed;
			else {
				description = JSON.stringify(parsed);
				error = null;
			}
		}
	} catch (e) {
		error = e instanceof Error ? e.message : String(e);
	}
	try {
		await saveMediaDescription(env.DB, {
			media_id: media.id,
			prompt_version: DESCRIBE_PROMPT_VERSION,
			provider: 'cloudflare',
			model: DESCRIBE_MODEL,
			description,
			error: error?.slice(0, 500) ?? null,
			latency_ms: Date.now() - started,
			run_id: null
		});
	} catch (e) {
		console.error('Saving photo description failed', media.id, e);
	}
}
