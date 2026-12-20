import { auth, clearSession, stopImpersonation } from './auth.ts';
import type {
  AdminStatus, AdminUser, AuditEntry, Impersonator, UserInput, AdminLlmUsage, LlmLimitMode, LlmSettings, MyLlmUsage,
  Application, ApplicationStatus, CompanyOverview, CompanyProfile, CvAnalysis, EmailEvent, GenerateRequest, GithubUser,
  GmailStatus, ImportResult, LlmStatus, Profile, ProfileImport, RepoProposal, Saved, SectionEntries, SectionKey, Session,
  StoredDocument, SyncResult, TokenUsage, User,
} from './types.ts';

async function send(path: string, options: RequestInit = {}): Promise<Response> {
  const headers = new Headers(options.headers);
  const sentToken = auth.token;
  if (sentToken) headers.set('Authorization', `Bearer ${sentToken}`);
  const res = await fetch(`/api${path}`, { ...options, headers });
  // Token expired or invalid. Only react if it is still the current token: a late 401 from a request sent
  // with an earlier token (e.g. during an impersonation that has since ended) must not end the new session.
  if (res.status === 401 && sentToken && sentToken === auth.token) {
    if (auth.impersonator && stopImpersonation()) location.reload(); // ended impersonation → admin's session
    else clearSession();
  }
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
  return res;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('Content-Type', 'application/json');
  const res = await send(path, { ...options, headers });
  return (res.status === 204 ? null : res.json()) as Promise<T>;
}

const json = <T>(method: string, path: string, body: unknown) => request<T>(path, { method, body: JSON.stringify(body) });

/** Tells the usage indicator to refresh after a request that may have used AI. */
const usedAi = <T>(p: Promise<T>): Promise<T> => p.finally(() => window.dispatchEvent(new Event('llm-usage-changed')));

export const api = {
  health: () => request<{ status: string; db: 'connected' | 'disconnected'; time: string }>('/health'),

  register: (name: string, email: string, password: string) => json<Session>('POST', '/auth/register', { name, email, password }),
  login: (login: string, password: string) => json<Session>('POST', '/auth/login', { login, password }),
  me: () => request<{ user: User; impersonator: Impersonator | null }>('/auth/me'),

  adminStatus: () => request<AdminStatus>('/admin/status'),
  adminUsers: (q = '') => request<AdminUser[]>(`/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  adminAudit: () => request<AuditEntry[]>('/admin/audit'),
  adminCreateUser: (data: UserInput) => json<{ user: User; generatedPassword?: string }>('POST', '/admin/users', data),
  adminUpdateUser: (id: string, data: UserInput) => json<{ user: User }>('PATCH', `/admin/users/${id}`, data),
  adminResetPassword: (id: string, password = '') =>
    json<{ ok: boolean; generatedPassword?: string; token?: string }>('POST', `/admin/users/${id}/reset-password`, { password }),
  adminDeleteUser: (id: string) => request<null>(`/admin/users/${id}`, { method: 'DELETE' }),
  adminLlmSettings: () => request<LlmSettings>('/admin/llm/settings'),
  adminSaveLlmSettings: (data: LlmSettings) => json<LlmSettings>('PUT', '/admin/llm/settings', data),
  adminLlmUsage: (month?: string) => request<AdminLlmUsage>(`/admin/llm/usage${month ? `?month=${month}` : ''}`),
  adminSetLlmLimit: (id: string, mode: LlmLimitMode, tokens?: number | null) =>
    json<{ limitMode: LlmLimitMode; customLimit: number | null }>('PUT', `/admin/users/${id}/llm-limit`, { mode, tokens }),
  adminImpersonate: (id: string) => json<Session>('POST', `/admin/users/${id}/impersonate`, {}),

  llmStatus: () => request<LlmStatus>('/llm/status'),
  analyzeDocument: (id: string) => usedAi(json<CvAnalysis>('POST', `/documents/${id}/analyze`, {})),
  myLlmUsage: () => request<MyLlmUsage>('/llm/usage'),
  importProfile: (data: ProfileImport) => json<ImportResult>('POST', '/profile/import', data),

  githubPreview: (github: string) => json<{ user: GithubUser; repos: RepoProposal[] }>('POST', '/profile/github/preview', { github }),

  getProfile: () => request<Profile>('/profile'),
  updateProfile: (data: { headline: string; summary: string }) => json<Profile>('PUT', '/profile', data),
  addEntry: <S extends SectionKey>(section: S, data: Record<string, unknown>) =>
    json<Saved<SectionEntries[S]>>('POST', `/profile/${section}`, data),
  updateEntry: <S extends SectionKey>(section: S, id: string, data: Record<string, unknown>) =>
    json<Saved<SectionEntries[S]>>('PUT', `/profile/${section}/${id}`, data),
  deleteEntry: (section: SectionKey, id: string) => request<null>(`/profile/${section}/${id}`, { method: 'DELETE' }),

  listApplications: () => request<Application[]>('/applications'),
  addApplication: (data: Record<string, unknown>) => json<Application>('POST', '/applications', data),
  updateApplication: (id: string, data: Record<string, unknown>) => json<Application>('PUT', `/applications/${id}`, data),
  setApplicationStatus: (id: string, status: ApplicationStatus) => json<Application>('PATCH', `/applications/${id}/status`, { status }),
  deleteApplication: (id: string) => request<null>(`/applications/${id}`, { method: 'DELETE' }),

  gmailStatus: () => request<GmailStatus>('/gmail/status'),
  gmailConnectUrl: () => request<{ url: string }>('/gmail/connect'),
  gmailDisconnect: (deleteData: boolean) => json<{ ok: boolean }>('POST', '/gmail/disconnect', { deleteData }),
  gmailSync: () => usedAi(json<SyncResult>('POST', '/gmail/sync', {})),
  emailEvents: (status: EmailEvent['status'] = 'pending') => request<EmailEvent[]>(`/gmail/events?status=${status}`),
  applyEmailEvent: (id: string) => json<{ ok: boolean; action: string; application: Application | null }>('POST', `/gmail/events/${id}/apply`, {}),
  dismissEmailEvent: (id: string) => json<{ ok: boolean }>('POST', `/gmail/events/${id}/dismiss`, {}),

  getCompany: (name: string) => request<CompanyOverview>(`/companies?name=${encodeURIComponent(name)}`),
  researchCompany: (name: string, applicationId?: string) => usedAi(
    json<{ profile: CompanyProfile; usage: TokenUsage; searches: number }>('POST', '/companies/research', { name, applicationId })),

  generateDocument: (data: GenerateRequest) => usedAi(json<StoredDocument>('POST', '/documents/generate', data)),

  listDocuments: () => request<StoredDocument[]>('/documents'),
  uploadDocument: (file: File, type: string, label: string): Promise<StoredDocument> => {
    const form = new FormData();
    form.append('type', type);
    form.append('label', label);
    form.append('file', file); // file last so text fields are parsed first
    return send('/documents', { method: 'POST', body: form }).then((r) => r.json());
  },
  updateDocument: (id: string, data: { label?: string; type?: string }) => json<StoredDocument>('PATCH', `/documents/${id}`, data),
  deleteDocument: (id: string) => request<null>(`/documents/${id}`, { method: 'DELETE' }),
  // Files need the auth header, so fetch them as a blob instead of a plain link
  documentBlob: (id: string, download = false): Promise<Blob> =>
    send(`/documents/${id}/file${download ? '?download' : ''}`).then((r) => r.blob()),
};
