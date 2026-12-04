// OpenAI (GPT) via the Responses API over HTTP. Structured output uses a strict
// JSON schema; company research uses the built-in web_search tool.
// OPENAI_BASE_URL can point at another server that speaks the same API.
import type { ProviderInfo } from '../errors.ts';
import {
  addSource, documentText, jsonSchemaFor, parseStructured, postJson, sourceList, threeLevelEffort, toParts,
} from './shared.ts';
import type {
  ContentPart, Effort, LLMClient, StopReason, StructuredRequest, StructuredResult, TokenUsage, WebResearchRequest, WebResearchResult,
} from '../types.ts';

/** The parts of a Responses API answer this adapter reads. */
interface OpenAiResponse {
  model?: string;
  status?: string;
  incomplete_details?: { reason?: string } | null;
  output?: OutputItem[];
  usage?: { input_tokens?: number; output_tokens?: number };
}
type OutputItem =
  | { type: 'message'; content?: MessageContent[] }
  | { type: 'web_search_call'; status?: string }
  | { type: string };
type MessageContent =
  | { type: 'output_text'; text: string; annotations?: { type: string; url?: string; title?: string }[] }
  | { type: 'refusal'; refusal: string };

export class OpenAiClient implements LLMClient {
  readonly provider = 'openai' as const;
  readonly model: string;
  private apiKey: string;
  private baseUrl: string;

  constructor({ apiKey, model, baseUrl = 'https://api.openai.com/v1' }: { apiKey: string; model: string; baseUrl?: string }) {
    this.apiKey = apiKey;
    this.model = model;
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private info(): ProviderInfo {
    return { label: 'OpenAI', keyVar: 'OPENAI_API_KEY', model: this.model };
  }

  private call(body: Record<string, unknown>, effort: Effort): Promise<OpenAiResponse> {
    return postJson<OpenAiResponse>(`${this.baseUrl}/responses`, { model: this.model, store: false, ...this.reasoning(effort), ...body }, {
      headers: { Authorization: `Bearer ${this.apiKey}` },
      provider: this.info(),
      unreachable: 'Could not reach OpenAI. Check your internet connection.',
    });
  }

  /** Only reasoning models (GPT-5 family, o-series) accept an effort setting. */
  private reasoning(effort: Effort) {
    return /^(gpt-5|o\d)/i.test(this.model) ? { reasoning: { effort: threeLevelEffort(effort) } } : {};
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const res = await this.call({
      instructions: req.system,
      input: [{ role: 'user', content: toInput(req.content) }],
      max_output_tokens: req.maxTokens,
      text: { format: { type: 'json_schema', name: req.schemaName, schema: jsonSchemaFor(req.schema), strict: true } },
    }, req.effort);
    const { text, refused } = readMessages(res);
    const stop = refused ? 'refusal' : stopReason(res);
    return {
      output: stop === 'end' ? parseStructured(req.schema, text) : null,
      stopReason: stop,
      model: res.model || this.model,
      usage: usageOf(res),
    };
  }

  async webResearch(req: WebResearchRequest): Promise<WebResearchResult> {
    const res = await this.call({
      instructions: req.system,
      input: req.prompt,
      tools: [{ type: 'web_search' }],
      max_tool_calls: req.maxSearches,
      max_output_tokens: req.maxTokens,
    }, req.effort);
    const { text, refused, sources } = readMessages(res);
    const calls = (res.output ?? []).filter((o): o is { type: 'web_search_call'; status?: string } => o.type === 'web_search_call');
    return {
      text,
      sources: sourceList(sources),
      searches: calls.length,
      searchErrors: calls.filter((c) => c.status === 'failed').map(() => 'failed'),
      stopReason: refused ? 'refusal' : stopReason(res),
      model: res.model || this.model,
      usage: usageOf(res),
    };
  }
}

function toInput(content: string | ContentPart[]) {
  return toParts(content).map((part) => {
    if (part.type === 'pdf') return { type: 'input_file', filename: 'document.pdf', file_data: `data:application/pdf;base64,${part.data}` };
    if (part.type === 'document') return { type: 'input_text', text: documentText(part.text) };
    return { type: 'input_text', text: part.text };
  });
}

/** Joined answer text, whether the model refused, and cited pages. */
function readMessages(res: OpenAiResponse) {
  let text = '';
  let refused = false;
  const sources = new Map<string, string>();
  for (const item of res.output ?? []) {
    if (item.type !== 'message' || !('content' in item)) continue;
    for (const c of item.content ?? []) {
      if (c.type === 'refusal') refused = true;
      if (c.type === 'output_text') {
        text += c.text;
        for (const a of c.annotations ?? []) if (a.type === 'url_citation') addSource(sources, a.url, a.title);
      }
    }
  }
  return { text, refused, sources };
}

function stopReason(res: OpenAiResponse): StopReason {
  if (res.status !== 'incomplete') return 'end';
  return res.incomplete_details?.reason === 'content_filter' ? 'refusal' : 'max_tokens';
}

const usageOf = (res: OpenAiResponse): TokenUsage =>
  ({ inputTokens: res.usage?.input_tokens ?? 0, outputTokens: res.usage?.output_tokens ?? 0 });
