// Shapes of the data the API returns (see server/src/routes). Dates arrive as ISO strings.

export type Role = 'user' | 'admin';

export interface User {
  id: string;
  name: string;
  email: string;
  username: string;
  role: Role;
  createdAt: string;
}

/** Set while an admin is signed in as another user. */
export interface Impersonator {
  id: string;
  name: string;
}

export interface Session {
  token: string;
  user: User;
}

// ---- Profile ----------------------------------------------------------------

export type SectionKey = 'experiences' | 'education' | 'projects';

export interface Experience {
  company: string;
  title: string;
  location: string;
  employmentType: string;
  startDate: string;
  endDate: string;
  description: string;
}

export interface Education {
  school: string;
  degree: string;
  field: string;
  location: string;
  startDate: string;
  endDate: string;
  grade: string;
  description: string;
}

export interface Project {
  name: string;
  role: string;
  url: string;
  technologies: string[];
  startDate: string;
  endDate: string;
  description: string;
}

export interface SectionEntries {
  experiences: Experience;
  education: Education;
  projects: Project;
}

/** A saved entry has an id. */
export type Saved<T> = T & { id: string };
export type AnyEntry = Experience | Education | Project;

export interface Profile {
  headline: string;
  summary: string;
  githubUsername: string;
  experiences: Saved<Experience>[];
  education: Saved<Education>[];
  projects: Saved<Project>[];
}

export interface ProfileImport {
  mode: 'append' | 'replace';
  headline?: string;
  summary?: string;
  experiences?: Experience[];
  education?: Education[];
  projects?: Project[];
}

export interface ImportResult {
  profile: Profile;
  imported: Partial<Record<SectionKey, number>>;
  skipped: number;
}

// ---- Applications -----------------------------------------------------------

export type ApplicationStatus = 'to_apply' | 'applied' | 'interviewing' | 'offer' | 'accepted' | 'rejected' | 'withdrawn';

export interface Application {
  id: string;
  company: string;
  position: string;
  status: ApplicationStatus;
  location: string;
  jobUrl: string;
  appliedDate: string;
  expectedStartDate: string;
  currency: string;
  salaryExpectation: number | null;
  salaryOffered: number | null;
  jobDescription: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

// ---- Documents --------------------------------------------------------------

export type DocumentType = 'cv' | 'cover_letter';

export interface StoredDocument {
  id: string;
  type: DocumentType;
  label: string;
  originalName: string;
  mimeType: string;
  size: number;
  generated: boolean;
  application: string | null;
  company: string;
  createdAt: string;
  updatedAt: string;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
}

export interface CvAnalysis {
  proposal: { headline: string; summary: string; experiences: Experience[]; education: Education[]; projects: Project[] };
  skipped: number;
  model: string;
  usage: TokenUsage;
  document: { id: string; name: string };
}

export interface GenerateRequest {
  type: DocumentType;
  jobDescription: string;
  company?: string;
  position?: string;
  applicationId?: string;
}

export interface LlmStatus {
  configured: boolean;
  model?: string;
}

// ---- GitHub -----------------------------------------------------------------

export interface GithubUser {
  login: string;
  name: string | null;
  avatarUrl: string;
  profileUrl: string;
  publicRepos: number;
}

export interface RepoProposal {
  project: Project;
  meta: { fork: boolean; archived: boolean; stars: number; pushedAt: string; isProfileReadme: boolean; alreadyAdded: boolean };
}

// ---- Gmail ------------------------------------------------------------------

export interface GmailStatus {
  configured: boolean;
  aiConfigured: boolean;
  connected: boolean;
  email: string;
  lastSyncAt: string | null;
  pending: number;
}

export interface SyncResult {
  limitReached?: boolean;
  scanned: number;
  relevant: number;
  discarded: number;
  remaining: number;
  usage: TokenUsage | null;
}

export type EmailCategory =
  | 'application_received' | 'interview_invitation' | 'assessment' | 'offer' | 'rejection' | 'recruiter_outreach' | 'other_update';

export type Suggestion =
  | { type: 'update'; applicationId: string; company: string; position: string; from: ApplicationStatus; to: ApplicationStatus }
  | { type: 'note'; applicationId: string; company: string; position: string }
  | { type: 'create'; company: string; position: string; status: ApplicationStatus }
  | { type: 'none' };

export interface EmailEvent {
  id: string;
  from: string;
  subject: string;
  receivedAt: string;
  category: EmailCategory;
  categoryLabel: string;
  company: string;
  position: string;
  summary: string;
  eventDate: string;
  status: 'pending' | 'applied' | 'dismissed';
  gmailUrl: string;
  suggestion: Suggestion | null;
}

// ---- Companies --------------------------------------------------------------

export interface CompanyInfo {
  overview: string;
  industry: string;
  headquarters: string;
  founded: string;
  size: string;
  website: string;
  products: string[];
  recentNews: { date: string; headline: string; summary: string }[];
  culture: string;
  talkingPoints: string[];
  caveats: string;
}

export interface CompanyProfile {
  name: string;
  info: CompanyInfo;
  sources: { url: string; title: string }[];
  model: string;
  researchedAt: string;
}

export interface CompanyOverview {
  name: string;
  applications: Pick<Application, 'id' | 'company' | 'position' | 'status' | 'appliedDate' | 'location' | 'updatedAt'>[];
  byStatus: Partial<Record<ApplicationStatus, number>>;
  profile: CompanyProfile | null;
  aiConfigured: boolean;
}

// ---- Admin ------------------------------------------------------------------

export interface AdminUser extends User {
  lastLoginAt: string | null;
  applications: number;
  documents: number;
  gmailConnected: boolean;
  isSelf: boolean;
}

export interface AdminStatus {
  usingDefaultPassword: boolean;
  users: number;
  admins: number;
}

export interface AuditEntry {
  id: string;
  actorName: string;
  action: 'user.create' | 'user.update' | 'user.delete' | 'user.reset_password' | 'user.impersonate' | 'admin.seed' | 'user.llm_limit' | 'llm.settings';
  targetName: string;
  details: string;
  createdAt: string;
}

export interface UserInput {
  name?: string;
  email?: string;
  username?: string;
  role?: Role;
  password?: string;
}

// ---- AI usage and limits --------------------------------------------------------

export type LlmFeature = 'cv_analysis' | 'document_generation' | 'email_classification' | 'company_research';
export type LlmLimitMode = 'default' | 'custom' | 'unlimited';

/** The signed-in user's usage this month (GET /api/llm/usage). */
export interface MyLlmUsage {
  month: string;
  resetsAt: string;
  used: number;
  limit: number | null;
  remaining: number | null;
  blocked: boolean;
  blockedBy: 'user' | 'total' | null;
  byFeature: Partial<Record<LlmFeature, number>>;
}

export interface LlmSettings {
  defaultUserMonthlyLimit: number | null;
  totalMonthlyLimit: number | null;
}

export interface UsageTotals {
  tokens: number;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  calls: number;
}

export interface AdminLlmUsage {
  month: string;
  isCurrentMonth: boolean;
  resetsAt: string;
  settings: LlmSettings;
  total: UsageTotals;
  byFeature: (UsageTotals & { feature: LlmFeature })[];
  users: (UsageTotals & {
    id: string; name: string; email: string; username: string; role: Role;
    limit: number | null; limitSource: 'custom' | 'unlimited' | 'default'; limitMode: LlmLimitMode; customLimit: number | null;
  })[];
}
