// Minimal Gmail client: Google OAuth 2.0 (authorization code flow) and the
// read-only parts of the Gmail REST API this app needs.
import { config } from '../config.ts';

export const GMAIL_SCOPE = 'https://www.googleapis.com/auth/gmail.readonly';
const g = config.google;

export class GmailError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = 'gmail_error') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Response of Google's token endpoint (success or error). */
interface TokenResponse {
  access_token: string;
  refresh_token?: string;
  scope?: string;
  expires_in?: number;
  error?: string;
}

/** The parts of a Gmail API message this app reads. */
export interface GmailMessagePart {
  mimeType?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: GmailMessagePart[];
}

export interface GmailMessage {
  id: string;
  threadId?: string;
  snippet?: string;
  internalDate?: string;
  payload?: GmailMessagePart;
}

export interface ParsedEmail {
  id: string;
  threadId?: string;
  from: string;
  subject: string;
  date: Date;
  text: string;
}

export const gmailConfigured = (): boolean => Boolean(g.clientId && g.clientSecret);

export function buildAuthUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: g.clientId,
    redirect_uri: g.redirectUri,
    response_type: 'code',
    scope: GMAIL_SCOPE,
    access_type: 'offline', // we need a refresh token for later syncs
    prompt: 'consent', // always return a refresh token, even on reconnect
    include_granted_scopes: 'true',
    state,
  });
  return `${g.authUrl}?${params}`;
}

async function tokenRequest(params: Record<string, string>): Promise<TokenResponse> {
  let res: Response;
  try {
    res = await fetch(g.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: g.clientId, client_secret: g.clientSecret, ...params }),
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new GmailError('Could not reach Google. Check your internet connection.');
  }
  const body = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!res.ok) {
    if (body.error === 'invalid_grant') {
      throw new GmailError('Gmail access has expired or was revoked. Please connect Gmail again.', 409, 'reconnect');
    }
    throw new GmailError(`Google sign-in failed (${body.error || res.status}).`, 502);
  }
  return body;
}

/** Exchange the code from the consent screen for tokens. */
export async function exchangeCode(code: string): Promise<TokenResponse & { refresh_token: string }> {
  const tokens = await tokenRequest({ code, redirect_uri: g.redirectUri, grant_type: 'authorization_code' });
  const { refresh_token } = tokens;
  if (!refresh_token) throw new GmailError('Google did not return a refresh token. Please try connecting again.');
  if (!String(tokens.scope || '').split(' ').includes(GMAIL_SCOPE)) {
    throw new GmailError('Gmail read access was not granted. Please allow it on the Google consent screen.', 400, 'scope');
  }
  return { ...tokens, refresh_token };
}

export async function refreshAccessToken(refreshToken: string): Promise<string> {
  const { access_token } = await tokenRequest({ refresh_token: refreshToken, grant_type: 'refresh_token' });
  return access_token;
}

export async function revokeToken(token: string): Promise<void> {
  await fetch(`${g.revokeUrl}?token=${encodeURIComponent(token)}`, { method: 'POST', signal: AbortSignal.timeout(10000) }).catch(() => {});
}

/** Small authenticated Gmail API helper bound to one access token. */
export function gmailApi(accessToken: string) {
  async function get<T>(path: string): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${g.gmailApiUrl}${path}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(20000),
      });
    } catch {
      throw new GmailError('Could not reach Gmail. Check your internet connection.');
    }
    if (res.status === 401) throw new GmailError('Gmail access has expired. Please connect Gmail again.', 409, 'reconnect');
    if (res.status === 429) throw new GmailError('Gmail rate limit reached. Try again in a minute.', 429);
    if (!res.ok) throw new GmailError(`Gmail returned an error (${res.status}).`);
    return res.json() as Promise<T>;
  }

  return {
    profile: () => get<{ emailAddress: string }>('/users/me/profile'),
    async listMessageIds(query: string, max: number): Promise<string[]> {
      const ids: string[] = [];
      let pageToken: string | undefined;
      do {
        const params = new URLSearchParams({ q: query, maxResults: String(Math.min(100, max - ids.length)) });
        if (pageToken) params.set('pageToken', pageToken);
        const page = await get<{ messages?: { id: string }[]; nextPageToken?: string }>(`/users/me/messages?${params}`);
        ids.push(...(page.messages || []).map((m) => m.id));
        pageToken = page.nextPageToken;
      } while (pageToken && ids.length < max);
      return ids;
    },
    getMessage: (id: string) => get<GmailMessage>(`/users/me/messages/${encodeURIComponent(id)}?format=full`),
  };
}

// ---- Message parsing ------------------------------------------------------

const b64url = (data: string) => Buffer.from(String(data).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*/g, '\n\n')
    .trim();
}

/** Depth-first search for a part with the given type that has a body; returns its decoded data. */
function findPartData(part: GmailMessagePart | undefined, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && part.body?.data) return part.body.data;
  for (const child of part.parts || []) {
    const found = findPartData(child, mime);
    if (found) return found;
  }
  return null;
}

/** Turn a Gmail API message into { id, threadId, from, subject, date, text }. */
export function parseMessage(msg: GmailMessage): ParsedEmail {
  const headers: Record<string, string> = Object.fromEntries((msg.payload?.headers || []).map((h) => [h.name.toLowerCase(), h.value]));
  const plain = findPartData(msg.payload, 'text/plain');
  const html = findPartData(msg.payload, 'text/html');
  let text = plain ? b64url(plain) : html ? htmlToText(b64url(html)) : msg.snippet || '';
  text = text.replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return {
    id: msg.id,
    threadId: msg.threadId,
    from: headers.from || '',
    subject: headers.subject || '(no subject)',
    date: new Date(Number(msg.internalDate) || headers.date || Date.now()),
    text,
  };
}
