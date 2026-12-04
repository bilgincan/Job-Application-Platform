import type { Mock } from 'vitest';

/**
 * Treats a function replaced by vi.mock() as a loosely typed mock, so tests can
 * return partial fixtures (only the fields the code under test reads).
 */
export const asMock = (fn: unknown): Mock => fn as Mock;
