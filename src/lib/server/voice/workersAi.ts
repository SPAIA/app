/**
 * The slice of the Workers AI binding this app uses. Typed loosely on
 * purpose: the installed @cloudflare/workers-types may not list every model
 * id, and each caller validates the response shape itself.
 */
export interface WorkersAI {
	run(model: string, input: Record<string, unknown>): Promise<unknown>;
}
