import type {
  BuiltinEnvironmentToolOverride,
  CustomEnvironmentTool,
  EnvironmentToolDefinition,
  EnvironmentToolRequest,
} from "../types";

const fallbackPythonCommand = globalThis.navigator?.platform?.toLowerCase().includes("win") ? "python" : "python3";

export const BUILTIN_ENVIRONMENT_TOOLS: EnvironmentToolDefinition[] = [
  { key: "node", name: "Node.js", command: "node --version" },
  { key: "npm", name: "npm", command: "npm --version" },
  { key: "pnpm", name: "pnpm", command: "pnpm --version" },
  { key: "yarn", name: "Yarn", command: "yarn --version" },
  { key: "python", name: "Python", command: `${fallbackPythonCommand} --version` },
  { key: "pip", name: "pip", command: `${fallbackPythonCommand === "python" ? "pip" : "pip3"} --version` },
  { key: "go", name: "Go", command: "go version" },
  { key: "git", name: "Git", command: "git --version" },
  { key: "docker", name: "Docker", command: "docker --version" },
];

const shellOperatorPattern = /[|&;<>`\r\n\u0000-\u001f\u007f]|\$\(|\$\{/;
const ansiEscapePattern = /\u001B\[[0-?]*[ -/]*[@-~]/g;
const environmentVersionTokenSource =
  "(?:v|go)?\\d+(?:\\.(?:\\d+|[A-Za-z][A-Za-z0-9_-]*))+(?:[-+][A-Za-z0-9][A-Za-z0-9._-]*|[A-Za-z][A-Za-z0-9_-]*)?";
const environmentVersionFieldPattern = new RegExp(
  `^[ \\t]*version[ \\t]*:[ \\t]*["']?(${environmentVersionTokenSource})`,
  "im",
);
const environmentVersionTagPattern = new RegExp(`\\btag\\s*:\\s*["']?(${environmentVersionTokenSource})`, "i");
const environmentVersionLabelPattern = new RegExp(
  `\\b(?:version|ver|release)\\b\\s*(?:[:=]\\s*)?["']?(${environmentVersionTokenSource})`,
  "i",
);

export interface CustomEnvironmentToolInput {
  name: string;
  command: string;
}

export type CustomEnvironmentToolErrors = Partial<Record<keyof CustomEnvironmentToolInput, string>>;

function normalizeEnvironmentCommand(value: unknown): string | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as { command?: unknown; versionArgs?: unknown };
  const command = typeof candidate.command === "string" ? candidate.command.trim() : "";
  if (candidate.versionArgs === undefined) return command || null;
  if (!command || !Array.isArray(candidate.versionArgs)) return null;
  if (candidate.versionArgs.some((argument) => typeof argument !== "string")) return null;
  return [command, ...candidate.versionArgs.map((argument) => argument.trim())]
    .map((argument) => (/\s|["'\\]/.test(argument) ? JSON.stringify(argument) : argument))
    .join(" ")
    .trim();
}

export function validateCustomEnvironmentToolInput(input: CustomEnvironmentToolInput): {
  value?: CustomEnvironmentToolInput;
  errors: CustomEnvironmentToolErrors;
} {
  const value = { name: input.name.trim(), command: input.command.trim() };
  const errors: CustomEnvironmentToolErrors = {};
  const commandArguments = value.command ? parseEnvironmentArguments(value.command) : null;
  if (!value.name) errors.name = "required";
  if (!value.command) errors.command = "required";
  else if (!commandArguments?.length || !commandArguments[0] || shellOperatorPattern.test(value.command)) {
    errors.command = "unsafe";
  }
  return Object.keys(errors).length > 0 ? { errors } : { value, errors };
}

export function parseEnvironmentArguments(value: string): string[] | null {
  const tokens: string[] = [];
  let token = "";
  let quote = "";
  let escaping = false;
  let started = false;
  const input = value.trim();
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]!;
    if (escaping) {
      token += character;
      escaping = false;
      started = true;
    } else if (
      character === "\\" &&
      input[index + 1] !== undefined &&
      (input[index + 1] === quote ||
        (quote && input[index + 1] === "\\") ||
        (!quote && /[\\\s"']/.test(input[index + 1]!)))
    ) {
      escaping = true;
      started = true;
    } else if (quote) {
      if (character === quote) quote = "";
      else token += character;
      started = true;
    } else if (character === '"' || character === "'") {
      quote = character;
      started = true;
    } else if (/\s/.test(character)) {
      if (started) {
        tokens.push(token);
        token = "";
        started = false;
      }
    } else {
      token += character;
      started = true;
    }
  }
  if (quote || escaping) return null;
  if (started) tokens.push(token);
  return tokens;
}

export function formatEnvironmentArguments(argumentsList: string[]): string {
  return argumentsList.map((argument) => (/\s|["'\\]/.test(argument) ? JSON.stringify(argument) : argument)).join(" ");
}

export function extractEnvironmentVersion(value: string): string {
  const output = value.replace(ansiEscapePattern, "").trim();
  if (!output) return "";

  const fieldVersion = environmentVersionFieldPattern.exec(output)?.[1];
  if (fieldVersion) return fieldVersion;

  const taggedVersion = environmentVersionTagPattern.exec(output)?.[1];
  if (taggedVersion) return taggedVersion;

  const labeledVersion = environmentVersionLabelPattern.exec(output)?.[1];
  if (labeledVersion) return labeledVersion;

  const tokenPattern = new RegExp(`(?:^|[^A-Za-z0-9_.-])(${environmentVersionTokenSource})(?![A-Za-z0-9_.-])`, "i");
  for (const line of output.split(/\r?\n/)) {
    const versionToken = tokenPattern.exec(line)?.[1];
    if (versionToken) return versionToken;
  }

  return output;
}

export function normalizeCustomEnvironmentTool(value: unknown): CustomEnvironmentTool | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<CustomEnvironmentTool>;
  const id = typeof candidate.id === "string" ? candidate.id.trim() : "";
  const command = normalizeEnvironmentCommand(candidate);
  if (!id || BUILTIN_ENVIRONMENT_TOOLS.some((tool) => tool.key === id) || !command) {
    return null;
  }
  const validation = validateCustomEnvironmentToolInput({
    name: typeof candidate.name === "string" ? candidate.name : "",
    command,
  });
  if (!validation.value || Object.keys(validation.errors).length > 0) return null;
  return {
    id,
    ...validation.value,
    enabled: candidate.enabled !== false,
  };
}

export function normalizeBuiltinEnvironmentToolOverride(value: unknown): BuiltinEnvironmentToolOverride | null {
  if (!value || typeof value !== "object") return null;
  const candidate = value as Partial<BuiltinEnvironmentToolOverride>;
  const definition = BUILTIN_ENVIRONMENT_TOOLS.find((tool) => tool.key === candidate.key);
  const command = normalizeEnvironmentCommand(candidate);
  if (!definition || !command) return null;
  const validation = validateCustomEnvironmentToolInput({ name: definition.name, command });
  return validation.value ? { key: definition.key, command: validation.value.command } : null;
}

export function environmentToolRequest(
  key: string,
  customTools: CustomEnvironmentTool[],
  builtinOverrides: BuiltinEnvironmentToolOverride[] = [],
  builtinTools: EnvironmentToolDefinition[] = BUILTIN_ENVIRONMENT_TOOLS,
): EnvironmentToolRequest | null {
  const builtin = builtinTools.find((tool) => tool.key === key);
  const overrideCandidate = builtinOverrides.find((item) => item.key === key);
  const override = normalizeBuiltinEnvironmentToolOverride(overrideCandidate);
  if (builtin && overrideCandidate && !override) return null;
  if (builtin && override) {
    return { kind: "builtin-override", key: builtin.key, command: override.command };
  }
  if (builtin) return { kind: "builtin", key: builtin.key };
  const custom = customTools.find((tool) => tool.id === key && tool.enabled);
  return custom
    ? {
        kind: "custom",
        id: custom.id,
        name: custom.name,
        command: custom.command,
      }
    : null;
}
