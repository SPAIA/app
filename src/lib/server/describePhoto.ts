// Writes a description of a photo without any rubric ($lib/habitatEvalDescribe).
// describeAndStore keeps it in media_descriptions, so habitat can be scored,
// and scored again when the rubric changes, from text alone; the public
// insect score (habitatScore.ts) is worked out from one too.
//
// describeAndStore runs after an upload has answered (platform.ctx.waitUntil),
// so nobody waits on it, and never throws: a failure is stored as that row's
// error. The model is DeepSeek 4.1 Flash through $lib/server/llm (Verda first,
// Workers AI as fallback).

import { DESCRIBE_PROMPT_VERSION, buildDescribePrompt, parseDescription, type Description } from '$lib/habitatEvalDescribe';
import type { D1Database } from '$lib/server/db/d1';
import { saveMediaDescription } from '$lib/server/db/mediaDescriptions';
import { DEEPSEEK_WORKERS_AI, chatJson, parseJsonAnswer, type LlmEnv } from '$lib/server/llm';

const ATTEMPTS = 2;

export interface DescribeResult {
	description: Description | null;
	error: string | null;
	latency_ms: number;
	/** Who answered, for the record; the Workers AI model when nothing did. */
	provider: string;
	model: string;
}

/** Describes a photo, asking once more after a malformed answer. Never throws. */
export async function describePhoto(llm: LlmEnv, image: { bytes: ArrayBuffer; mimeType: string }): Promise<DescribeResult> {
	const started = Date.now();
	let error: string | null = null;
	let provider = 'cloudflare';
	let model = DEEPSEEK_WORKERS_AI;
	try {
		for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
			const answer = await chatJson(llm, {
				system: buildDescribePrompt(),
				text: 'Describe this photo. Return the JSON object.',
				image
			});
			({ provider, model } = answer);
			const { text, finishReason } = answer;
			if (!text) {
				error = `Empty answer (${finishReason ?? 'no finish reason'})`;
				continue;
			}
			let parsed: ReturnType<typeof parseDescription>;
			try {
				parsed = parseDescription(parseJsonAnswer(text));
			} catch {
				parsed = 'Answer is not valid JSON.';
			}
			if (typeof parsed !== 'string') return { description: parsed, error: null, latency_ms: Date.now() - started, provider, model };
			error = parsed;
		}
	} catch (e) {
		error = e instanceof Error ? e.message : String(e);
	}
	return { description: null, error: error?.slice(0, 500) ?? null, latency_ms: Date.now() - started, provider, model };
}

export async function describeAndStore(
	env: LlmEnv & { DB: D1Database },
	media: { id: string; bytes: ArrayBuffer; mimeType: string }
): Promise<void> {
	const result = await describePhoto(env, { bytes: media.bytes, mimeType: media.mimeType });
	try {
		await saveMediaDescription(env.DB, {
			media_id: media.id,
			prompt_version: DESCRIBE_PROMPT_VERSION,
			provider: result.provider,
			model: result.model,
			description: result.description ? JSON.stringify(result.description) : null,
			error: result.error,
			latency_ms: result.latency_ms,
			run_id: null
		});
	} catch (e) {
		console.error('Saving photo description failed', media.id, e);
	}
}
