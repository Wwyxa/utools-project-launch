import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadPreload } from "../scripts/helpers/load-preload.mjs";
import type { ProjectBridge } from "../src/types";

const temporaryDirectories: string[] = [];

const createBridge = (options: { fileName: string; contents: Buffer; sharp?: ReturnType<typeof vi.fn> }) => {
  const directory = mkdtempSync(join(tmpdir(), "project-icon-test-"));
  temporaryDirectories.push(directory);
  const filePath = join(directory, options.fileName);
  writeFileSync(filePath, options.contents);
  const nodeRequire = createRequire(import.meta.url);
  class SandboxCustomEvent {
    readonly type: string;
    readonly detail: unknown;
    constructor(type: string, init: { detail: unknown }) {
      this.type = type;
      this.detail = init.detail;
    }
  }
  const sandboxWindow = {
    projectBridge: undefined as ProjectBridge | undefined,
    utools: {
      dbStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      getPluginLocalDataPath: () => directory,
      getPluginTempPath: () => join(directory, "tmp"),
      showOpenDialog: () => [filePath],
      sharp: options.sharp,
    },
    dispatchEvent: () => true,
  };
  loadPreload({
    require: (id: string) => (id === "electron" ? { shell: {} } : nodeRequire(id)),
    process: {
      platform: process.platform,
      arch: process.arch,
      pid: process.pid,
      env: { ...process.env, UTOOLS_PROJECT_LAUNCH_LOCAL_DATA_DIR: directory },
      kill: process.kill.bind(process),
      once: () => undefined,
      exit: () => undefined,
    },
    Buffer,
    console,
    CustomEvent: SandboxCustomEvent,
    URL,
    setTimeout,
    clearTimeout,
    window: sandboxWindow,
  });
  return { bridge: sandboxWindow.projectBridge as ProjectBridge };
};

const createSharpMock = () => {
  const output = Buffer.from("RIFF\x00\x00\x00\x00WEBPtest");
  const chain = {
    resize: vi.fn(() => chain),
    webp: vi.fn(() => chain),
    toBuffer: vi.fn(async () => output),
  };
  return { sharp: vi.fn(() => chain), chain, output };
};

afterEach(() => {
  temporaryDirectories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }));
});

describe("local project icon preload", () => {
  it("converts a safe SVG into an embedded WebP data URL", async () => {
    const sharp = createSharpMock();
    const { bridge } = createBridge({
      fileName: "icon.svg",
      contents: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10v10H0z"/></svg>'),
      sharp: sharp.sharp,
    });

    const result = await bridge.pickProjectIcon();
    expect(result.ok).toBe(true);
    expect(result.dataUrl).toBe(`data:image/webp;base64,${sharp.output.toString("base64")}`);
    expect(sharp.chain.resize).toHaveBeenCalledWith(128, 128, {
      fit: "contain",
      background: { r: 0, g: 0, b: 0, alpha: 0 },
    });
  });

  it("rejects unsafe SVG before invoking image conversion", async () => {
    const sharp = createSharpMock();
    const { bridge } = createBridge({
      fileName: "icon.svg",
      contents: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      sharp: sharp.sharp,
    });

    await expect(bridge.pickProjectIcon()).resolves.toMatchObject({ ok: false });
    expect(sharp.sharp).not.toHaveBeenCalled();
  });

  it("rejects oversized files before invoking image conversion", async () => {
    const sharp = createSharpMock();
    const { bridge } = createBridge({
      fileName: "icon.png",
      contents: Buffer.alloc(5 * 1024 * 1024 + 1),
      sharp: sharp.sharp,
    });
    await expect(bridge.pickProjectIcon()).resolves.toMatchObject({ ok: false });
    expect(sharp.sharp).not.toHaveBeenCalled();
  });
});
