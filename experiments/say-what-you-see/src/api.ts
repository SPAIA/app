import type { Lang } from '../data/items';
import type { Confidence } from '../../../src/lib/voice/resolve';
import type { Verdict } from '../worker/score';

export interface RunItem {
	id: string;
	kind: 'photo' | 'name';
	text: string | null;
}
export interface Run {
	id: string;
	token: string;
	items: RunItem[];
}
export interface ResultItem extends RunItem {
	truth: { name: string; common: string | null };
	state: 'done' | 'pending' | 'failed' | 'skipped';
	transcript: string | null;
	heard: { name: string; rank: string; common: string | null; confidence: Confidence | null } | null;
	verdict: Verdict | null;
	likeness: number | null;
	selfOk: boolean | null;
	credit: { text: string; url: string } | null;
}
export interface Result {
	number: number | null;
	people: number;
	items: ResultItem[];
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
	const res = await fetch(`/api/${path}`, init);
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	return res.json() as Promise<T>;
}
const as = (run: Run) => ({ 'x-run-token': run.token });

export const getPeople = () => call<{ people: number }>('stats').then((s) => s.people);
export const startRun = (lang: Lang, test: boolean) =>
	call<Run>('runs', { method: 'POST', body: JSON.stringify({ lang, agreed: true, test }) });
export const sendAnswer = (run: Run, item: string, wav: Blob | null) =>
	call(`runs/${run.id}/answers/${item}`, {
		method: 'PUT',
		headers: { ...as(run), 'Content-Type': wav ? 'audio/wav' : 'application/json' },
		body: wav ?? '{}'
	});
export const finishRun = (run: Run) => call(`runs/${run.id}/finish`, { method: 'POST', headers: as(run) });
export const getResult = (run: Run) => call<Result>(`runs/${run.id}`, { headers: as(run) });
export const sendVerdict = (run: Run, item: string, ok: boolean) =>
	call(`runs/${run.id}/verdict`, { method: 'POST', headers: as(run), body: JSON.stringify({ item, ok }) });
export const deleteRun = (run: Run) => call(`runs/${run.id}`, { method: 'DELETE', headers: as(run) });
