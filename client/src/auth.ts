import { reactive } from 'vue';
import type { Impersonator, Session, User } from './types.ts';

const TOKEN_KEY = 'auth_token';
// While an admin impersonates a user, the admin's own token waits here
const ADMIN_TOKEN_KEY = 'admin_token';

const read = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key: string, value: string | null) => {
  try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch {}
};

export const auth = reactive({
  token: read(TOKEN_KEY),
  user: null as User | null,
  impersonator: null as Impersonator | null,
  ready: false,
});

export function setSession({ token, user }: Session): void {
  auth.token = token;
  auth.user = user;
  write(TOKEN_KEY, token);
}

export function clearSession(): void {
  auth.token = null;
  auth.user = null;
  auth.impersonator = null;
  write(TOKEN_KEY, null);
  write(ADMIN_TOKEN_KEY, null);
}

/** Switch to a session as another user, keeping the admin's token to return to. */
export function startImpersonation(session: Session, admin: Impersonator): void {
  if (auth.token && !read(ADMIN_TOKEN_KEY)) write(ADMIN_TOKEN_KEY, auth.token);
  auth.impersonator = admin;
  setSession(session);
}

/** Back to the admin's own session. Returns false if there is none (then the user is signed out). */
export function stopImpersonation(): boolean {
  const adminToken = read(ADMIN_TOKEN_KEY);
  write(ADMIN_TOKEN_KEY, null);
  auth.impersonator = null;
  auth.user = null;
  if (!adminToken) {
    clearSession();
    return false;
  }
  auth.token = adminToken;
  write(TOKEN_KEY, adminToken);
  return true;
}
