import { vi, type Mock } from 'vitest';

/**
 * Treats a function replaced by vi.mock() as a loosely typed mock, so tests can
 * return partial fixtures (only the fields the code under test reads).
 */
export const asMock = (fn: unknown): Mock => fn as Mock;

/** An LLMClient whose methods are mocks; results default to an empty successful answer. */
export function fakeLlmClient(model = 'test-model') {
  return {
    provider: 'anthropic' as const,
    model,
    generateStructured: vi.fn(),
    webResearch: vi.fn(),
  };
}

/** A StructuredResult with defaults for the fields a test doesn't care about. */
export const structured = (output: unknown, overrides: Record<string, unknown> = {}) => ({
  output, stopReason: 'end', model: 'test-model', usage: { inputTokens: 10, outputTokens: 5 }, ...overrides,
});
