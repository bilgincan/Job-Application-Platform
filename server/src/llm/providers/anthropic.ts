// Anthropic Claude via the official SDK. Uses structured outputs, server-side
// fallbacks (a declined request is retried on a fallback model) and the
// server-side web search tool.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import type {
  BetaContentBlock, BetaContentBlockParam, BetaMessage, BetaMessageParam,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { LlmError } from '../errors.ts';
import { addSource, sourceList, toParts } from './shared.ts';
import type {
  ContentPart, LLMClient, StopReason, StructuredRequest, StructuredResult, TokenUsage, WebResearchRequest, WebResearchResult,
} from '../types.ts';

const BETAS = ['server-side-fallback-2026-07-01'];
/** How often a paused web search turn is resumed. */
const MAX_CONTINUES = 3;

/** The parts of the SDK client this adapter uses (lets tests pass a fake). */
export type AnthropicSdk = Pick<Anthropic, 'beta'>;

export class AnthropicClient implements LLMClient {
  readonly provider = 'anthropic' as const;
  readonly model: string;
  private sdk: AnthropicSdk;

  constructor({ apiKey, model, sdk }: { apiKey: string; model: string; sdk?: AnthropicSdk }) {
    this.model = model;
    this.sdk = sdk ?? new Anthropic({ apiKey, timeout: 5 * 60 * 1000, maxRetries: 2 });
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    try {
      const response = await this.sdk.beta.messages.parse({
        model: this.model,
        max_tokens: req.maxTokens,
        betas: BETAS,
        fallbacks: 'default',
        output_config: { effort: req.effort, format: betaZodOutputFormat(req.schema) },
        system: req.system,
        messages: [{ role: 'user', content: typeof req.content === 'string' ? req.content : toBlocks(req.content) }],
      });
      return {
        output: (response.parsed_output ?? null) as T | null,
        stopReason: stopReason(response.stop_reason),
        model: response.model,
        usage: usageOf(response),
      };
    } catch (err) {
      throw mapAnthropicError(err, this.model) ?? err;
    }
  }

  async webResearch(req: WebResearchRequest): Promise<WebResearchResult> {
    try {
      const messages: BetaMessageParam[] = [{ role: 'user', content: req.prompt }];
      const content: BetaContentBlock[] = [];
      const responses: BetaMessage[] = [];
      for (let i = 0; i <= MAX_CONTINUES; i++) {
        const response = await this.sdk.beta.messages.create({
          model: this.model,
          max_tokens: req.maxTokens,
          betas: BETAS,
          fallbacks: 'default',
          output_config: { effort: req.effort },
          system: req.system,
          tools: [{ type: 'web_search_20260209', name: 'web_search', max_uses: req.maxSearches }],
          messages,
        });
        content.push(...response.content);
        responses.push(response);
        if (response.stop_reason !== 'pause_turn') break;
        messages.push({ role: 'assistant', content: response.content }); // resume where the server left off
      }
      const last = responses.at(-1)!;
      return {
        text: content.map((b) => (b.type === 'text' ? b.text : '')).join(''),
        sources: collectSources(content),
        searches: content.filter((b) => b.type === 'server_tool_use' && b.name === 'web_search').length,
        searchErrors: content.flatMap((b) =>
          b.type === 'web_search_tool_result' && !Array.isArray(b.content) ? [String(b.content?.error_code)] : []
        ),
        stopReason: stopReason(last.stop_reason),
        model: last.model,
        usage: responses.reduce<TokenUsage>(
          (u, r) => ({ inputTokens: u.inputTokens + r.usage.input_tokens, outputTokens: u.outputTokens + r.usage.output_tokens }),
          { inputTokens: 0, outputTokens: 0 }
        ),
      };
    } catch (err) {
      throw mapAnthropicError(err, this.model) ?? err;
    }
  }
}

function toBlocks(content: ContentPart[]): BetaContentBlockParam[] {
  return toParts(content).map((part): BetaContentBlockParam => {
    if (part.type === 'pdf') return { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: part.data } };
    if (part.type === 'document') return { type: 'document', source: { type: 'text', media_type: 'text/plain', data: part.text } };
    return { type: 'text', text: part.text };
  });
}

function stopReason(reason: string | null | undefined): StopReason {
  if (reason === 'refusal') return 'refusal';
  if (reason === 'max_tokens') return 'max_tokens';
  return 'end';
}

const usageOf = (r: { usage: { input_tokens: number; output_tokens: number } }): TokenUsage =>
  ({ inputTokens: r.usage.input_tokens, outputTokens: r.usage.output_tokens });

/** Cited pages if there are any, otherwise the search results. */
function collectSources(content: BetaContentBlock[]) {
  const cited = new Map<string, string>();
  const found = new Map<string, string>();
  for (const block of content) {
    if (block.type === 'text') {
      for (const c of block.citations || []) if ('url' in c) addSource(cited, c.url, c.title ?? undefined);
    }
    if (block.type === 'web_search_tool_result' && Array.isArray(block.content)) {
      for (const r of block.content) addSource(found, r.url, r.title);
    }
  }
  return sourceList(cited.size ? cited : found);
}

/** Translate SDK errors into messages that make sense in the UI; null if it isn't an SDK error. */
export function mapAnthropicError(err: unknown, model: string): LlmError | null {
  if (err instanceof LlmError) return err;
  if (err instanceof Anthropic.AuthenticationError) {
    return new LlmError('The Anthropic API key is invalid. Check ANTHROPIC_API_KEY in server/.env.', 503);
  }
  if (err instanceof Anthropic.PermissionDeniedError) {
    return new LlmError('The Anthropic API key does not have access to this model.', 503);
  }
  if (err instanceof Anthropic.NotFoundError) {
    return new LlmError(`Model "${model}" was not found. Check LLM_MODEL in server/.env.`, 503);
  }
  if (err instanceof Anthropic.RateLimitError) {
    return new LlmError('The AI service is rate limited right now. Please try again in a minute.', 429);
  }
  if (err instanceof Anthropic.BadRequestError) {
    return new LlmError(`The AI service rejected the request: ${err.message}`, 400);
  }
  if (err instanceof Anthropic.APIConnectionError) {
    return new LlmError('Could not reach the AI service. Check your internet connection.', 502);
  }
  if (err instanceof Anthropic.APIError) {
    return new LlmError(`The AI service returned an error (${err.status}). Please try again.`, 502);
  }
  return null;
}
