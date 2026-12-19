import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { createPreloadLoader } from "../scripts/helpers/load-preload.mjs";
import {
  environmentToolRequest,
  extractEnvironmentVersion,
  formatEnvironmentArguments,
  normalizeBuiltinEnvironmentToolOverride,
  normalizeCustomEnvironmentTool,
  parseEnvironmentArguments,
  validateCustomEnvironmentToolInput,
} from "../src/lib/environmentTools";

type ToolSandbox = {
  platform: string;
  env: Record<string, string>;
  execFileSync?: ReturnType<typeof vi.fn>;
  output?: (executable: string) => string;
};

// Loads the preload detection bridge with child_process mocked, so each test can
// choose the host platform, the inherited environment and the login shell behaviour.
const loadEnvironmentDetection = ({ platform, env, execFileSync = vi.fn(), output = () => "" }: ToolSandbox) => {
  const nodeRequire = createRequire(import.meta.url);
  const spawn = vi.fn((_executable: string, _args: string[], _options?: unknown) => {
    const child = new EventEmitter() as EventEmitter & {
      stdout: EventEmitter;
      stderr: EventEmitter;
      kill: ReturnType<typeof vi.fn>;
    };
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    child.kill = vi.fn();
    queueMicrotask(() => {
      child.stdout.emit("data", Buffer.from(output(String(_executable))));
      child.emit("close", 0);
    });
    return child;
  });
  const execFile = vi.fn(
    (_command: string, _args: string[], _options: unknown, callback: (error: Error | null) => void) => {
      callback(new Error("not found"));
    },
  );
  const sandbox = {
    require: (id: string) => (id === "child_process" ? { spawn, execFile, execFileSync } : nodeRequire(id)),
    process: { platform, env },
    Buffer,
    console,
    URL,
    setTimeout,
    clearTimeout,
    window: {},
  };
  const load = createPreloadLoader(sandbox, sandbox.require);
  const foundation = load("preload/foundation.js");
  const { detectEnvironmentTool } = load("preload/environment-tools.js");
  return { spawn, execFile, execFileSync, foundation, detectEnvironmentTool };
};

