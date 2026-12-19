import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { crc32, inflateSync } from "node:zlib";
import { loadPreload } from "../scripts/helpers/load-preload.mjs";
import type { ProjectBridge } from "../src/types";

const temporaryDirectories: string[] = [];

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Only the header is real; the sharp mock accepts any bytes. The trailing marker
// keeps same-sized fixtures from being deduplicated as identical content.
const pngFile = (width: number, height: number, marker = 0) => {
  const file = Buffer.alloc(34);
  pngSignature.copy(file, 0);
  file.writeUInt32BE(13, 8);
  file.write("IHDR", 12, "ascii");
  file.writeUInt32BE(width, 16);
  file.writeUInt32BE(height, 20);
  file[33] = marker;
  return file;
};

// VP8X container header; only the canvas size is real.
const webpFile = (width: number, height: number, marker = 0) => {
  const file = Buffer.alloc(31);
  file.write("RIFF", 0, "ascii");
  file.writeUInt32LE(22, 4);
  file.write("WEBP", 8, "ascii");
  file.write("VP8X", 12, "ascii");
  file.writeUInt32LE(10, 16);
  file.writeUIntLE(width - 1, 24, 3);
  file.writeUIntLE(height - 1, 27, 3);
  file[30] = marker;
  return file;
};

const svgFile = (size: number) =>
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}"><circle/></svg>`);

const buildIco = (frames: Array<{ width: number; height: number; data: Buffer }>) => {
  const directory = Buffer.alloc(6 + frames.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(frames.length, 4);
  let offset = directory.length;
  frames.forEach((frame, index) => {
    const entry = 6 + index * 16;
    directory[entry] = frame.width % 256;
    directory[entry + 1] = frame.height % 256;
    directory.writeUInt32LE(frame.data.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += frame.data.length;
  });
  return Buffer.concat([directory, ...frames.map((frame) => frame.data)]);
};

// A 32-bpp ICO frame: BITMAPINFOHEADER followed by BGRA rows stored bottom-up.
const buildIcoBitmapFrame = (width: number, height: number, rgba: Array<[number, number, number, number]>) => {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(width, 4);
  header.writeInt32LE(height * 2, 8);
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  const pixels = Buffer.alloc(width * height * 4);
  rgba.forEach(([red, green, blue, alpha], index) => {
    const row = height - 1 - Math.floor(index / width);
    pixels.set([blue, green, red, alpha], (row * width + (index % width)) * 4);
  });
  return Buffer.concat([header, pixels]);
};

const decodeRgbaPng = (png: Buffer) => {
  const chunks: Array<{ type: string; body: Buffer; data: Buffer; crc: number }> = [];
  for (let offset = 8; offset < png.length; ) {
    const length = png.readUInt32BE(offset);
    chunks.push({
      type: png.toString("ascii", offset + 4, offset + 8),
      body: png.subarray(offset + 4, offset + 8 + length),
      data: png.subarray(offset + 8, offset + 8 + length),
      crc: png.readUInt32BE(offset + 8 + length),
    });
    offset += 12 + length;
  }
  const header = chunks.find((chunk) => chunk.type === "IHDR")!.data;
  return {
    chunks,
    width: header.readUInt32BE(0),
    height: header.readUInt32BE(4),
    bitDepth: header[8],
    colorType: header[9],
    pixels: inflateSync(Buffer.concat(chunks.filter((chunk) => chunk.type === "IDAT").map((chunk) => chunk.data))),
  };
};

const createBridge = (options: { files?: Record<string, Buffer>; pickedFile?: string; sharp?: ReturnType<typeof vi.fn> } = {}) => {
  const directory = mkdtempSync(join(tmpdir(), "project-icon-test-"));
  temporaryDirectories.push(directory);
  for (const [name, contents] of Object.entries(options.files ?? {})) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), contents);
  }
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
      showOpenDialog: () => [options.pickedFile ? join(directory, options.pickedFile) : ""],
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
  return { bridge: sandboxWindow.projectBridge as ProjectBridge, directory };
};

