import { describe, it, expect } from 'vitest';
import { encrypt, decrypt } from '../../src/services/crypto.ts';

describe('token encryption', () => {
  it('round-trips and does not contain the plain text', () => {
    const enc = encrypt('refresh-token-123');
    expect(enc).not.toContain('refresh-token-123');
    expect(decrypt(enc)).toBe('refresh-token-123');
  });

  it('uses a random IV, so the same input encrypts differently', () => {
    expect(encrypt('same')).not.toBe(encrypt('same'));
  });

  it('rejects tampered data', () => {
    const [iv, tag, data] = encrypt('secret').split('.');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    expect(() => decrypt([iv, tag, flipped.toString('base64')].join('.'))).toThrow();
  });
});
