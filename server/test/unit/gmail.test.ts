import { describe, it, expect, vi } from 'vitest';
import {
  gmailConfigured, buildAuthUrl, exchangeCode, refreshAccessToken, revokeToken, gmailApi, parseMessage, GMAIL_SCOPE,
} from '../../src/services/gmail.ts';
import { jsonResponse } from '../helpers.ts';

const b64 = (s: string) => Buffer.from(s).toString('base64url');

describe('OAuth helpers', () => {
  it('is configured from env', () => {
    expect(gmailConfigured()).toBe(true);
  });

  it('builds a consent URL for offline, read-only access', () => {
    const url = new URL(buildAuthUrl('state-123'));
    expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: 'test-client-id', scope: GMAIL_SCOPE, access_type: 'offline', prompt: 'consent', state: 'state-123', response_type: 'code',
    });
  });

  it('exchanges a code and requires a refresh token and the Gmail scope', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ access_token: 'at', refresh_token: 'rt', scope: `openid ${GMAIL_SCOPE}` }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(exchangeCode('code-1')).resolves.toMatchObject({ refresh_token: 'rt' });
    const body = new URLSearchParams(fetchMock.mock.calls[0][1].body);
    expect(Object.fromEntries(body)).toMatchObject({ code: 'code-1', grant_type: 'authorization_code', client_secret: 'test-client-secret' });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ access_token: 'at', scope: GMAIL_SCOPE })));
    await expect(exchangeCode('c')).rejects.toThrow(/refresh token/);

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ access_token: 'at', refresh_token: 'rt', scope: 'openid' })));
    await expect(exchangeCode('c')).rejects.toMatchObject({ code: 'scope' });
  });

  it('maps token errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'invalid_grant' }, { status: 400 })));
    await expect(refreshAccessToken('rt')).rejects.toMatchObject({ code: 'reconnect', status: 409 });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ error: 'server_error' }, { status: 500 })));
    await expect(refreshAccessToken('rt')).rejects.toThrow(/server_error/);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await expect(refreshAccessToken('rt')).rejects.toThrow(/Could not reach Google/);
  });

  it('refreshes access tokens and revokes without throwing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({ access_token: 'new-at' })));
    await expect(refreshAccessToken('rt')).resolves.toBe('new-at');

    const fetchMock = vi.fn().mockRejectedValue(new Error('down'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(revokeToken('rt')).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/revoke?token=rt');
  });
});

describe('gmailApi', () => {
  it('lists message ids across pages up to the limit', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ messages: [{ id: 'a' }, { id: 'b' }], nextPageToken: 'p2' }))
      .mockResolvedValueOnce(jsonResponse({ messages: [{ id: 'c' }] }));
    vi.stubGlobal('fetch', fetchMock);
    const ids = await gmailApi('token').listMessageIds('after:1', 10);
    expect(ids).toEqual(['a', 'b', 'c']);
    expect(fetchMock.mock.calls[1][0]).toContain('pageToken=p2');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer token');
  });

  it('returns profile and messages, and maps HTTP errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => jsonResponse({ emailAddress: 'me@gmail.com' })));
    await expect(gmailApi('t').profile()).resolves.toEqual({ emailAddress: 'me@gmail.com' });
    await expect(gmailApi('t').getMessage('x')).resolves.toBeTruthy();

    for (const [status, match] of [[401, /expired/], [429, /rate limit/], [500, /\(500\)/]] as const) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, { status })));
      await expect(gmailApi('t').profile()).rejects.toThrow(match);
    }
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('offline')));
    await expect(gmailApi('t').profile()).rejects.toThrow(/Could not reach Gmail/);
  });
});

describe('parseMessage', () => {
  const headers = [{ name: 'From', value: 'HR <hr@acme.example>' }, { name: 'Subject', value: 'Interview' }];

  it('reads plain text bodies and headers', () => {
    const m = parseMessage({ id: '1', threadId: 't', internalDate: String(Date.parse('2026-12-01T10:00:00Z')), payload: { mimeType: 'text/plain', headers, body: { data: b64('Hello\r\n\n\n\nthere') } } });
    expect(m).toMatchObject({ id: '1', threadId: 't', from: 'HR <hr@acme.example>', subject: 'Interview', text: 'Hello\n\nthere' });
    expect(m.date.toISOString()).toBe('2026-12-01T10:00:00.000Z');
  });

  it('prefers text/plain in nested multipart and converts HTML otherwise', () => {
    const nested = { mimeType: 'multipart/mixed', headers, parts: [{ mimeType: 'multipart/alternative', parts: [
      { mimeType: 'text/html', body: { data: b64('<p>html</p>') } },
      { mimeType: 'text/plain', body: { data: b64('plain wins') } },
    ] }] };
    expect(parseMessage({ id: '2', payload: nested }).text).toBe('plain wins');

    const html = { mimeType: 'text/html', headers, body: { data: b64('<html><head><style>p{}</style></head><body><p>Hi &amp; welcome</p><br>Next&nbsp;line<script>x()</script></body></html>') } };
    expect(parseMessage({ id: '3', payload: html }).text).toBe('Hi & welcome\n\nNext line');
  });

  it('falls back to the snippet and default subject', () => {
    const m = parseMessage({ id: '4', snippet: 'short preview', payload: { mimeType: 'multipart/mixed', headers: [] } });
    expect(m.text).toBe('short preview');
    expect(m.subject).toBe('(no subject)');
  });
});