const createSharpMock = () => {
  const output = Buffer.from("RIFF\x00\x00\x00\x00WEBPtest");
  const inputs: Buffer[] = [];
  const chain = {
    resize: vi.fn(() => chain),
    webp: vi.fn(() => chain),
    toBuffer: vi.fn(async () => output),
  };
  const sharp = vi.fn((input: Buffer) => {
    inputs.push(input);
    return chain;
  });
  return { sharp, chain, inputs, output };
};

const relativePaths = (result: Awaited<ReturnType<ProjectBridge["discoverProjectIcons"]>>) =>
  result.candidates.map((candidate) => candidate.relativePath);

afterEach(() => {
  temporaryDirectories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }));
});

describe("local project icon preload", () => {
  it("converts a safe SVG into an embedded WebP data URL", async () => {
    const sharp = createSharpMock();
    const { bridge } = createBridge({
      files: { "icon.svg": Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10v10H0z"/></svg>') },
      pickedFile: "icon.svg",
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
      files: {
        "icon.svg": Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
      },
      pickedFile: "icon.svg",
      sharp: sharp.sharp,
    });

    await expect(bridge.pickProjectIcon()).resolves.toMatchObject({ ok: false });
    expect(sharp.sharp).not.toHaveBeenCalled();
  });

  it("rejects oversized files before invoking image conversion", async () => {
    const sharp = createSharpMock();
    const { bridge } = createBridge({
      files: { "icon.png": Buffer.alloc(5 * 1024 * 1024 + 1) },
      pickedFile: "icon.png",
      sharp: sharp.sharp,
    });
    await expect(bridge.pickProjectIcon()).resolves.toMatchObject({ ok: false });
    expect(sharp.sharp).not.toHaveBeenCalled();
  });
});

describe("project icon discovery preload", () => {
  it("finds declared, conventional and named icons and leaves out variants and vendored copies", async () => {
    const sharp = createSharpMock();
    const { bridge, directory } = createBridge({
      sharp: sharp.sharp,
      files: {
        "plugin.json": Buffer.from('{"logo":"static/logo.png"}'),
        "static/logo.png": pngFile(256, 256),
        "index.html": Buffer.from('<link rel="icon" href="/favicon.ico">'),
        "public/favicon.ico": buildIco([{ width: 32, height: 32, data: pngFile(32, 32) }]),
        "public/logo.svg": svgFile(64),
        "src-tauri/tauri.conf.json": Buffer.from('{"bundle":{"icon":["icons/128x128.png"]}}'),
        "src-tauri/icons/32x32.png": pngFile(32, 32),
        "src-tauri/icons/128x128.png": pngFile(128, 128),
        "src-tauri/icons/icon.png": pngFile(512, 512),
        "android/app/src/main/res/mipmap-mdpi/ic_launcher.webp": webpFile(48, 48),
        "android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.webp": webpFile(192, 192),
        // Third-party copies use other names, so only the directory rules can keep them out.
        "references/copied/app/src/main/res/mipmap-xxxhdpi/ic_launcher_round.png": pngFile(192, 192, 1),
        "node_modules/dep/src-tauri/icons/dep-logo.png": pngFile(64, 64, 2),
      },
    });

    const result = await bridge.discoverProjectIcons(directory);
    expect(result.ok).toBe(true);
    // Path, source and size of every candidate; the recommendation order is not part of this.
    expect(
      result.candidates
        .map((candidate) => `${candidate.relativePath} ${candidate.source} ${candidate.width}x${candidate.height}`)
        .sort(),
    ).toEqual([
      "android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.webp android 192x192",
      "public/favicon.ico web 32x32",
      "public/logo.svg named 64x64",
      "src-tauri/icons/128x128.png tauri 128x128",
      "src-tauri/icons/icon.png tauri 512x512",
      "static/logo.png utools 256x256",
    ]);
  });

  it("re-encodes the largest ICO bitmap frame as straight-alpha PNG", async () => {
    const sharp = createSharpMock();
    const { bridge, directory } = createBridge({
      sharp: sharp.sharp,
      files: {
        "public/favicon.ico": buildIco([
          { width: 1, height: 1, data: pngFile(1, 1) },
          { width: 2, height: 1, data: buildIcoBitmapFrame(2, 1, [[30, 20, 10, 255], [60, 50, 40, 128]]) },
        ]),
      },
    });

    const result = await bridge.discoverProjectIcons(directory);
    expect(relativePaths(result)).toEqual(["public/favicon.ico"]);
    expect(result.candidates[0]).toMatchObject({ width: 2, height: 1 });

    const png = decodeRgbaPng(sharp.inputs[0]!);
    expect(pngSignature.equals(sharp.inputs[0]!.subarray(0, 8))).toBe(true);
    expect(png.chunks.map((chunk) => chunk.type)).toEqual(["IHDR", "IDAT", "IEND"]);
    expect(png.chunks.every((chunk) => crc32(chunk.body) === chunk.crc)).toBe(true);
    expect([png.width, png.height, png.bitDepth, png.colorType]).toEqual([2, 1, 8, 6]);
    // Filter byte 0 precedes the single row; semi-transparent alpha must stay unpremultiplied.
    expect([...png.pixels]).toEqual([0, 30, 20, 10, 255, 60, 50, 40, 128]);
  });
});

describe("android adaptive icon preload", () => {
  const res = "app/src/main/res";
  const adaptiveIcon = (background: string, foreground: string) =>
    Buffer.from(
      '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
        `  <background android:drawable="${background}" />\n` +
        `  <foreground android:drawable="${foreground}" />\n` +
        '  <monochrome android:drawable="@drawable/ic_launcher_monochrome" />\n' +
        "</adaptive-icon>\n",
    );
  const vector = (body: string, size = 108) =>
    `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="${size}dp" android:height="${size}dp" android:viewportWidth="${size}" android:viewportHeight="${size}">${body}</vector>`;
  const colors = (entries: Record<string, string>) =>
    Buffer.from(
      `<resources>${Object.entries(entries).map(([name, value]) => `<color name="${name}">${value}</color>`).join("")}</resources>`,
    );
  // A module with one adaptive icon named `name` that draws `foreground` over a
  // plain color background. Distinct names and the comment keep its files from being
  // deduplicated against the other modules, so the icon shows up exactly when it
  // is translated.
  const adaptiveIconModule = (module: string, name: string, foreground: string): Record<string, Buffer> => ({
    [`${module}/src/main/res/mipmap-anydpi-v26/${name}.xml`]: Buffer.concat([
      Buffer.from(`<!-- ${module} -->\n`),
      adaptiveIcon("@color/ic_launcher_background", "@drawable/ic_launcher_foreground"),
    ]),
    [`${module}/src/main/res/values/colors.xml`]: colors({ ic_launcher_background: "#2F80ED" }),
    [`${module}/src/main/res/drawable/ic_launcher_foreground.xml`]: Buffer.from(vector(foreground)),
  });

  it("translates the launcher layers into one masked SVG", async () => {
    const sharp = createSharpMock();
    const { bridge, directory } = createBridge({
      sharp: sharp.sharp,
      files: {
        [`${res}/mipmap-anydpi-v26/ic_launcher.xml`]: adaptiveIcon(
          "@drawable/ic_launcher_background",
          "@drawable/ic_launcher_foreground",
        ),
        [`${res}/values/colors.xml`]: colors({ sky: "#2F80ED", deep: "#0B57D0", line: "#941A73E8" }),
        [`${res}/drawable/ic_launcher_background.xml`]: Buffer.from(
          vector(
            '<path android:pathData="M0,0H108V108H0Z"><aapt:attr name="android:fillColor">' +
              '<gradient android:type="linear" android:startX="0" android:startY="0" android:endX="108" android:endY="108">' +
              '<item android:offset="0" android:color="@color/sky"/><item android:offset="1" android:color="@color/deep"/>' +
              "</gradient></aapt:attr></path>",
          ),
        ),
        // Insets are dp on a 108 dp layer, so 28 dp leaves a centered 52 dp box.
        [`${res}/drawable/ic_launcher_foreground.xml`]: Buffer.from(
          '<inset xmlns:android="http://schemas.android.com/apk/res/android" android:drawable="@drawable/ic_wave" android:inset="28dp" />',
        ),
        [`${res}/drawable/ic_wave.xml`]: Buffer.from(
          vector(
            '<group android:scaleX="0.55" android:scaleY="0.55" android:pivotX="32" android:pivotY="32">' +
              '<path android:strokeWidth="4.5" android:strokeLineJoin="round" android:pathData="M32,8 L56,22 L56,42 L32,56 L8,42 L8,22 Z">' +
              '<aapt:attr name="android:strokeColor"><gradient android:type="linear" android:startX="6" android:startY="0" android:endX="58" android:endY="0">' +
              '<item android:offset="0" android:color="#FF22C3FF"/><item android:offset="0.55" android:color="#FF7B5CFF"/><item android:offset="1" android:color="#FFFF3D8B"/>' +
              "</gradient></aapt:attr></path>" +
              '<path android:fillColor="@color/line" android:pathData="M32,32 m-5,0 a5,5 0 1,1 10,0 a5,5 0 1,1 -10,0" />' +
              "</group>",
            64,
          ),
        ),
      },
    });

    const result = await bridge.discoverProjectIcons(directory);
    expect(relativePaths(result)).toEqual([`${res}/mipmap-anydpi-v26/ic_launcher.xml`]);
    const svg = sharp.inputs[0]!.toString("utf8");
    // Layers are 108 dp; only the central 72 dp is shown, clipped to a rounded square.
    expect(svg).toContain('viewBox="18 18 72 72"');
    expect(svg).toContain('<rect x="18" y="18" width="72" height="72" rx="16" ry="16"/>');
    expect(svg).toContain(
      '<linearGradient id="gradient-1" x1="0" y1="0" x2="108" y2="108" gradientUnits="userSpaceOnUse">' +
        '<stop offset="0" stop-color="#2F80ED"/><stop offset="1" stop-color="#0B57D0"/></linearGradient>',
    );
    expect(svg).toContain('<svg x="28" y="28" width="52" height="52" viewBox="0 0 64 64" preserveAspectRatio="none">');
    expect(svg).toContain('transform="translate(32 32) rotate(0) scale(0.55 0.55) translate(-32 -32)"');
    // Unfilled paths stay unfilled instead of taking SVG's black default, and gradient
    // ids stay unique across the layers.
    expect(svg).toContain('fill="none" stroke="url(#gradient-2)" stroke-width="4.5" stroke-linejoin="round"');
    expect(svg).toContain('<stop offset="0.55" stop-color="#7B5CFF"/>');
    // Android's #AARRGGBB becomes #RRGGBB plus opacity.
    expect(svg).toContain('fill="#1A73E8" fill-opacity="0.5804"');
  });

  it("prefers stored pixels and leaves out icons it cannot translate faithfully", async () => {
    const sharp = createSharpMock();
    const { bridge, directory } = createBridge({
      sharp: sharp.sharp,
      files: {
        [`${res}/mipmap-xxxhdpi/ic_launcher.webp`]: webpFile(192, 192),
        ...adaptiveIconModule("app", "ic_launcher", '<path android:pathData="M30,30H78V78H30Z" android:fillColor="#FFFFFF"/>'),
        // Clip paths have no equivalent here.
        ...adaptiveIconModule(
          "clipped",
          "ic_launcher_round",
          '<clip-path android:pathData="M0,0H108V108H0Z"/><path android:pathData="M30,30H78V78H30Z" android:fillColor="#FFFFFF"/>',
        ),
        // Path data is copied into the SVG attribute, so it must be path syntax and nothing else.
        ...adaptiveIconModule(
          "injected",
          "ic_launcher_alt",
          `<path android:pathData='M30,30H78V78H30Z" onload="alert(1)' android:fillColor="#FFFFFF"/>`,
        ),
      },
    });

    const result = await bridge.discoverProjectIcons(directory);
    expect(relativePaths(result)).toEqual([`${res}/mipmap-xxxhdpi/ic_launcher.webp`]);
    expect(sharp.inputs).toHaveLength(1);
  });
});
