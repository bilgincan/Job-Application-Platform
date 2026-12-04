// Reads public repositories from the GitHub REST API (no login needed).
// Unauthenticated requests are limited to 60/hour per IP; set GITHUB_TOKEN
// in server/.env to raise that to 5,000/hour.
import { config } from '../config.ts';
import type { ProjectEntry } from '../models/sections.ts';

const USERNAME_RE = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;
const RESERVED = new Set(['orgs', 'settings', 'features', 'explore', 'topics', 'marketplace', 'sponsors', 'login', 'about']);

export class GithubError extends Error {
  status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

/** The fields of the GitHub API responses this module reads. */
interface GithubUser {
  login: string;
  name: string | null;
  avatar_url: string;
  html_url: string;
  public_repos: number;
}

interface GithubRepo {
  name: string;
  html_url: string;
  description: string | null;
  homepage: string | null;
  language: string | null;
  topics?: string[];
  fork: boolean;
  archived: boolean;
  private: boolean;
  stargazers_count: number;
  created_at: string;
  pushed_at: string;
}

export interface RepoProposal {
  project: ProjectEntry;
  meta: { fork: boolean; archived: boolean; stars: number; pushedAt: string; isProfileReadme: boolean };
}

/** Accepts "octocat", "@octocat", "github.com/octocat", "https://github.com/octocat/repo"… */
export function parseGithubUsername(input: unknown): string {
  let value = String(input ?? '').trim();
  if (!value) throw new GithubError('Enter your GitHub profile link or username.');
  value = value.replace(/^@/, '');
  if (/github\.com/i.test(value)) {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    if (!/^(www\.)?github\.com$/i.test(url.hostname)) throw new GithubError('That is not a github.com link.');
    value = url.pathname.split('/').filter(Boolean)[0] ?? '';
  }
  if (!USERNAME_RE.test(value) || RESERVED.has(value.toLowerCase())) {
    throw new GithubError('That does not look like a GitHub username or profile link.');
  }
  return value;
}

async function gh<T>(path: string): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'job-application-platform',
  };
  if (config.githubToken) headers.Authorization = `Bearer ${config.githubToken}`;

  let res: Response;
  try {
    res = await fetch(`https://api.github.com${path}`, { headers, signal: AbortSignal.timeout(15000) });
  } catch {
    throw new GithubError('Could not reach GitHub. Check your internet connection.', 502);
  }
  if (res.status === 404) throw new GithubError('No GitHub user with that name was found.', 404);
  if ((res.status === 403 || res.status === 429) && res.headers.get('x-ratelimit-remaining') === '0') {
    const reset = Number(res.headers.get('x-ratelimit-reset')) * 1000;
    const minutes = Math.max(1, Math.ceil((reset - Date.now()) / 60000));
    throw new GithubError(`GitHub's rate limit was reached. Try again in about ${minutes} minute(s), or set GITHUB_TOKEN on the server.`, 429);
  }
  if (!res.ok) throw new GithubError(`GitHub returned an error (${res.status}).`, 502);
  return res.json() as Promise<T>;
}

const toMonth = (iso: string | null | undefined) => (iso ? iso.slice(0, 7) : '');

/** Map a GitHub repo to the fields of a profile project. */
function toProject(repo: GithubRepo): ProjectEntry {
  const technologies = [...new Set([repo.language, ...(repo.topics || [])].filter((t): t is string => Boolean(t)))].slice(0, 20);
  const lines = [repo.description?.trim()].filter((l): l is string => Boolean(l));
  if (repo.homepage && /^https?:\/\//i.test(repo.homepage)) lines.push(`Live: ${repo.homepage}`);
  // Treat a repo as ongoing if it was pushed to in the last 6 months and isn't archived
  const recent = Date.now() - new Date(repo.pushed_at).getTime() < 183 * 24 * 3600 * 1000;
  return {
    name: repo.name,
    role: repo.fork ? 'Contributor (fork)' : 'Author',
    url: repo.html_url,
    technologies,
    startDate: toMonth(repo.created_at),
    endDate: recent && !repo.archived ? '' : toMonth(repo.pushed_at),
    description: lines.join('\n'),
  };
}

/** Profile + public repos of a user, newest activity first. */
export async function fetchGithubRepos(username: string) {
  const user = await gh<GithubUser>(`/users/${encodeURIComponent(username)}`);
  const repos: GithubRepo[] = [];
  // Up to 300 repos (3 pages) is plenty for a CV
  for (let page = 1; page <= 3; page++) {
    const batch = await gh<GithubRepo[]>(`/users/${encodeURIComponent(username)}/repos?type=owner&sort=pushed&per_page=100&page=${page}`);
    repos.push(...batch);
    if (batch.length < 100) break;
  }
  return {
    user: { login: user.login, name: user.name, avatarUrl: user.avatar_url, profileUrl: user.html_url, publicRepos: user.public_repos },
    repos: repos
      .filter((r) => !r.private)
      .map((r): RepoProposal => ({
        project: toProject(r),
        meta: {
          fork: r.fork,
          archived: r.archived,
          stars: r.stargazers_count,
          pushedAt: r.pushed_at,
          isProfileReadme: r.name.toLowerCase() === user.login.toLowerCase(),
        },
      })),
  };
}
