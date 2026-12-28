// JSON-mode chat with DeepSeek Flash, the model the habitat and voice work was
// tested on. Shared by photo descriptions, the public insect score and the
// voice resolver, and by scripts/voice-resolve.ts (plain Node, hence the .ts
// import), so the app and its tests ask the same way.
//
// Providers, in order, each tried only when its secret is set:
//   1. Verda inference: DeepSeek 4.1 Flash, fast, hosted in the EU.
//   2. DeepSeek's own API: deepseek-flash.
//   3. Workers AI through the app's AI binding: DeepSeek 4.1 Flash, last
//      because Cloudflare caps models that need the Workers Paid plan at 20
//      requests a minute per account, shared by every caller
//      (developers.cloudflare.com/workers-ai/platform/limits/).
// Each retries when rate-limited, briefly enough to finish inside a Worker's
// waitUntil. Reasoning is off: in the eval runs it changed nothing measurable
// and doubled the time.

import { bytesToBase64 } from './base64.ts';

export const DEEPSEEK_VERDA = 'deepseek-4-1-flash-1017';
export const DEEPSEEK_API = 'deepseek-flash';
export const DEEPSEEK_WORKERS_AI = '@cf/deepseek-ai/deepseek-v4.1-flash-1017';

/** What the client needs from the Worker's env. Each provider is optional. */
export interface LlmEnv {
	VERDA_INFERENCE_BASE_URL?: string;
	VERDA_INFERENCE_API_KEY?: string;
	DEEPSEEK_API_KEY?: string;
	AI?: unknown;
}

export interface ChatRequest {
	system: string;
	text: string;
	image?: { bytes: ArrayBuffer; mimeType: string };
	/** 0 for answers that should repeat for the same input, like the voice resolver's. */
	temperature?: number;
}

export type LlmProvider = 'verda' | 'deepseek' | 'cloudflare';

export interface ChatAnswer {
	text: string | null;
	finishReason: string | null;
	provider: LlmProvider;
	model: string;
}

interface Deps {
	fetch?: typeof fetch;
	sleep?: (ms: number) => Promise<void>;
}

interface ChatCompletion {
	choices?: { finish_reason?: string; message?: { content?: string | null } }[];
}

const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

function messages(req: ChatRequest) {
	const content = req.image
		? [
				{
					type: 'image_url',
					image_url: { url: `data:${req.image.mimeType};base64,${bytesToBase64(new Uint8Array(req.image.bytes))}` }
				},
				{ type: 'text', text: req.text }
			]
		: req.text;
	return [
		{ role: 'system', content: req.system },
		{ role: 'user', content }
	];
}

function readAnswer(body: ChatCompletion, provider: LlmProvider, model: string): ChatAnswer {
	const choice = body.choices?.[0];
	return { text: choice?.message?.content?.trim() || null, finishReason: choice?.finish_reason ?? null, provider, model };
}

const HTTP_ATTEMPTS = 3;
const RETRYABLE = new Set([429, 500, 502, 503, 504]);

/** An OpenAI-style chat endpoint (Verda, DeepSeek), retried when rate-limited or briefly down. */
async function askHttp(
	target: { url: string; key: string; model: string; provider: LlmProvider; extra: Record<string, unknown> },
	req: ChatRequest,
	deps: Required<Deps>
): Promise<ChatAnswer> {
	for (let attempt = 1; ; attempt++) {
		const res = await deps.fetch(target.url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${target.key}` },
			signal: AbortSignal.timeout(60_000),
			body: JSON.stringify({
				model: target.model,
				max_tokens: 8000,
				response_format: { type: 'json_object' },
				...(req.temperature === undefined ? {} : { temperature: req.temperature }),
				...target.extra,
				messages: messages(req)
			})
		});
		if (res.ok) return readAnswer((await res.json()) as ChatCompletion, target.provider, target.model);
		if (!RETRYABLE.has(res.status) || attempt >= HTTP_ATTEMPTS) {
			throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
		}
		// Honour the server's wait, but briefly: the caller may be inside waitUntil.
		const after = Number(res.headers.get('retry-after'));
		await deps.sleep(Math.min(after > 0 ? after * 1000 : 1000 * 2 ** (attempt - 1), 8000));
	}
}

const WORKERS_AI_ATTEMPTS = 3;

async function askWorkersAi(ai: unknown, req: ChatRequest, deps: Required<Deps>): Promise<ChatAnswer> {
	for (let attempt = 1; ; attempt++) {
		try {
			const out = await (ai as { run(model: string, input: unknown): Promise<unknown> }).run(DEEPSEEK_WORKERS_AI, {
				max_completion_tokens: 8000,
				response_format: { type: 'json_object' },
				reasoning_effort: 'none',
				// Some models keep reasoning at effort 'none'; this switch turns it off.
				chat_template_kwargs: { enable_thinking: false },
				...(req.temperature === undefined ? {} : { temperature: req.temperature }),
				messages: messages(req)
			});
			return readAnswer(out as ChatCompletion, 'cloudflare', DEEPSEEK_WORKERS_AI);
		} catch (e) {
			// 3021: the per-minute limit for this model was reached.
			if (attempt >= WORKERS_AI_ATTEMPTS || !/3021|rate limit|capacity/i.test(messageOf(e))) throw e;
			await deps.sleep(2000 * 2 ** (attempt - 1));
		}
	}
}

/**
 * One JSON answer from DeepSeek, from the first configured provider that
 * answers (Verda, then DeepSeek's API, then Workers AI). Throws only when
 * every configured provider failed, naming each failure.
 */
export async function chatJson(env: LlmEnv, req: ChatRequest, deps: Deps = {}): Promise<ChatAnswer> {
	// Wrapped, because Workers' own fetch throws "Illegal invocation" when it's called as a method, as in d.fetch().
	const send = deps.fetch ?? fetch;
	const d: Required<Deps> = { fetch: (input, init) => send(input, init), sleep: deps.sleep ?? realSleep };
	const attempts: [string, () => Promise<ChatAnswer>][] = [];
	if (env.VERDA_INFERENCE_BASE_URL && env.VERDA_INFERENCE_API_KEY) {
		const url = `${env.VERDA_INFERENCE_BASE_URL.replace(/\/+$/, '')}/v1/chat/completions`;
		const key = env.VERDA_INFERENCE_API_KEY;
		attempts.push(['Verda', () => askHttp({ url, key, model: DEEPSEEK_VERDA, provider: 'verda', extra: {} }, req, d)]);
	}
	if (env.DEEPSEEK_API_KEY) {
		const key = env.DEEPSEEK_API_KEY;
		attempts.push([
			'DeepSeek',
			() =>
				askHttp(
					{
						url: 'https://api.deepseek.com/chat/completions',
						key,
						model: DEEPSEEK_API,
						provider: 'deepseek',
						extra: { reasoning_effort: 'none' }
					},
					req,
					d
				)
		]);
	}
	if (env.AI) attempts.push(['Workers AI', () => askWorkersAi(env.AI, req, d)]);

	const failures: string[] = [];
	for (const [name, ask] of attempts) {
		try {
			return await ask();
		} catch (e) {
			failures.push(`${name}: ${messageOf(e)}`);
		}
	}
	throw new Error(failures.length ? failures.join('; ') : 'No language model configured (Verda, DeepSeek or the AI binding)');
}

/** Parses a JSON answer, tolerating a stray ```json fence. Throws on invalid JSON. */
export const parseJsonAnswer = (text: string): unknown => JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ''));
