// Local models via Ollama's chat API (no key needed). Structured output uses the
// `format` JSON schema. Ollama cannot read PDFs or search the web.
import { LlmError, type ProviderInfo } from '../errors.ts';
import { documentText, jsonSchemaFor, parseStructured, postJson, toParts } from './shared.ts';
import type { ContentPart, LLMClient, StructuredRequest, StructuredResult, WebResearchResult } from '../types.ts';

interface OllamaChatResponse {
  model?: string;
  message?: { content?: string };
  done_reason?: string;
  prompt_eval_count?: number;
  eval_count?: number;
}

export class OllamaClient implements LLMClient {
  readonly provider = 'ollama' as const;
  readonly model: string;
  private baseUrl: string;

  constructor({ model, baseUrl = 'http://127.0.0.1:11434' }: { model: string; baseUrl?: string }) {
    this.model = model;
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  private info(): ProviderInfo {
    return { label: 'Ollama', keyVar: '', model: this.model };
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const res = await postJson<OllamaChatResponse>(`${this.baseUrl}/api/chat`, {
      model: this.model,
      stream: false,
      format: jsonSchemaFor(req.schema),
      options: { num_predict: req.maxTokens },
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: toText(req.content) },
      ],
    }, {
      provider: this.info(),
      unreachable: `Could not reach Ollama at ${this.baseUrl}. Is it running (ollama serve)? Check OLLAMA_URL in server/.env.`,
    });
    const stop = res.done_reason === 'length' ? 'max_tokens' : 'end';
    return {
      output: stop === 'end' ? parseStructured(req.schema, res.message?.content ?? '') : null,
      stopReason: stop,
      model: res.model || this.model,
      usage: { inputTokens: res.prompt_eval_count ?? 0, outputTokens: res.eval_count ?? 0 },
    };
  }

  async webResearch(): Promise<WebResearchResult> {
    throw new LlmError('Web research is not available with Ollama. Use Anthropic, OpenAI or Gemini (LLM_PROVIDER) to research companies.', 501);
  }
}

function toText(content: string | ContentPart[]): string {
  return toParts(content).map((part) => {
    if (part.type === 'pdf') {
      throw new LlmError('Ollama cannot read PDF files. Upload the CV as DOCX or TXT, or use another AI provider (LLM_PROVIDER).', 400);
    }
    return part.type === 'document' ? documentText(part.text) : part.text;
  }).join('\n\n');
}
