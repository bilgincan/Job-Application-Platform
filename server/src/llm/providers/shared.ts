// Helpers for the providers that are called over plain HTTP (OpenAI, Gemini, Ollama).
import { z } from 'zod';
import { LlmError, httpError, type ProviderInfo } from '../errors.ts';
import type { ContentPart, Effort, Source } from '../types.ts';

const TIMEOUT_MS = 5 * 60 * 1000;

/** JSON Schema for a Zod schema, in the form the APIs accept. */
export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const { $schema, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

/** Parse the model's JSON answer and check it against the schema; null if it doesn't fit. */
export function parseStructured<T>(schema: z.ZodType<T>, text: string): T | null {
  try {
    const result = schema.safeParse(JSON.parse(text));
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

export const toParts = (content: string | ContentPart[]): ContentPart[] =>
  typeof content === 'string' ? [{ type: 'text', text: content }] : content;

/** Document text as a text part, marked so the model can tell it from instructions. */
export const documentText = (text: string) => `<document>\n${text}\n</document>`;

/** Effort for APIs that only know low / medium / high. */
export const threeLevelEffort = (effort: Effort): 'low' | 'medium' | 'high' =>
  effort === 'xhigh' || effort === 'max' ? 'high' : effort;

/** Add a source once, keeping at most 10. */
export function addSource(sources: Map<string, string>, url: string | undefined, title: string | undefined) {
  if (url && !sources.has(url) && sources.size < 10) sources.set(url, title || url);
}
export const sourceList = (sources: Map<string, string>): Source[] => [...sources].map(([url, title]) => ({ url, title }));

interface PostOptions {
  headers?: Record<string, string>;
  provider: ProviderInfo;
  /** Shown when the server can't be reached */
  unreachable?: string;
}

/** POST JSON and return the JSON answer; HTTP and network errors become LlmErrors. */
export async function postJson<T>(url: string, body: unknown, { headers = {}, provider, unreachable }: PostOptions): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new LlmError(unreachable ?? 'Could not reach the AI service. Check your internet connection.', 502);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw httpError(res.status, errorDetail(data), provider);
  return data as T;
}

/** The error message in an API error body (OpenAI/Gemini: { error: { message } }, Ollama: { error: "…" }). */
function errorDetail(data: unknown): string {
  const error = (data as { error?: unknown })?.error;
  if (typeof error === 'string') return error;
  if (error && typeof error === 'object' && 'message' in error) return String(error.message);
  return '';
}
