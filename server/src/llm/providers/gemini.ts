// Google Gemini via the Generative Language REST API (generateContent).
// Structured output uses responseJsonSchema; company research uses Google Search grounding.
import type { ProviderInfo } from '../errors.ts';
import { addSource, documentText, jsonSchemaFor, parseStructured, postJson, sourceList, toParts } from './shared.ts';
import type {
  ContentPart, LLMClient, StopReason, StructuredRequest, StructuredResult, TokenUsage, WebResearchRequest, WebResearchResult,
} from '../types.ts';

/** The parts of a generateContent answer this adapter reads. */
interface GeminiResponse {
  modelVersion?: string;
  promptFeedback?: { blockReason?: string };
  candidates?: {
    finishReason?: string;
    content?: { parts?: { text?: string; thought?: boolean }[] };
    groundingMetadata?: { webSearchQueries?: string[]; groundingChunks?: { web?: { uri?: string; title?: string } }[] };
  }[];
  usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
}

export class GeminiClient implements LLMClient {
  readonly provider = 'gemini' as const;
  readonly model: string;
  private apiKey: string;
  private baseUrl: string;

  constructor({ apiKey, model, baseUrl = 'https://generativelanguage.googleapis.com/v1beta' }: { apiKey: string; model: string; baseUrl?: string }) {
    this.apiKey = apiKey;
    this.model = model;
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private info(): ProviderInfo {
    return { label: 'Gemini', keyVar: 'GEMINI_API_KEY', model: this.model };
  }

  private call(body: Record<string, unknown>): Promise<GeminiResponse> {
    return postJson<GeminiResponse>(`${this.baseUrl}/models/${encodeURIComponent(this.model)}:generateContent`, body, {
      headers: { 'x-goog-api-key': this.apiKey },
      provider: this.info(),
      unreachable: 'Could not reach Gemini. Check your internet connection.',
    });
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const res = await this.call({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: toGeminiParts(req.content) }],
      generationConfig: {
        maxOutputTokens: req.maxTokens,
        responseMimeType: 'application/json',
        responseJsonSchema: jsonSchemaFor(req.schema),
      },
    });
    const stop = stopReason(res);
    return {
      output: stop === 'end' ? parseStructured(req.schema, answerText(res)) : null,
      stopReason: stop,
      model: res.modelVersion || this.model,
      usage: usageOf(res),
    };
  }

  /** Google Search grounding. Gemini decides how many searches to run (maxSearches is not supported). */
  async webResearch(req: WebResearchRequest): Promise<WebResearchResult> {
    const res = await this.call({
      systemInstruction: { parts: [{ text: req.system }] },
      contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
      tools: [{ google_search: {} }],
      generationConfig: { maxOutputTokens: req.maxTokens },
    });
    const grounding = res.candidates?.[0]?.groundingMetadata;
    const sources = new Map<string, string>();
    for (const chunk of grounding?.groundingChunks ?? []) addSource(sources, chunk.web?.uri, chunk.web?.title);
    return {
      text: answerText(res),
      sources: sourceList(sources),
      searches: grounding?.webSearchQueries?.length ?? 0,
      searchErrors: [],
      stopReason: stopReason(res),
      model: res.modelVersion || this.model,
      usage: usageOf(res),
    };
  }
}

function toGeminiParts(content: string | ContentPart[]) {
  return toParts(content).map((part) => {
    if (part.type === 'pdf') return { inlineData: { mimeType: 'application/pdf', data: part.data } };
    if (part.type === 'document') return { text: documentText(part.text) };
    return { text: part.text };
  });
}

/** The answer without "thought" parts. */
const answerText = (res: GeminiResponse) =>
  (res.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? '').join('');

function stopReason(res: GeminiResponse): StopReason {
  if (res.promptFeedback?.blockReason) return 'refusal';
  const reason = res.candidates?.[0]?.finishReason;
  if (!reason || reason === 'STOP') return 'end';
  if (reason === 'MAX_TOKENS') return 'max_tokens';
  return 'refusal'; // SAFETY, RECITATION, PROHIBITED_CONTENT, BLOCKLIST…
}

const usageOf = (res: GeminiResponse): TokenUsage => ({
  inputTokens: res.usageMetadata?.promptTokenCount ?? 0,
  outputTokens: (res.usageMetadata?.candidatesTokenCount ?? 0) + (res.usageMetadata?.thoughtsTokenCount ?? 0),
});
