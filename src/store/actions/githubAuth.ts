import type { GithubAuthOperationResult } from "../../types";
import type { AppStore } from "../appStoreShape";
import { bridge } from "../helpers/bridge";

async function updateGithubCredential(
  store: AppStore,
  update: () => GithubAuthOperationResult | Promise<GithubAuthOperationResult>,
): Promise<GithubAuthOperationResult> {
  try {
    const result = await update();
    if (result.ok) {
      store.$patch({
        githubAuthStatusRequestId: store.githubAuthStatusRequestId + 1,
        githubAuthStatusLoading: false,
        githubAuthStatus: result.status,
        githubAuthCredentialRevision: store.githubAuthCredentialRevision + 1,
      });
    }
    return result;
  } catch {
    return { ok: false, message: "更新 GitHub 凭证失败。" };
  }
}

export const githubAuthActions = {
  async refreshGithubAuthStatus(this: AppStore) {
    const requestId = ++this.githubAuthStatusRequestId;
    this.githubAuthStatusLoading = true;
    try {
      const status = await bridge.readGithubAuthStatus();
      if (requestId === this.githubAuthStatusRequestId) this.githubAuthStatus = status;
    } catch {
      if (requestId === this.githubAuthStatusRequestId) {
        this.githubAuthStatus = {
          configured: this.githubAuthStatus?.configured ?? false,
          source: this.githubAuthStatus?.source ?? null,
          verified: false,
          login: null,
          avatarUrl: null,
          error: "读取 GitHub 凭证状态失败。",
        };
      }
    } finally {
      if (requestId === this.githubAuthStatusRequestId) this.githubAuthStatusLoading = false;
    }
  },

  saveGithubManualToken(this: AppStore, token: string) {
    return updateGithubCredential(this, () => bridge.saveGithubManualToken(token));
  },

  importGithubCliCredential(this: AppStore) {
    return updateGithubCredential(this, () => bridge.importGithubCliCredential());
  },

  clearGithubAuthCredential(this: AppStore) {
    return updateGithubCredential(this, () => bridge.clearGithubAuthCredential());
  },
};
