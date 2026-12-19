import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import type { GithubAuthOperationResult, GithubAuthStatus } from '../src/types';

const manualToken = `ghp_${'m'.repeat(36)}`;
const cliToken = `gho_${'c'.repeat(36)}`;
const userUrl = 'https://api.github.com/user';
const userResponse = () => Response.json({ login: 'fixture-user' });

type Preference = { schemaVersion: 1; personalAccessToken: string; source?: 'manual' | 'gh' | null };
type TokenSnapshot = { token: string; source: 'manual' | 'gh'; revision: number };
type LoadedGithubAuth = {
  resolveGithubToken(): TokenSnapshot | null;
  readGithubAuthStatus(): Promise<GithubAuthStatus>;
  importGithubCliCredential(): Promise<GithubAuthOperationResult>;
  clearGithubAuthCredential(): GithubAuthOperationResult;
  fetchGithubApi(url: string, init: RequestInit, token?: string): Promise<Response>;
};

type ExecCallback = (error: Error | null, stdout: string) => void;
type LoadOptions = { platform?: 'win32' | 'darwin' | 'linux'; shellEnvironment?: Record<string, string> };
const loadGithubAuth = (initial?: Preference, { platform = 'win32', shellEnvironment }: LoadOptions = {}) => {
  let current = initial;
  let finishCommand: ExecCallback = () => { throw new Error('gh was never started'); };
  const execFile = vi.fn((_file: string, _args: string[], _options: object, callback: ExecCallback) => {
    finishCommand = callback;
  });
  const env = {
    PATH: 'fixture-path',
    GH_TOKEN: 'ignored-fixture',
    GITHUB_TOKEN: 'ignored-fixture',
    github_token: 'ignored-fixture',
    GH_CONFIG_DIR: 'fixture-gh-directory',
  };
  const readEnvironment = vi.fn(() => env);
  const resolveGitExecutionEnvironment = vi.fn(() => shellEnvironment ?? env);
  const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => userResponse());
  const save = vi.fn((_section: string, value: Preference, normalize: (value: Preference) => Preference) => {
    current = normalize(value);
    return { ok: true };
  });
  const module = { exports: {} };
  const context = createContext({
    module,
    require(name: string) {
      if (name === './foundation.js') return { execFile, resolveGitExecutionEnvironment };
      if (name === './local-state.js') {
        return {
          readLocalStatePreference: (_section: string, normalize: (value: Preference) => Preference, defaults: () => Preference) =>
            current ? normalize(current) : defaults(),
          saveLocalStatePreference: save,
        };
      }
      throw new Error(`Unexpected require: ${name}`);
    },
    process: { platform, get env() { return readEnvironment(); } },
    fetch: fetchMock,
    URL,
    AbortController,
    setTimeout,
    clearTimeout,
  });
  runInContext(readFileSync('public/preload/github-auth.js', 'utf8'), context);
  return {
    auth: module.exports as LoadedGithubAuth,
    execFile,
    readEnvironment,
    resolveGitExecutionEnvironment,
    fetchMock,
    save,
    finishGh: (token = cliToken, error: Error | null = null) => finishCommand(error, `${token}\n`),
  };
};

const legacyPreference: Preference = { schemaVersion: 1, personalAccessToken: manualToken };

function pendingVerification(fetchMock: ReturnType<typeof loadGithubAuth>['fetchMock']) {
  let finish: (response: Response) => void = () => { throw new Error('Verification was never started'); };
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  return (response: Response) => finish(response);
}

