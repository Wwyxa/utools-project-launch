import { afterEach, describe, expect, it, vi } from "vitest";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";
import { createPreloadLoader } from "../scripts/helpers/load-preload.mjs";
import {
  environmentToolRequest,
  formatEnvironmentArguments,
  normalizeBuiltinEnvironmentToolOverride,
  normalizeCustomEnvironmentTool,
  parseEnvironmentArguments,
  validateCustomEnvironmentToolInput,
} from "../src/lib/environmentTools";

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
});
