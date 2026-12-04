import { describe, it, expect, vi } from 'vitest';
import { parseGithubUsername, fetchGithubRepos, GithubError } from '../../src/services/github.ts';
import { config } from '../../src/config.ts';
import { jsonResponse } from '../helpers.ts';

describe('parseGithubUsername', () => {
  it.each([
    ['octocat', 'octocat'],
    ['@octocat', 'octocat'],
    ['github.com/octocat', 'octocat'],
    ['https://github.com/octocat/', 'octocat'],
    ['https://www.github.com/octocat/Hello-World', 'octocat'],
    ['  OctoCat ', 'OctoCat'],
  ])('%s -> %s', (input, expected) => {
    expect(parseGithubUsername(input)).toBe(expected);
  });

  it.each(['', 'https://gitlab.com/x', 'https://github.com/settings', 'bad name', '-bad', 'https://notgithub.com.evil/x'])('rejects %j', (input) => {
    expect(() => parseGithubUsername(input)).toThrow(GithubError);
  });
});

const repo = (name: string, extra: Record<string, unknown> = {}) => ({
  name, html_url: `https://github.com/octo/${name}`, description: `${name} description`, homepage: '', language: 'JavaScript',
  topics: ['vue'], fork: false, archived: false, private: false, stargazers_count: 3,
  created_at: '2020-05-01T00:00:00Z', pushed_at: new Date().toISOString(), ...extra,
});

describe('fetchGithubRepos', () => {
  it('maps repos to projects', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ login: 'octo', name: 'Octo', avatar_url: 'a', html_url: 'https://github.com/octo', public_repos: 3 }))
      .mockResolvedValueOnce(jsonResponse([
        repo('active', { homepage: 'https://demo.example' }),
        repo('old', { pushed_at: '2019-01-15T00:00:00Z', language: null, topics: [] }),
        repo('forked', { fork: true, archived: true }),
        repo('octo'),
        repo('secret', { private: true }),
      ]));
    vi.stubGlobal('fetch', fetchMock);

    const { user, repos } = await fetchGithubRepos('octo');
    expect(user).toMatchObject({ login: 'octo', publicRepos: 3 });
    expect(repos.map((r) => r.project.name)).toEqual(['active', 'old', 'forked', 'octo']); // private dropped
    const [active, old, forked, readme] = repos;
    expect(active.project).toMatchObject({ role: 'Author', startDate: '2020-05', endDate: '', technologies: ['JavaScript', 'vue'] });
    expect(active.project.description).toBe('active description\nLive: https://demo.example');
    expect(old.project).toMatchObject({ endDate: '2019-01', technologies: [] });
    expect(forked.project.role).toBe('Contributor (fork)');
    expect(forked.meta).toMatchObject({ fork: true, archived: true });
    expect(readme.meta.isProfileReadme).toBe(true);

    const [url, options] = fetchMock.mock.calls[1];
    expect(url).toContain('/users/octo/repos?type=owner&sort=pushed&per_page=100&page=1');
    expect(options.headers['User-Agent']).toBe('job-application-platform');
    expect(options.headers.Authorization).toBeUndefined();
  });

  it('pages through more than 100 repos and sends the token when set', async () => {
    config.githubToken = 'ghp_test';
    try {
      const page1 = Array.from({ length: 100 }, (_, i) => repo(`r${i}`));
      const fetchMock = vi.fn()
        .mockResolvedValueOnce(jsonResponse({ login: 'octo', html_url: '', public_repos: 101 }))
        .mockResolvedValueOnce(jsonResponse(page1))
        .mockResolvedValueOnce(jsonResponse([repo('last')]));
      vi.stubGlobal('fetch', fetchMock);
      const { repos } = await fetchGithubRepos('octo');
      expect(repos).toHaveLength(101);
      expect(fetchMock).toHaveBeenCalledTimes(3);
      expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer ghp_test');
    } finally {
      config.githubToken = '';
    }
  });

  it('reports unknown users, rate limits, network and other errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, { status: 404 })));
    await expect(fetchGithubRepos('nobody')).rejects.toMatchObject({ status: 404, message: /No GitHub user/ });

    const reset = Math.floor(Date.now() / 1000) + 600;
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) } })));
    await expect(fetchGithubRepos('octo')).rejects.toMatchObject({ status: 429, message: /rate limit.*10 minute/ });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('fetch failed')));
    await expect(fetchGithubRepos('octo')).rejects.toMatchObject({ status: 502, message: /Could not reach GitHub/ });

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse({}, { status: 500 })));
    await expect(fetchGithubRepos('octo')).rejects.toMatchObject({ status: 502, message: /\(500\)/ });
  });
});
