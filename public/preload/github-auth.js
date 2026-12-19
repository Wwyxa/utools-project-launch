const { execFile, resolveGitExecutionEnvironment } = require("./foundation.js");
const localStateModule = require("./local-state.js");

// GitHub credentials stay in the preload and the device-local state file.
// Only the explicit Settings import action asks gh for its saved credential.

const githubAuthTokenPattern = /^(gh[pousr]_[A-Za-z0-9]{20,255}|github_pat_[A-Za-z0-9_]{20,255}|[A-Fa-f0-9]{40})$/;
const githubApiOrigin = "https://api.github.com";
const githubAuthStatusTimeoutMs = 8000;
const githubCliImportTimeoutMs = 5000;
let githubAuthCredentialRevision = 0;
let githubAuthMutationId = 0;
let rejectedGithubCredentialRevision = null;

function getDefaultGithubAuthPreferences() {
  return { schemaVersion: 1, personalAccessToken: "", source: null };
}

function normalizeGithubAuthPreferences(value) {
  if (!value || typeof value !== "object" || value.schemaVersion !== 1) {
    return getDefaultGithubAuthPreferences();
  }
  const token = typeof value.personalAccessToken === "string" ? value.personalAccessToken.trim() : "";
  return { schemaVersion: 1, personalAccessToken: token, source: token ? (value.source === "gh" ? "gh" : "manual") : null };
}

function readGithubAuthPreferences() {
  return localStateModule.readLocalStatePreference("githubAuth", normalizeGithubAuthPreferences, getDefaultGithubAuthPreferences);
}

function getGithubAuthCredentialRevision() {
  return githubAuthCredentialRevision;
}

function markGithubTokenRejected(credential) {
  if (credential && credential.revision === githubAuthCredentialRevision) {
    rejectedGithubCredentialRevision = credential.revision;
  }
}

function resolveGithubToken() {
  const revision = getGithubAuthCredentialRevision();
  if (revision === rejectedGithubCredentialRevision) return null;
  const { personalAccessToken: token, source } = readGithubAuthPreferences();
  return githubAuthTokenPattern.test(token) ? { token, source, revision } : null;
}

function fetchGithubApi(url, init, token) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== "https:" || endpoint.origin !== githubApiOrigin || endpoint.username || endpoint.password) {
    throw new Error("GitHub API 地址无效。");
  }
  return fetch(endpoint.href, {
    ...init,
    headers: {
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      ...init.headers,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    redirect: "error",
  });
}

function normalizeGithubAvatarUrl(value) {
  try {
    const parsed = new URL(String(value || ""));
    return parsed.protocol === "https:" ? parsed.toString() : null;
  } catch (error) {
    return null;
  }
}

async function fetchGithubAuthenticatedUser(token) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), githubAuthStatusTimeoutMs);
  try {
    const response = await fetchGithubApi(`${githubApiOrigin}/user`, { signal: controller.signal }, token);
    if (!response.ok) {
      if (response.status === 401) {
        return { ok: false, reason: "invalid-token", message: "GitHub 返回 401，令牌无效或已过期。" };
      }
      if (
        (response.status === 403 || response.status === 429) &&
        response.headers.get("x-ratelimit-remaining") === "0"
      ) {
        return { ok: false, reason: "rate-limited", message: "GitHub API 已限流，请稍后重试。" };
      }
      return { ok: false, reason: "http-error", message: `GitHub 返回 HTTP ${response.status}。` };
    }
    const user = await response.json();
    const login = typeof user?.login === "string" ? user.login.trim() : "";
    if (!login) {
      return { ok: false, reason: "malformed-response", message: "GitHub 响应缺少账号信息。" };
    }
    return { ok: true, login, avatarUrl: normalizeGithubAvatarUrl(user?.avatar_url) };
  } catch (error) {
    return { ok: false, reason: "network-error", message: "无法连接 GitHub，请检查网络后重试。" };
  } finally {
    clearTimeout(timeout);
  }
}

function githubAuthStatus(source, verification = null) {
  return {
    configured: Boolean(source),
    source,
    verified: verification?.ok === true,
    login: verification?.login ?? null,
    avatarUrl: verification?.avatarUrl ?? null,
    error: verification?.ok === false ? verification.message : null,
  };
}

