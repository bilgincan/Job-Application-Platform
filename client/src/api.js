import { auth, clearSession } from './auth.js';

async function send(path, options = {}) {
  const headers = { ...options.headers };
  if (auth.token) headers.Authorization = `Bearer ${auth.token}`;
  const res = await fetch(`/api${path}`, { ...options, headers });
  if (res.status === 401 && auth.token) clearSession(); // token expired or invalid
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res;
}

async function request(path, options = {}) {
  const res = await send(path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  return res.status === 204 ? null : res.json();
}

const json = (method, path, body) => request(path, { method, body: JSON.stringify(body) });

export const api = {
  health: () => request('/health'),

  register: (name, email, password) => json('POST', '/auth/register', { name, email, password }),
  login: (email, password) => json('POST', '/auth/login', { email, password }),
  me: () => request('/auth/me'),

  llmStatus: () => request('/llm/status'),
  analyzeDocument: (id) => json('POST', `/documents/${id}/analyze`, {}),
  importProfile: (data) => json('POST', '/profile/import', data),

  githubPreview: (github) => json('POST', '/profile/github/preview', { github }),

  getProfile: () => request('/profile'),
  updateProfile: (data) => json('PUT', '/profile', data),
  addEntry: (section, data) => json('POST', `/profile/${section}`, data),
  updateEntry: (section, id, data) => json('PUT', `/profile/${section}/${id}`, data),
  deleteEntry: (section, id) => request(`/profile/${section}/${id}`, { method: 'DELETE' }),

  listApplications: () => request('/applications'),
  addApplication: (data) => json('POST', '/applications', data),
  updateApplication: (id, data) => json('PUT', `/applications/${id}`, data),
  setApplicationStatus: (id, status) => json('PATCH', `/applications/${id}/status`, { status }),
  deleteApplication: (id) => request(`/applications/${id}`, { method: 'DELETE' }),

  gmailStatus: () => request('/gmail/status'),
  gmailConnectUrl: () => request('/gmail/connect'),
  gmailDisconnect: (deleteData) => json('POST', '/gmail/disconnect', { deleteData }),
  gmailSync: () => json('POST', '/gmail/sync', {}),
  emailEvents: (status = 'pending') => request(`/gmail/events?status=${status}`),
  applyEmailEvent: (id) => json('POST', `/gmail/events/${id}/apply`, {}),
  dismissEmailEvent: (id) => json('POST', `/gmail/events/${id}/dismiss`, {}),

  getCompany: (name) => request(`/companies?name=${encodeURIComponent(name)}`),
  researchCompany: (name, applicationId) => json('POST', '/companies/research', { name, applicationId }),

  generateDocument: (data) => json('POST', '/documents/generate', data),

  listDocuments: () => request('/documents'),
  uploadDocument: (file, type, label) => {
    const form = new FormData();
    form.append('type', type);
    form.append('label', label);
    form.append('file', file); // file last so text fields are parsed first
    return send('/documents', { method: 'POST', body: form }).then((r) => r.json());
  },
  updateDocument: (id, data) => json('PATCH', `/documents/${id}`, data),
  deleteDocument: (id) => request(`/documents/${id}`, { method: 'DELETE' }),
  // Files need the auth header, so fetch them as a blob instead of a plain link
  documentBlob: (id, download = false) =>
    send(`/documents/${id}/file${download ? '?download' : ''}`).then((r) => r.blob()),
};