describe("environment tools", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("parses quoted arguments and rejects shell operators", () => {
    expect(parseEnvironmentArguments('--version "long value"')).toEqual(["--version", "long value"]);
    expect(parseEnvironmentArguments(formatEnvironmentArguments(["--path", "C:\\Program Files\\Java"]))).toEqual([
      "--path",
      "C:\\Program Files\\Java",
    ]);
    expect(parseEnvironmentArguments('"unfinished')).toBeNull();
    expect(validateCustomEnvironmentToolInput({ name: "Java", command: "java -version" }).errors).toEqual({});
    expect(validateCustomEnvironmentToolInput({ name: "Bad", command: "java & whoami" }).errors).toEqual({
      command: "unsafe",
    });
    expect(validateCustomEnvironmentToolInput({ name: "Bad", command: '"unfinished' }).errors).toEqual({
      command: "unsafe",
    });
  });

  it("extracts Scoop's Version field before installed versions and ANSI colors", () => {
    const output = `🦄 scoop info winc
Name : winc
Description : Editor with tag: 9.9.9 support
Version : 0.3.601
Installed : 0.2.145
           0.2.441`;

    expect(extractEnvironmentVersion(output)).toBe("0.3.601");
    const coloredOutput = output.replace("0.3.601", "\u001B[32m0.3.\u001B[0m601\u001B[0m");
    expect(extractEnvironmentVersion(coloredOutput)).toBe("0.3.601");
  });

  it("extracts prerelease suffixes and quoted Version fields", () => {
    expect(extractEnvironmentVersion("ruby 3.2.2p53 (2023-03-30 revision abc)")).toBe("3.2.2p53");
    expect(extractEnvironmentVersion('Name: demo\nVersion: "1.2.3rc1"\n')).toBe("1.2.3rc1");
  });

  it("normalizes complete commands and migrates legacy split commands", () => {
    expect(
      normalizeCustomEnvironmentTool({
        id: "java",
        name: "Java",
        command: "java",
        versionArgs: ["-version", "C:\\Program Files\\Java"],
        enabled: true,
      }),
    ).toEqual({
      id: "java",
      name: "Java",
      command: formatEnvironmentArguments(["java", "-version", "C:\\Program Files\\Java"]),
      enabled: true,
    });
    expect(normalizeBuiltinEnvironmentToolOverride({ key: "python", command: "uv run python --version" })).toEqual({
      key: "python",
      command: "uv run python --version",
    });
    expect(normalizeCustomEnvironmentTool({ id: "bad", name: "Bad", command: "java", versionArgs: "[]" })).toBeNull();
  });

  it("builds bridge requests with one command", () => {
    expect(
      environmentToolRequest(
        "python",
        [],
        [{ key: "python", command: "uv run python --version" }],
      ),
    ).toEqual({ kind: "builtin-override", key: "python", command: "uv run python --version" });
    expect(
      environmentToolRequest("java", [{ id: "java", name: "Java", command: "java -version", enabled: true }]),
    ).toEqual({ kind: "custom", id: "java", name: "Java", command: "java -version" });
  });

  it("executes a complete command directly with quoted paths and empty arguments", async () => {
    const nodeRequire = createRequire(import.meta.url);
    const spawn = vi.fn((_executable: string, _args: string[]) => {
      const child = new EventEmitter() as EventEmitter & {
        stdout: EventEmitter;
        stderr: EventEmitter;
        kill: ReturnType<typeof vi.fn>;
      };
      child.stdout = new EventEmitter();
      child.stderr = new EventEmitter();
      child.kill = vi.fn();
      const executable = String(_executable);
      const output = executable === "which" ? "/tools/java\n" : "java version 17.0.1\n";
      queueMicrotask(() => {
        child.stdout.emit("data", Buffer.from(output));
        child.emit("close", 0);
      });
      return child;
    });
    const execFile = vi.fn(
      (_command: string, _args: string[], _options: unknown, callback: (error: Error | null) => void) => {
        callback(new Error("not found"));
      },
    );
    const sandbox = {
      require: (id: string) => (id === "child_process" ? { spawn, execFile } : nodeRequire(id)),
      process: { platform: "linux", env: {} },
      Buffer,
      console,
      URL,
      setTimeout,
      clearTimeout,
      window: {},
    };
    const load = createPreloadLoader(sandbox, sandbox.require);
    const foundation = load("preload/foundation.js");
    const { detectEnvironmentTool } = load("preload/environment-tools.js");
    const command = `${JSON.stringify("/Tools/Java Home/java")} -version ""`;
    expect(foundation.normalizeCustomEnvironmentTool({ id: "java", name: "Java", command })).toMatchObject({
      command,
    });
    const result = await detectEnvironmentTool({ kind: "custom", id: "java", name: "Java", command });
    expect(spawn).toHaveBeenNthCalledWith(
      1,
      "/Tools/Java Home/java",
      ["-version", ""],
      expect.objectContaining({ windowsHide: true }),
    );
    expect(result).toMatchObject({ status: "available", version: "java version 17.0.1" });
  });

  it("spawns tools with the login shell environment on macOS/Linux", async () => {
    const shellPath = "/Users/dev/.nvm/versions/node/v22.14.0/bin:/opt/homebrew/bin:/usr/bin:/bin";
    let marker = "";
    const execFileSync = vi.fn(
      () => Buffer.from(`login banner\0${marker}\0PATH=${shellPath}\0NVM_BIN=/Users/dev/.nvm/versions/node/v22.14.0/bin\0`),
    );
    const { spawn, foundation, detectEnvironmentTool } = loadEnvironmentDetection({
      platform: "darwin",
      env: { SHELL: "/bin/zsh", HOME: "/Users/dev", PATH: "/usr/bin:/bin:/usr/sbin:/sbin" },
      execFileSync,
      output: (executable) => (executable === "which" ? "/opt/homebrew/bin/node\n" : "v22.14.0\n"),
    });
    marker = foundation.gitEnvironmentMarker;
    const result = await detectEnvironmentTool({ kind: "builtin", key: "node" });
    // One login shell startup feeds both the version check and the path lookup.
    expect(execFileSync).toHaveBeenCalledExactlyOnceWith(
      "/bin/zsh",
      ["-ilc", expect.stringContaining("env -0")],
      expect.objectContaining({ timeout: foundation.gitEnvironmentBootstrapTimeoutMs }),
    );
    const environment = {
      SHELL: "/bin/zsh",
      HOME: "/Users/dev",
      NVM_BIN: "/Users/dev/.nvm/versions/node/v22.14.0/bin",
      PATH: `${shellPath}:/usr/sbin:/sbin`,
    };
    expect(spawn).toHaveBeenNthCalledWith(1, "node", ["--version"], expect.objectContaining({ env: environment }));
    expect(spawn).toHaveBeenNthCalledWith(2, "which", ["node"], expect.objectContaining({ env: environment }));
    expect(result).toMatchObject({ status: "available", version: "v22.14.0", executablePath: "/opt/homebrew/bin/node" });
  });

  it("keeps the inherited environment when the login shell cannot start", async () => {
    const env = { SHELL: "/usr/bin/fish", HOME: "/home/dev", PATH: "/usr/bin:/bin" };
    const execFileSync = vi.fn(() => {
      throw new Error("spawn /usr/bin/fish ENOENT");
    });
    const { spawn, detectEnvironmentTool } = loadEnvironmentDetection({
      platform: "linux",
      env,
      execFileSync,
      output: () => "Python 3.12.1\n",
    });
    const result = await detectEnvironmentTool({
      kind: "custom",
      id: "uv",
      name: "Python (uv)",
      command: "uv run python --version",
    });
    expect(execFileSync).toHaveBeenCalledExactlyOnceWith("/usr/bin/fish", ["-ilc", expect.any(String)], expect.any(Object));
    expect(spawn).toHaveBeenNthCalledWith(1, "uv", ["run", "python", "--version"], expect.objectContaining({ env }));
    expect(result).toMatchObject({ status: "available", version: "Python 3.12.1" });
  });

  it("keeps the inherited environment on Windows", async () => {
    const { spawn, execFileSync, detectEnvironmentTool } = loadEnvironmentDetection({
      platform: "win32",
      env: { PATH: "C:\\Program Files\\nodejs" },
      output: () => "v22.14.0\n",
    });
    await detectEnvironmentTool({ kind: "builtin", key: "node" });
    expect(execFileSync).not.toHaveBeenCalled();
    expect(spawn).toHaveBeenNthCalledWith(
      1,
      "node",
      ["--version"],
      { stdio: ["ignore", "pipe", "pipe"], windowsHide: true },
    );
  });
});
