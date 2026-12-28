import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEEPSEEK_API, DEEPSEEK_VERDA, DEEPSEEK_WORKERS_AI, chatJson } from './llm';

const verdaEnv = { VERDA_INFERENCE_BASE_URL: 'https://verda.example/', VERDA_INFERENCE_API_KEY: 'k' };
const completion = (content: string) => ({ choices: [{ finish_reason: 'stop', message: { content } }] });
const noWait = async () => {};

/** A fetch that answers with each of `replies` (status, body) in turn, recording what was sent. */
function fakeFetch(replies: [number, unknown][]) {
	const sent: { url: string; body: Record<string, unknown> }[] = [];
	const fn = (async (url: string, init: RequestInit) => {
		sent.push({ url, body: JSON.parse(String(init.body)) });
		const [status, body] = replies.shift()!;
		return new Response(JSON.stringify(body), { status });
	}) as unknown as typeof fetch;
	return { fn, sent };
}

describe('chatJson', () => {
	afterEach(() => vi.unstubAllGlobals());

	// Workers throws "Illegal invocation" when its fetch is called as a method
	// of another object; Node doesn't. That sent every call to the last resort.
	it('calls the built-in fetch the way Workers requires', async () => {
		const f = fakeFetch([[200, completion('{}')]]);
		vi.stubGlobal('fetch', function (this: unknown, url: string, init: RequestInit) {
			if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
			return f.fn(url, init);
		});
		expect((await chatJson(verdaEnv, { system: 's', text: 't' })).provider).toBe('verda');
	});

	it('uses Verda when configured', async () => {
		const f = fakeFetch([[200, completion('{"ok":1}')]]);
		const a = await chatJson(verdaEnv, { system: 's', text: 't', temperature: 0 }, { fetch: f.fn, sleep: noWait });
		expect(a).toMatchObject({ text: '{"ok":1}', provider: 'verda', model: DEEPSEEK_VERDA });
		expect(f.sent[0].url).toBe('https://verda.example/v1/chat/completions');
		expect(f.sent[0].body).toMatchObject({ model: DEEPSEEK_VERDA, temperature: 0, response_format: { type: 'json_object' } });
	});

	it('waits and retries when Verda is rate-limited', async () => {
		const f = fakeFetch([[429, {}], [200, completion('{}')]]);
		expect((await chatJson(verdaEnv, { system: 's', text: 't' }, { fetch: f.fn, sleep: noWait })).provider).toBe('verda');
		expect(f.sent).toHaveLength(2);
	});

	it('falls back to the DeepSeek API, with reasoning off, when Verda keeps failing', async () => {
		const f = fakeFetch([[503, {}], [503, {}], [503, {}], [200, completion('{"via":"deepseek"}')]]);
		const a = await chatJson({ ...verdaEnv, DEEPSEEK_API_KEY: 'd' }, { system: 's', text: 't' }, { fetch: f.fn, sleep: noWait });
		expect(a).toMatchObject({ text: '{"via":"deepseek"}', provider: 'deepseek', model: DEEPSEEK_API });
		expect(f.sent[3].url).toBe('https://api.deepseek.com/chat/completions');
		expect(f.sent[3].body).toMatchObject({ model: DEEPSEEK_API, reasoning_effort: 'none' });
	});

	it('falls back to Workers AI when Verda keeps failing', async () => {
		const f = fakeFetch([[503, {}], [503, {}], [503, {}]]);
		const ai = { run: async (model: string) => (model === DEEPSEEK_WORKERS_AI ? completion('{"via":"cf"}') : null) };
		const a = await chatJson({ ...verdaEnv, AI: ai }, { system: 's', text: 't' }, { fetch: f.fn, sleep: noWait });
		expect(a).toMatchObject({ text: '{"via":"cf"}', provider: 'cloudflare' });
	});

	it('retries Workers AI on its rate-limit error, and reports every failure when all fail', async () => {
		let calls = 0;
		const ai = {
			run: async () => {
				calls++;
				throw new Error('3021: rate limiting: inference request per min rate reached');
			}
		};
		await expect(chatJson({ AI: ai }, { system: 's', text: 't' }, { sleep: noWait })).rejects.toThrow(/Workers AI: 3021/);
		expect(calls).toBe(3);
		await expect(chatJson({}, { system: 's', text: 't' })).rejects.toThrow(/No language model configured/);
	});
});
