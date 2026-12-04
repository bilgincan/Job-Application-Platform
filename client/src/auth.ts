import { reactive } from 'vue';
import type { Session, User } from './types.ts';

const TOKEN_KEY = 'auth_token';

function readToken(): string | null {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

export const auth = reactive({
  token: readToken(),
  user: null as User | null,
  ready: false,
});

export function setSession({ token, user }: Session): void {
  auth.token = token;
  auth.user = user;
  try { localStorage.setItem(TOKEN_KEY, token); } catch {}
}

export function clearSession(): void {
  auth.token = null;
  auth.user = null;
  try { localStorage.removeItem(TOKEN_KEY); } catch {}
}