describe('plugin-scoped GitHub credentials', () => {
  it('resolves only locally saved credentials and reads legacy PAT status without probing gh', async () => {
    const empty = loadGithubAuth();
    expect(empty.auth.resolveGithubToken()).toBeNull();
    await expect(empty.auth.readGithubAuthStatus()).resolves.toMatchObject({ configured: false, source: null });
    expect(empty.fetchMock).not.toHaveBeenCalled();
    expect(empty.execFile).not.toHaveBeenCalled();
    expect(empty.readEnvironment).not.toHaveBeenCalled();

    const { auth, execFile, readEnvironment } = loadGithubAuth(legacyPreference);
    expect(auth.resolveGithubToken()).toMatchObject({ token: manualToken, source: 'manual' });
    const status = await auth.readGithubAuthStatus();
    expect(status).toMatchObject({ source: 'manual', verified: true, login: 'fixture-user' });
    expect(JSON.stringify(status)).not.toContain(manualToken);
    expect(execFile).not.toHaveBeenCalled();
    expect(readEnvironment).not.toHaveBeenCalled();
  });

  it('imports once with a github.com-only command, strips token env vars and saves only after verification', async () => {
    const { auth, execFile, finishGh, fetchMock, save, resolveGitExecutionEnvironment } = loadGithubAuth(legacyPreference);
    const finish = pendingVerification(fetchMock);
    const importing = auth.importGithubCliCredential();
    expect(execFile).toHaveBeenCalledExactlyOnceWith(
      'gh', ['auth', 'token', '--hostname', 'github.com'],
      expect.objectContaining({ env: { PATH: 'fixture-path', GH_CONFIG_DIR: 'fixture-gh-directory' } }),
      expect.any(Function),
    );
    expect(resolveGitExecutionEnvironment).not.toHaveBeenCalled();
    finishGh();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledExactlyOnceWith(userUrl, expect.objectContaining({
      redirect: 'error', headers: expect.objectContaining({ Authorization: `Bearer ${cliToken}` }),
    })));
    expect(save).not.toHaveBeenCalled();
    expect(auth.resolveGithubToken()?.token).toBe(manualToken);
    finish(userResponse());
    const result = await importing;
    expect(result).toMatchObject({ ok: true, status: { source: 'gh', verified: true } });
    expect(JSON.stringify(result)).not.toContain(cliToken);
    expect(save).toHaveBeenCalledTimes(1);
    expect(auth.resolveGithubToken()).toMatchObject({ source: 'gh', token: cliToken });
    await expect(auth.readGithubAuthStatus()).resolves.toMatchObject({ source: 'gh', verified: true });
    expect(execFile).toHaveBeenCalledTimes(1);
  });

  it('resolves gh through the login shell environment on macOS/Linux and still strips token variables', async () => {
    const { auth, execFile, finishGh, fetchMock, resolveGitExecutionEnvironment } = loadGithubAuth(undefined, {
      platform: 'darwin',
      shellEnvironment: {
        PATH: '/opt/homebrew/bin:/usr/bin:/bin',
        HOME: '/Users/fixture',
        GH_TOKEN: 'shell-fixture',
        GITHUB_TOKEN: 'shell-fixture',
        GH_CONFIG_DIR: '/Users/fixture/.config/gh',
      },
    });
    const finish = pendingVerification(fetchMock);
    const importing = auth.importGithubCliCredential();
    expect(resolveGitExecutionEnvironment).toHaveBeenCalledTimes(1);
    expect(execFile).toHaveBeenCalledExactlyOnceWith(
      'gh', ['auth', 'token', '--hostname', 'github.com'],
      expect.objectContaining({
        env: { PATH: '/opt/homebrew/bin:/usr/bin:/bin', HOME: '/Users/fixture', GH_CONFIG_DIR: '/Users/fixture/.config/gh' },
      }),
      expect.any(Function),
    );
    finishGh();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    finish(userResponse());
    await expect(importing).resolves.toMatchObject({ ok: true, status: { source: 'gh', verified: true } });
  });

  it('clears either credential source and discards older verification results', async () => {
    const { auth, finishGh, fetchMock, save, execFile } = loadGithubAuth({ ...legacyPreference, source: 'gh' });
    const finish = pendingVerification(fetchMock);
    const importing = auth.importGithubCliCredential();
    finishGh();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(auth.clearGithubAuthCredential()).toMatchObject({ ok: true, status: { source: null, configured: false } });
    finish(userResponse());
    await expect(importing).resolves.toMatchObject({ ok: false });
    expect(save).toHaveBeenCalledTimes(1);
    expect(auth.resolveGithubToken()).toBeNull();
    await expect(auth.readGithubAuthStatus()).resolves.toMatchObject({ source: null });
    expect(execFile).toHaveBeenCalledTimes(1);
  });

  it('rejects alternate origins and disables authenticated redirects', async () => {
    const { auth, fetchMock } = loadGithubAuth();
    for (const url of ['https://github.com/user', 'https://api.github.com.example.org/user', 'http://api.github.com/user', 'https://api.github.com:8443/user']) {
      expect(() => auth.fetchGithubApi(url, {}, manualToken)).toThrow();
    }
    expect(fetchMock).not.toHaveBeenCalled();
    await auth.fetchGithubApi(userUrl, { redirect: 'follow' }, manualToken);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(userUrl, expect.objectContaining({ redirect: 'error' }));
  });
});
