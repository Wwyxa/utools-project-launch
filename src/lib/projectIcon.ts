import type { ProjectIconCandidate, ProjectIconDiscoveryResult, ProjectIconSource } from "../types";

const customIconPattern = /^data:image\/webp;base64,([A-Za-z0-9+/]+={0,2})$/;
const customIconMaxLength = 512 * 1024;

const projectIconCandidateLimit = 24;
const projectIconSources = new Set<ProjectIconSource>([
  "utools",
  "electron",
  "tauri",
  "android",
  "ios",
  "harmony",
  "flutter",
  "vscode",
  "extension",
  "web",
  "godot",
  "named",
]);

export const normalizeProjectCustomIcon = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length > customIconMaxLength) return null;
  const match = customIconPattern.exec(value);
  if (!match || match[1]!.length % 4 !== 0) return null;
  try {
    const binary = globalThis.atob(match[1]!.slice(0, 16));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    const valid = bytes.length >= 12 &&
      String.fromCharCode(...bytes.subarray(0, 4)) === "RIFF" &&
      String.fromCharCode(...bytes.subarray(8, 12)) === "WEBP";
    return valid ? value : null;
  } catch {
    return null;
  }
};

const normalizeIconDimension = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value > 0 && value <= 65536 ? value : undefined;

export const normalizeProjectIconCandidates = (value: unknown): ProjectIconCandidate[] => {
  if (!Array.isArray(value)) return [];
  return value.slice(0, projectIconCandidateLimit).reduce<ProjectIconCandidate[]>((candidates, item) => {
    if (!item || typeof item !== "object") return candidates;
    const record = item as Record<string, unknown>;
    const dataUrl = normalizeProjectCustomIcon(record.dataUrl);
    if (!dataUrl || typeof record.relativePath !== "string" || !record.relativePath) return candidates;
    const width = normalizeIconDimension(record.width);
    const height = normalizeIconDimension(record.height);
    candidates.push({
      relativePath: record.relativePath,
      source: projectIconSources.has(record.source as ProjectIconSource)
        ? (record.source as ProjectIconSource)
        : "named",
      ...(width && height ? { width, height } : {}),
      dataUrl,
    });
    return candidates;
  }, []);
};

export const normalizeProjectIconDiscovery = (value: ProjectIconDiscoveryResult): ProjectIconDiscoveryResult =>
  value?.ok
    ? { ok: true, candidates: normalizeProjectIconCandidates(value.candidates) }
    : { ok: false, candidates: [], ...(value?.message ? { message: value.message } : {}) };
