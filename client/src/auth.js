import { reactive } from 'vue';

const TOKEN_KEY = 'auth_token';

function readToken() {
  try { return localStorage.getItem(TOKEN_KEY); } catch { return null; }
}

export const auth = reactive({
  token: readToken(),
  user: null,
  ready: false,
});

export function setSession({ token, user }) {
  auth.token = token;
  auth.user = user;
  try { localStorage.setItem(TOKEN_KEY, token); } catch {}
}

export function clearSession() {
  auth.token = null;
  auth.user = null;
  try { localStorage.removeItem(TOKEN_KEY); } catch {}
}