async function readGithubAuthStatus() {
  const revision = getGithubAuthCredentialRevision();
  const { personalAccessToken: token, source } = readGithubAuthPreferences();
  if (!source) return githubAuthStatus(null);
  if (!githubAuthTokenPattern.test(token)) {
    return githubAuthStatus(source, { ok: false, message: "已保存的 GitHub 令牌格式无效。" });
  }
  const verification = await fetchGithubAuthenticatedUser(token);
  if (revision !== getGithubAuthCredentialRevision()) {
    return githubAuthStatus(readGithubAuthPreferences().source);
  }
  if (verification.reason === "invalid-token") {
    markGithubTokenRejected({ revision });
  } else if (verification.ok && rejectedGithubCredentialRevision === revision) {
    rejectedGithubCredentialRevision = null;
  }
  return githubAuthStatus(source, verification);
}

function readGithubCliImportToken() {
  return new Promise((resolve) => {
    // gh usually lives on the login shell's PATH (Homebrew, ~/.local/bin), which
    // uTools does not inherit on macOS/Linux.
    const parentEnv = process.platform === "win32" ? process.env : resolveGitExecutionEnvironment();
    const env = Object.fromEntries(Object.keys(parentEnv)
      .filter((key) => !["GH_TOKEN", "GITHUB_TOKEN"].includes(key.toUpperCase()))
      .map((key) => [key, parentEnv[key]]));
    try {
      execFile("gh", ["auth", "token", "--hostname", "github.com"], {
        env,
        timeout: githubCliImportTimeoutMs,
        maxBuffer: 4096,
        windowsHide: true,
      }, (error, stdout) => {
        const token = error ? "" : String(stdout || "").trim();
        resolve(githubAuthTokenPattern.test(token) ? token : null);
      });
    } catch (error) {
      resolve(null);
    }
  });
}

function githubAuthOperationFailure(message) {
  return { ok: false, message };
}

function writeGithubAuthCredential(token, source, verification) {
  const result = localStateModule.saveLocalStatePreference("githubAuth", {
    schemaVersion: 1,
    personalAccessToken: token,
    source,
  }, normalizeGithubAuthPreferences);
  if (!result.ok) return githubAuthOperationFailure("无法保存 GitHub 凭证设置，请检查插件本地数据目录。");
  githubAuthCredentialRevision += 1;
  rejectedGithubCredentialRevision = null;
  return {
    ok: true,
    status: githubAuthStatus(source, verification),
    message: source ? `已验证并保存 ${verification.login} 的凭证。` : "已清除插件保存的 GitHub 凭证。",
  };
}

async function verifyAndSaveGithubCredential(source, getToken) {
  const mutationId = ++githubAuthMutationId;
  const starting = readGithubAuthPreferences();
  const token = await getToken();
  const hasChanged = () => {
    const current = readGithubAuthPreferences();
    return mutationId !== githubAuthMutationId ||
      starting.personalAccessToken !== current.personalAccessToken || starting.source !== current.source;
  };
  const superseded = "GitHub 凭证设置已更改，请重新操作。";
  if (hasChanged()) return githubAuthOperationFailure(superseded);
  if (!githubAuthTokenPattern.test(token || "")) {
    return githubAuthOperationFailure(source === "gh"
      ? "无法从 gh 获取令牌，请确认已安装 GitHub CLI 并运行 gh auth login。"
      : "请输入有效的 GitHub 令牌（ghp_… / github_pat_… / 40 位十六进制）。");
  }
  const verification = await fetchGithubAuthenticatedUser(token);
  if (hasChanged()) return githubAuthOperationFailure(superseded);
  if (!verification.ok) return githubAuthOperationFailure(verification.message);
  return writeGithubAuthCredential(token, source, verification);
}

function saveGithubManualToken(token) {
  return verifyAndSaveGithubCredential("manual", () => typeof token === "string" ? token.trim() : "");
}

function importGithubCliCredential() {
  return verifyAndSaveGithubCredential("gh", readGithubCliImportToken);
}

function clearGithubAuthCredential() {
  githubAuthMutationId += 1;
  return writeGithubAuthCredential("", null, null);
}

Object.assign(module.exports, {
  clearGithubAuthCredential,
  fetchGithubApi,
  importGithubCliCredential,
  markGithubTokenRejected,
  readGithubAuthStatus,
  resolveGithubToken,
  saveGithubManualToken,
});
