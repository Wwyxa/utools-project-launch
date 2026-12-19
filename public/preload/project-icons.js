const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const crypto = require("crypto");
const { expandPath, ignoredFileTreeDirs, readJsonFile } = require("./foundation.js");

const maxInputBytes = 5 * 1024 * 1024;
const maxOutputBytes = 256 * 1024;
const allowedExtensions = new Set([".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".ico"]);
const safeEmbeddedPngPattern =
  /((?:href|xlink:href|src)\s*=\s*["'])data:image\/png;base64,[A-Za-z0-9+/]+={0,2}(["'])/gi;
const unsafeSvgPattern =
  /<!doctype|<!entity|@import|<\/?(?:script|iframe|object|embed|foreignobject)\b|\bon[a-z][\w-]*\s*=|javascript\s*:|\b(?:href|xlink:href|src)\s*=\s*["']?(?:https?:|ftp:|file:|data:|\/\/|\\\\)|url\(\s*["']?(?:https?:|ftp:|file:|data:|\/\/|\\\\)/i;

const maxIconCandidates = 24;
const maxIconCandidatesPerGroup = 5;
const maxIconHeadBytes = 8192;
const maxIconHtmlBytes = 512 * 1024;
const maxDirectoryListings = 1500;
const maxGlobDepth = 3;
const maxPatternMatches = 200;
const maxAnchorSubdirectories = 80;
const maxNamedMatchesPerDirectory = 40;

// Icon locations that are conventional for a project type. A leading `**` descends
// at most three directory levels, so module folders such as `android/app` are covered.
const platformIconRules = [
  {
    source: "electron",
    patterns: [
      "build/icon.png",
      "build/icon.svg",
      "build/icon.ico",
      "build/logo.png",
      "build/logo.svg",
      "resources/icon.png",
      "resources/icon.ico",
      "assets/icon.png",
    ],
  },
  { source: "tauri", patterns: ["**/src-tauri/icons/*.png", "**/src-tauri/icons/*.ico"], collapse: true },
  {
    source: "android",
    patterns: [
      // Raster fallbacks and the Play Store listing icon.
      "**/src/main/res/mipmap-*/ic_launcher*.png",
      "**/src/main/res/mipmap-*/ic_launcher*.webp",
      "**/src/main/ic_launcher*.png",
      // Adaptive icons assembled from XML drawables when no raster exists.
      "**/src/main/res/mipmap-anydpi*/ic_launcher*.xml",
    ],
    collapse: true,
  },
  { source: "ios", patterns: ["**/*.xcassets/AppIcon.appiconset/*.png"], collapse: true },
  {
    source: "flutter",
    patterns: ["web/icons/*.png", "web/favicon.png", "windows/runner/resources/app_icon.ico"],
    collapse: true,
  },
  { source: "harmony", patterns: ["AppScope/resources/base/media/app_icon.png"] },
];

// Icon-like file names are scanned in these folders and one level below them.
const projectIconAnchors = [
  ".",
  "public",
  "static",
  "assets",
  "images",
  "img",
  "icons",
  "resources",
  "resource",
  "src",
  "src/assets",
  "docs",
  "design",
  "graphics",
  ".github",
  "branding",
];

// Monorepos often keep the application in a nested folder.
const projectIconSubRoots = [".", "frontend", "client", "web", "apps/*", "plugins/*"];
const subRootPattern = /^(.*)\/\*$/;

const htmlIconFiles = ["index.html", "public/index.html", "src/index.html", "src/app.html", "app/index.html", "app/template.html"];
const htmlLinkPattern = /<link\b[^>]*>/gi;

// `logo-dark` and `ic_launcher_amber` are variants, so they rank below the plain names.
const exactIconNamePattern =
  /^(?:logo|logotype|wordmark|brand|app[_-]?icon|appicon|app[_-]?logo|project[_-]?logo|launcher|ic_launcher(?:[_-](?:round|playstore))?)$/;
const prefixIconNamePattern =
  /^(?:logo|logotype|wordmark|brand(?:ing)?|app[_-]?icon|appicon|app[_-]?logo|project[_-]?logo|launcher|ic_launcher|icon|favicon|fav[_-]?icon|apple[_-]?touch[_-]?icon|apple[_-]?icon|android[_-]chrome|msapplication[_-]?icon|mstile)(?![a-z])/;
const excludedIconNamePattern = /background|banner|splash|placeholder|spinner|loading|watermark|cover|social|header|footer|og-/;
// Third-party and sample code checked into a project is not the project's own artwork.
const referenceDirectoryPattern = /^(?:references?|third[_-]?party|extern(?:al)?|examples?|demos?|samples?|templates|test-assets)$/i;
// On these platforms the conventional icon is the application icon itself and ranks
// beside a `logo`; websites usually brand themselves through a separate logo file.
const appIconSources = new Set(["utools", "electron", "tauri", "android", "ios", "harmony", "flutter", "vscode", "extension", "godot"]);

const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const crcTable = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

const iconPickFailure = (message) => ({ ok: false, message });

const isPng = (buffer) => buffer.length >= 24 && pngSignature.equals(buffer.subarray(0, 8));

const crc32 = (buffer) => {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

const pngChunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};

const encodeRgbaPng = (width, height, rgba) => {
  // One filter byte (None) precedes every row.
  const stride = width * 4;
  const rows = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    rgba.copy(rows, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // straight (non-premultiplied) RGBA
  return Buffer.concat([
    pngSignature,
    pngChunk("IHDR", header),
    pngChunk("IDAT", zlib.deflateSync(rows)),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
};

// ICO bitmaps are DIB payloads without the BITMAPFILEHEADER: BGRA rows stored
// bottom-up, optionally followed by a 1-bpp AND mask for icons without an alpha channel.
function decodeIcoBitmap(frame, width, height) {
  if (frame.length < 40) return null;
  const headerSize = frame.readUInt32LE(0);
  const bits = frame.readUInt16LE(14);
  if (headerSize < 40 || (bits !== 32 && bits !== 24) || frame.readUInt32LE(16) !== 0) {
    return null;
  }
  const bytesPerPixel = bits / 8;
  const colorStride = Math.ceil((width * bytesPerPixel) / 4) * 4;
  const maskStride = Math.ceil(width / 32) * 4;
  const maskOffset = headerSize + colorStride * height;
  if (maskOffset + (bits === 24 ? maskStride * height : 0) > frame.length) return null;

  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceRow = headerSize + (height - 1 - y) * colorStride;
    const maskRow = maskOffset + (height - 1 - y) * maskStride;
    for (let x = 0; x < width; x += 1) {
      const source = sourceRow + x * bytesPerPixel;
      const target = (y * width + x) * 4;
      rgba[target] = frame[source + 2];
      rgba[target + 1] = frame[source + 1];
      rgba[target + 2] = frame[source];
      rgba[target + 3] =
        bits === 32 ? frame[source + 3] : frame[maskRow + (x >> 3)] & (0x80 >> (x & 7)) ? 0 : 255;
    }
  }
  return encodeRgbaPng(width, height, rgba);
}

// sharp cannot read ICO containers; keep the largest frame as PNG bytes.
function readIcoFrames(buffer) {
  if (buffer.length < 6 || buffer.readUInt16LE(0) !== 0 || buffer.readUInt16LE(2) !== 1) return [];
  const frames = [];
  const count = Math.min(buffer.readUInt16LE(4), 64);
  for (let index = 0; index < count; index += 1) {
    const entry = 6 + index * 16;
    if (entry + 16 > buffer.length) break;
    const size = buffer.readUInt32LE(entry + 8);
    const offset = buffer.readUInt32LE(entry + 12);
    if (offset + size > buffer.length) continue;
    frames.push({ width: buffer[entry] || 256, height: buffer[entry + 1] || 256, offset, size });
  }
  return frames;
}

function extractIcoFrame(buffer) {
  let best = null;
  for (const frame of readIcoFrames(buffer)) {
    const data = buffer.subarray(frame.offset, frame.offset + frame.size);
    const pixels = isPng(data) ? data : decodeIcoBitmap(data, frame.width, frame.height);
    if (pixels && (!best || frame.width * frame.height > best.frame.width * best.frame.height)) {
      best = { frame, pixels };
    }
  }
  return best ? best.pixels : null;
}

const readPngSize = (buffer) => (isPng(buffer) ? { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) } : null);

// Header-only dimension lookup for ranking; formats sharp decodes but this cannot
// read simply rank as unknown size.
function readRasterSize(buffer, extension) {
  if (isPng(buffer)) return readPngSize(buffer);
  if (extension === ".webp" && buffer.length >= 30 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") {
    const kind = buffer.toString("ascii", 12, 16);
    if (kind === "VP8 ") return { width: buffer.readUInt16LE(26) & 0x3fff, height: buffer.readUInt16LE(28) & 0x3fff };
    if (kind === "VP8L") {
      return {
        width: 1 + (buffer[21] | ((buffer[22] & 0x3f) << 8)),
        height: 1 + (((buffer[22] & 0xc0) >> 6) | (buffer[23] << 2) | ((buffer[24] & 0x0f) << 10)),
      };
    }
    if (kind === "VP8X") return { width: 1 + buffer.readUIntLE(24, 3), height: 1 + buffer.readUIntLE(27, 3) };
  }
  if (extension === ".gif" && buffer.length >= 10 && buffer.toString("ascii", 0, 3) === "GIF") {
    return { width: buffer.readUInt16LE(6), height: buffer.readUInt16LE(8) };
  }
  if (extension === ".bmp" && buffer.length >= 26 && buffer[0] === 0x42 && buffer[1] === 0x4d) {
    return { width: Math.abs(buffer.readInt32LE(18)), height: Math.abs(buffer.readInt32LE(22)) };
  }
  return null;
}

function readSvgSize(text) {
  const tag = /<svg\b[^>]*>/.exec(text)?.[0] || "";
  const attribute = (name) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, "i").exec(tag)?.[1] || "";
  const [x, y, width, height] = attribute("viewBox").trim().split(/[\s,]+/).map(Number);
  if (width > 0 && height > 0 && Number.isFinite(x) && Number.isFinite(y)) return { width, height };
  const widthValue = parseFloat(attribute("width"));
  const heightValue = parseFloat(attribute("height"));
  return widthValue > 0 && heightValue > 0 ? { width: widthValue, height: heightValue } : null;
}

const lstatEntry = (targetPath) => {
  try {
    // lstat keeps symlinked files and directories out of the candidate set.
    const stats = fs.lstatSync(targetPath);
    return stats.isSymbolicLink() ? null : stats;
  } catch (error) {
    return null;
  }
};

const isSkippedDirectory = (name) =>
  name.startsWith(".") || ignoredFileTreeDirs.has(name) || referenceDirectoryPattern.test(name);

const escapePattern = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function createIconScanner() {
  let listings = 0;
  const directoryCache = new Map();
  const descendantCache = new Map();

  // Dirent types come from lstat, so symlinked entries are never followed.
  const listDirectory = (directoryPath) => {
    if (!directoryCache.has(directoryPath)) {
      let entries = null;
      if (listings < maxDirectoryListings) {
        listings += 1;
        try {
          entries = fs
            .readdirSync(directoryPath, { withFileTypes: true })
            .filter((entry) => !entry.isSymbolicLink() && (entry.isFile() || entry.isDirectory()))
            .map((entry) => ({
              name: entry.name,
              lowerName: entry.name.toLowerCase(),
              file: entry.isFile(),
              directory: entry.isDirectory(),
            }))
            .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
        } catch (error) {
          entries = null;
        }
      }
      directoryCache.set(directoryPath, entries);
    }
    return directoryCache.get(directoryPath);
  };

  // Every directory within the glob depth, including the base itself.
  const descendants = (basePath) => {
    if (!descendantCache.has(basePath)) {
      const result = [[basePath, 0]];
      for (let index = 0; index < result.length; index += 1) {
        const [directoryPath, depth] = result[index];
        if (depth >= maxGlobDepth) continue;
        for (const entry of listDirectory(directoryPath) || []) {
          if (entry.directory && !isSkippedDirectory(entry.name)) {
            result.push([path.join(directoryPath, entry.name), depth + 1]);
          }
        }
      }
      descendantCache.set(basePath, result);
    }
    return descendantCache.get(basePath);
  };

  const bases = (rootPath) => {
    const result = [];
    for (const subRoot of projectIconSubRoots) {
      const match = subRootPattern.exec(subRoot);
      if (match) {
        const parent = path.join(rootPath, match[1]);
        for (const entry of listDirectory(parent) || []) {
          if (entry.directory && !isSkippedDirectory(entry.name)) {
            result.push([path.join(parent, entry.name), false]);
          }
        }
      } else if (lstatEntry(path.join(rootPath, subRoot))?.isDirectory()) {
        result.push([path.join(rootPath, subRoot), subRoot === "."]);
      }
    }
    return result;
  };

  const resolve = (basePath, pattern) => {
    let matches = [{ directoryPath: basePath, depth: 0 }];
    const segments = pattern.split("/");
    for (let index = 0; index < segments.length && matches.length > 0; index += 1) {
      if (segments[index] === "**") {
        matches = matches.flatMap((match) =>
          descendants(match.directoryPath)
            .filter(([, depth]) => depth <= maxGlobDepth - match.depth)
            .map(([directoryPath, depth]) => ({ directoryPath, depth: match.depth + depth })),
        );
        continue;
      }
      if (!segments[index].includes("*")) {
        // Fold literal segments into one existence probe.
        let end = index;
        while (end + 1 < segments.length && segments[end + 1] !== "**" && !segments[end + 1].includes("*")) end += 1;
        const literal = segments.slice(index, end + 1).join("/");
        const isFile = end === segments.length - 1;
        matches = matches.flatMap((match) => {
          const targetPath = path.join(match.directoryPath, literal);
          const stats = lstatEntry(targetPath);
          return stats && (isFile ? stats.isFile() : stats.isDirectory())
            ? [{ directoryPath: targetPath, depth: match.depth + end - index + 1 }]
            : [];
        });
        index = end;
        continue;
      }
      const isFile = index === segments.length - 1;
      const expression = new RegExp(`^${segments[index].split("*").map(escapePattern).join("[^/]*")}$`, "i");
      matches = matches.flatMap((match) =>
        (listDirectory(match.directoryPath) || [])
          .filter((entry) => (isFile ? entry.file : entry.directory) && expression.test(entry.name))
          .map((entry) => ({ directoryPath: path.join(match.directoryPath, entry.name), depth: match.depth + 1 })),
      );
      if (matches.length > maxPatternMatches) matches.length = maxPatternMatches;
    }
    return matches.map((match) => match.directoryPath);
  };

  return { bases, listDirectory, resolve };
}

function iconList(value) {
  if (typeof value === "string") return [value];
  return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
}

function readPackageJsonIconReferences(manifest) {
  const references = [];
  const build = manifest.build && typeof manifest.build === "object" ? manifest.build : null;
  if (build) {
    const resources = typeof build.directories?.buildResources === "string" ? build.directories.buildResources : "build";
    const declared = typeof build.icon === "string" ? build.icon : "";
    if (declared && allowedExtensions.has(path.extname(declared).toLowerCase())) {
      references.push({ reference: declared, source: "electron" });
    } else {
      // electron-builder falls back to icon.png/.ico in the resources folder.
      for (const extension of [".png", ".ico", ".svg"]) {
        references.push({ reference: `${declared || path.join(resources, "icon")}${extension}`, source: "electron" });
      }
    }
  }
  if (typeof manifest.window?.icon === "string") references.push({ reference: manifest.window.icon, source: "electron" });
  if (typeof manifest.icon === "string") references.push({ reference: manifest.icon, source: "vscode" });
  return references;
}

function readWebManifestIconReferences(manifest) {
  // Browser extensions declare manifest_version; web app manifests do not.
  const source = manifest.manifest_version === undefined ? "web" : "extension";
  const icons = manifest.icons;
  const references = (Array.isArray(icons) ? icons : icons && typeof icons === "object" ? Object.values(icons) : [])
    .map((icon) => (typeof icon === "string" ? icon : icon?.src))
    .filter((reference) => typeof reference === "string")
    .map((reference) => ({ reference, source }));
  for (const key of ["browser_action", "page_action", "action"]) {
    const declared = manifest[key]?.default_icon;
    const values = declared && typeof declared === "object" && !Array.isArray(declared) ? Object.values(declared) : [].concat(declared ?? []);
    for (const reference of values) {
      if (typeof reference === "string") references.push({ reference, source: "extension" });
    }
  }
  return references;
}

const readJsonReferences = (manifestPath, extract) => {
  const manifest = readJsonFile(manifestPath);
  return manifest && typeof manifest === "object" ? extract(manifest) : [];
};

const readWebManifestReferences = (manifestPath) => {
  let manifest = readJsonFile(manifestPath);
  if (!manifest) {
    // Hand-edited web manifests sometimes keep comments or trailing commas.
    try {
      const text = fs.readFileSync(manifestPath, "utf8");
      manifest = { icons: [...text.matchAll(/"src"\s*:\s*"([^"]+)"/g)].map((match) => ({ src: match[1] })) };
    } catch (error) {
      return [];
    }
  }
  return manifest && typeof manifest === "object" ? readWebManifestIconReferences(manifest) : [];
};

function readGodotIconReference(manifestPath) {
  let text;
  try {
    text = fs.readFileSync(manifestPath, "utf8");
  } catch (error) {
    return [];
  }
  const reference = /^config\/icon\s*=\s*"res:\/\/([^"]+)"/m.exec(text)?.[1];
  return reference ? [{ reference, source: "godot" }] : [];
}

// Icon paths declared by project manifests, resolved against the manifest folder.
// The `public/` entries cover uTools plugins whose sources are built into dist/.
const manifestIconReaders = [
  {
    file: "plugin.json",
    read: (manifestPath) =>
      readJsonReferences(manifestPath, (manifest) =>
        typeof manifest.logo === "string" ? [{ reference: manifest.logo, source: "utools" }] : [],
      ),
  },
  {
    file: "public/plugin.json",
    read: (manifestPath) =>
      readJsonReferences(manifestPath, (manifest) =>
        typeof manifest.logo === "string" ? [{ reference: manifest.logo, source: "utools" }] : [],
      ),
  },
  { file: "package.json", read: (manifestPath) => readJsonReferences(manifestPath, readPackageJsonIconReferences) },
  { file: "tauri.conf.json", read: (manifestPath) => readTauriIconReferences(manifestPath) },
  { file: "src-tauri/tauri.conf.json", read: (manifestPath) => readTauriIconReferences(manifestPath) },
  { file: "project.godot", read: readGodotIconReference },
  { file: "manifest.json", read: readWebManifestReferences },
  { file: "manifest.webmanifest", read: readWebManifestReferences },
  { file: "site.webmanifest", read: readWebManifestReferences },
  { file: "public/manifest.json", read: readWebManifestReferences },
  { file: "public/manifest.webmanifest", read: readWebManifestReferences },
  { file: "public/site.webmanifest", read: readWebManifestReferences },
  { file: "static/manifest.json", read: readWebManifestReferences },
  { file: "static/manifest.webmanifest", read: readWebManifestReferences },
];

function readTauriIconReferences(manifestPath) {
  return readJsonReferences(manifestPath, (manifest) =>
    iconList(manifest.bundle?.icon).map((reference) => ({ reference, source: "tauri" })),
  );
}

function resolveIconReference(rootPath, baseDirectory, reference) {
  if (typeof reference !== "string") return null;
  const normalized = reference
    .trim()
    .replace(/^res:\/\//, "")
    .replace(/[?#].*$/, "")
    .replace(/^\/+/, "");
  if (!normalized || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(normalized)) return null;
  if (!allowedExtensions.has(path.extname(normalized).toLowerCase())) return null;
  const targetPath = path.resolve(baseDirectory, normalized);
  const relative = path.relative(rootPath, targetPath);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return null;
  return lstatEntry(targetPath)?.isFile() ? targetPath : null;
}

function readHtmlIconReferences(filePath) {
  const stats = lstatEntry(filePath);
  if (!stats?.isFile() || stats.size > maxIconHtmlBytes) return [];
  let html;
  try {
    html = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    return [];
  }
  const references = [];
  for (const match of html.matchAll(htmlLinkPattern)) {
    const tag = match[0];
    const rel = /\brel\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1] || "";
    if (!/(?:^|\s)(?:icon|apple-touch-icon(?:-precomposed)?)(?:\s|$)/i.test(rel)) continue;
    const href = /\bhref\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    if (href) references.push(href);
  }
  return references;
}

// Template placeholders (`<%= BASE_URL %>`, `%PUBLIC_URL%`, `{{...}}`) are not part of the path.
const cleanHtmlReference = (reference) =>
  reference
    .replace(/<%[\s\S]*?%>|\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}/g, "")
    .replace(/%[A-Za-z_][\w.-]*%|__[A-Z_]+__/g, "");

// Size and scale suffixes (`icon-192`, `AppIcon60x60@2x~ipad`, `128x128`) name
// variants of one image and do not change its base name.
const stripIconSizeTokens = (stem) =>
  stem.replace(/@\d+x(?!\w)/g, "").replace(/~?(?:ipad|iphone)/g, "").replace(/\d+(?:[x×.]\d+)?/g, "");

function iconNameWeight(fileName) {
  if (excludedIconNamePattern.test(fileName)) return 0;
  const stem = stripIconSizeTokens(fileName.toLowerCase().replace(/\.[^.]+$/, "")).replace(/^[\s@~_.\-]+|[\s@~_.\-]+$/g, "");
  if (exactIconNamePattern.test(stem)) return 3;
  return prefixIconNamePattern.test(stem) ? 2 : 0;
}

// Variants collapse into the family key of their base name.
const sizeOnlyFamily = "\u0000size";
function iconFamilyKey(filePath) {
  const family = stripIconSizeTokens(path.basename(filePath).toLowerCase().replace(/\.[^.]+$/, "")).replace(
    /[\s@~_.\-]+/g,
    "",
  );
  return family || sizeOnlyFamily;
}

// The shorter side drives legibility at icon sizes; very wide wordmarks are penalized.
function iconQuality(size) {
  if (!size) return 0;
  const short = Math.min(size.width, size.height);
  const wide = Math.max(size.width, size.height) / short > 2.5 ? 0.5 : 1;
  return Math.round(Math.min(short, 4096) * wide);
}

// ── Android adaptive icons ───────────────────────────────────────────────────
// An adaptive icon is XML naming a background and a foreground drawable, each
// drawn on a 108 dp canvas. Launchers mask it and show only the central 72 dp, so
// both layers are translated into one SVG of that window under a rounded-square
// mask. Anything without a faithful SVG equivalent is rejected instead of being
// drawn approximately.

const adaptiveIconCanvas = 108;
const adaptiveIconVisible = 72;
const adaptiveIconMaskRadius = 16;
const adaptiveIconSize = 192;
const maxAndroidResourceBytes = 512 * 1024;
const maxAndroidResourceFiles = 64;
const maxAndroidColorDepth = 4;
const maxAndroidDrawableDepth = 4;

const xmlTagPattern =
  /<!--[\s\S]*?-->|<\/([A-Za-z][\w:.-]*)\s*>|<([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
const xmlAttributePattern = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
// Path data is copied into an SVG attribute, so it may contain path syntax only.
const svgPathPattern = /^[Mm][MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]*$/;
const androidDimensionPattern = /^(-?\d+(?:\.\d+)?)(?:dp|dip|px|sp)?$/;
const androidDrawableReferencePattern = /^@drawable\/([\w.-]+)$/;
const androidPlatformColors = { white: "#FFFFFFFF", black: "#FF000000", transparent: "#00000000" };
const svgLineJoins = new Set(["miter", "round", "bevel"]);
const svgLineCaps = new Set(["butt", "round", "square"]);
const gradientPaintProperties = { "android:fillColor": "fill", "android:strokeColor": "stroke" };
const unsupportedIcon = Symbol("unsupported icon");

const unsupported = () => {
  throw unsupportedIcon;
};

const formatNumber = (value) => String(Math.round(value * 1e4) / 1e4);
const androidAttribute = (element, name) => element.attrs[`android:${name}`];

function xmlAttributeValue(attributeText, name) {
  for (const attribute of attributeText.matchAll(xmlAttributePattern)) {
    if (attribute[1] === name) return attribute[2] ?? attribute[3];
  }
  return undefined;
}

// Elements and attributes only, which is all Android resource files need here.
// Returns a virtual root whose children are the document elements.
function parseXmlElement(source) {
  const root = { name: "", attrs: {}, children: [], parent: null };
  let current = root;
  for (const match of source.matchAll(xmlTagPattern)) {
    if (match[0].startsWith("<!--")) continue;
    if (match[1]) {
      current = current.parent || root;
      continue;
    }
    const element = { name: match[2], attrs: {}, children: [], parent: current };
    for (const attribute of (match[3] || "").matchAll(xmlAttributePattern)) {
      element.attrs[attribute[1]] = attribute[2] ?? attribute[3];
    }
    current.children.push(element);
    if (!match[4]) current = element;
  }
  return root;
}

function androidNumber(element, name, fallback) {
  const value = androidAttribute(element, name);
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isFinite(number)) unsupported();
  return number;
}

function androidDimension(element, name, fallback) {
  const value = androidAttribute(element, name);
  if (value === undefined) return fallback;
  const match = androidDimensionPattern.exec(value.trim());
  if (!match) unsupported();
  return Number(match[1]);
}

function readAndroidResourceFile(filePath) {
  if (!filePath) return unsupported();
  const stats = lstatEntry(filePath);
  if (!stats?.isFile() || stats.size > maxAndroidResourceBytes) unsupported();
  let contents;
  try {
    contents = fs.readFileSync(filePath, "utf8");
  } catch (error) {
    unsupported();
  }
  return contents;
}

// Colors of the default `values/` configuration; night and other qualifiers are ignored.
function loadAndroidResources(resDirectory) {
  const valuesDirectory = path.join(resDirectory, "values");
  let files = [];
  if (lstatEntry(valuesDirectory)?.isDirectory()) {
    try {
      files = fs.readdirSync(valuesDirectory);
    } catch (error) {
      files = [];
    }
  }
  const colors = new Map();
  for (const file of files.slice(0, maxAndroidResourceFiles)) {
    if (!/\.xml$/i.test(file)) continue;
    let source;
    try {
      source = readAndroidResourceFile(path.join(resDirectory, "values", file));
    } catch (error) {
      if (error !== unsupportedIcon) throw error;
      continue;
    }
    for (const match of source.matchAll(/<color\b([^>]*)>([^<]*)<\/color>/g)) {
      const name = xmlAttributeValue(match[1], "name");
      if (name !== undefined && !colors.has(name)) colors.set(name, match[2].trim());
    }
  }
  return { directory: resDirectory, colors };
}

// Android writes alpha first (#AARRGGBB) while SVG writes it last (#RRGGBBAA).
// Returns `{ color, alpha }`, null for `@null`, and rejects what it cannot resolve.
function parseAndroidColor(value, resources, depth = 0) {
  if (typeof value !== "string") unsupported();
  const trimmed = value.trim();
  if (trimmed === "@null") return null;
  const platform = /^@android:color\/(\w+)$/.exec(trimmed);
  const reference = /^@color\/([\w.]+)$/.exec(trimmed);
  if (platform || reference) {
    const target = platform ? androidPlatformColors[platform[1]] : resources.colors.get(reference[1]);
    if (target === undefined || depth >= maxAndroidColorDepth) unsupported();
    return parseAndroidColor(target, resources, depth + 1);
  }
  const digits = /^#([0-9A-Fa-f]+)$/.exec(trimmed)?.[1];
  if (!digits || ![3, 4, 6, 8].includes(digits.length)) unsupported();
  // 3 and 6 digits are RGB; 4 and 8 digits put the alpha in front.
  const rgb = digits.length === 4 ? digits.slice(1) : digits.length === 8 ? digits.slice(2) : digits;
  const [red, green, blue] = (rgb.length === 3 ? rgb.split("").map((digit) => digit.repeat(2)) : rgb.match(/.{2}/g)).map(
    (channel) => channel.toUpperCase(),
  );
  const alpha = digits.length === 4 ? digits[0].repeat(2) : digits.length === 8 ? digits.slice(0, 2) : "FF";
  return { color: `#${red}${green}${blue}`, alpha: parseInt(alpha, 16) / 255 };
}

// `fill="#RRGGBB" fill-opacity="0.58"`; fully transparent paints are not drawn.
function svgPaint(color, property, alpha = 1) {
  if (!color) return `${property}="none"`;
  const opacity = color.alpha * alpha;
  if (opacity <= 0) return `${property}="none"`;
  return `${property}="${color.color}"${
    opacity < 1 ? ` ${property}-opacity="${formatNumber(opacity)}"` : ""
  }`;
}

// Gradients use viewport (user space) units. Returns the id that references them.
function renderGradient(gradient, resources, context) {
  const type = androidAttribute(gradient, "type") ?? "linear";
  let tag = "linearGradient";
  let geometry = "";
  if (type === "linear") {
    const start = [androidNumber(gradient, "startX", NaN), androidNumber(gradient, "startY", NaN)];
    const end = [androidNumber(gradient, "endX", NaN), androidNumber(gradient, "endY", NaN)];
    if (![...start, ...end].every(Number.isFinite)) unsupported();
    geometry = `x1="${formatNumber(start[0])}" y1="${formatNumber(start[1])}" x2="${formatNumber(end[0])}" y2="${formatNumber(end[1])}"`;
  } else if (type === "radial") {
    tag = "radialGradient";
    const radius = androidNumber(gradient, "gradientRadius", NaN);
    if (!Number.isFinite(radius)) unsupported();
    geometry = `cx="${formatNumber(androidNumber(gradient, "centerX", 0))}" cy="${formatNumber(androidNumber(gradient, "centerY", 0))}" r="${formatNumber(radius)}"`;
  } else {
    // Sweep gradients start at an Android-specific angle.
    unsupported();
  }

  const items = gradient.children.filter((child) => child.name === "item");
  // Stops spell out their offsets; only the start/center/end shorthand uses fixed ones.
  const stops =
    items.length > 0
      ? items.map((item) => {
          const offset = androidNumber(item, "offset", NaN);
          if (!Number.isFinite(offset)) unsupported();
          return { offset, color: androidAttribute(item, "color") };
        })
      : [
          { offset: 0, color: androidAttribute(gradient, "startColor") },
          ...(androidAttribute(gradient, "centerColor") === undefined
            ? []
            : [{ offset: 0.5, color: androidAttribute(gradient, "centerColor") }]),
          { offset: 1, color: androidAttribute(gradient, "endColor") },
        ];
  if (stops.some((stop) => stop.color === undefined)) unsupported();
  const id = `gradient-${++context.gradientCount}`;
  const body = stops
    .map((stop) => {
      const color = parseAndroidColor(stop.color, resources);
      if (!color) unsupported();
      return `<stop offset="${formatNumber(stop.offset)}" stop-color="${color.color}"${
        color.alpha < 1 ? ` stop-opacity="${formatNumber(color.alpha)}"` : ""
      }/>`;
    })
    .join("");
  context.definitions.push(`<${tag} id="${id}" ${geometry} gradientUnits="userSpaceOnUse">${body}</${tag}>`);
  return id;
}

function renderVectorPath(element, resources, context) {
  const pathData = androidAttribute(element, "pathData");
  if (typeof pathData !== "string" || !svgPathPattern.test(pathData)) unsupported();
  for (const name of ["trimPathStart", "trimPathEnd", "trimPathOffset", "tint", "tintMode", "tintBlendMode"]) {
    if (androidAttribute(element, name) !== undefined) unsupported();
  }

  const paints = { fill: { kind: "none" }, stroke: { kind: "none" } };
  for (const property of ["fill", "stroke"]) {
    const value = androidAttribute(element, `${property}Color`);
    if (value !== undefined) paints[property] = { kind: "color", value: parseAndroidColor(value, resources) };
  }
  // Gradients are inline resources: <aapt:attr name="android:fillColor"><gradient/></aapt:attr>.
  for (const child of element.children) {
    const property = child.name === "aapt:attr" ? gradientPaintProperties[child.attrs.name] : undefined;
    const gradient = child.children.find((grandchild) => grandchild.name === "gradient");
    if (!property || !gradient || paints[property].kind !== "none") unsupported();
    paints[property] = { kind: "gradient", value: renderGradient(gradient, resources, context) };
  }

  const paintAttribute = (property) => {
    const paint = paints[property];
    const alpha = androidNumber(element, `${property}Alpha`, 1);
    if (paint.kind === "none") return property === "fill" ? ' fill="none"' : "";
    const opacity = (paint.kind === "color" ? paint.value?.alpha ?? 0 : 1) * alpha;
    if (opacity <= 0) return ` ${property}="none"`;
    const reference = paint.kind === "gradient" ? `url(#${paint.value})` : paint.value.color;
    return ` ${property}="${reference}"${
      opacity < 1 ? ` ${property}-opacity="${formatNumber(opacity)}"` : ""
    }`;
  };

  let attributes = paintAttribute("fill") + paintAttribute("stroke");
  const fillType = androidAttribute(element, "fillType") ?? "nonZero";
  if (fillType === "evenOdd") attributes += ' fill-rule="evenodd"';
  else if (fillType !== "nonZero") unsupported();
  if (paints.stroke.kind !== "none") {
    const join = androidAttribute(element, "strokeLineJoin") ?? "miter";
    const cap = androidAttribute(element, "strokeLineCap") ?? "butt";
    if (!svgLineJoins.has(join) || !svgLineCaps.has(cap)) unsupported();
    attributes += ` stroke-width="${formatNumber(androidNumber(element, "strokeWidth", 0))}" stroke-linejoin="${join}" stroke-linecap="${cap}" stroke-miterlimit="${formatNumber(androidNumber(element, "strokeMiterLimit", 4))}"`;
  }
  return `<path d="${pathData}"${attributes}/>`;
}

// Mirrors AOSP Group::getLocalMatrix, whose Skia post-concatenation moves points to
// the pivot, scales, rotates, and finally moves them back plus the translation.
// SVG applies a transform list from the right, so the same order is written reversed.
function renderVectorGroup(element, resources, context) {
  const rotation = androidNumber(element, "rotation", 0);
  const scaleX = androidNumber(element, "scaleX", 1);
  const scaleY = androidNumber(element, "scaleY", 1);
  const translateX = androidNumber(element, "translateX", 0);
  const translateY = androidNumber(element, "translateY", 0);
  const pivotX = androidNumber(element, "pivotX", 0);
  const pivotY = androidNumber(element, "pivotY", 0);
  const body = element.children.map((child) => renderVectorNode(child, resources, context)).join("");
  return `<g transform="translate(${formatNumber(translateX + pivotX)} ${formatNumber(translateY + pivotY)}) rotate(${formatNumber(rotation)}) scale(${formatNumber(scaleX)} ${formatNumber(scaleY)}) translate(${formatNumber(-pivotX)} ${formatNumber(-pivotY)})">${body}</g>`;
}

function renderVectorNode(node, resources, context) {
  if (node.name === "path") return renderVectorPath(node, resources, context);
  if (node.name === "group") return renderVectorGroup(node, resources, context);
  // Clip paths, animations and tinted content have no faithful SVG equivalent here.
  unsupported();
}

function renderVectorDrawable(vector, box, resources, context) {
  const viewportWidth = androidNumber(vector, "viewportWidth", NaN);
  const viewportHeight = androidNumber(vector, "viewportHeight", NaN);
  if (!(viewportWidth > 0) || !(viewportHeight > 0)) unsupported();
  for (const name of ["tint", "tintMode", "tintBlendMode"]) {
    if (androidAttribute(vector, name) !== undefined) unsupported();
  }
  // Each vector declares its own gradients; only the id counter is shared so that
  // ids stay unique across the layers of one document.
  const local = { definitions: [], gradientCount: context.gradientCount };
  const body = vector.children.map((child) => renderVectorNode(child, resources, local)).join("");
  context.gradientCount = local.gradientCount;
  const opacity = androidNumber(vector, "alpha", 1);
  // Android stretches a vector to its bounds instead of preserving its aspect ratio.
  return (
    `<svg x="${formatNumber(box.x)}" y="${formatNumber(box.y)}" width="${formatNumber(box.width)}" height="${formatNumber(box.height)}" viewBox="0 0 ${formatNumber(viewportWidth)} ${formatNumber(viewportHeight)}" preserveAspectRatio="none"` +
    `${opacity < 1 ? ` opacity="${formatNumber(opacity)}"` : ""}>` +
    (local.definitions.length > 0 ? `<defs>${local.definitions.join("")}</defs>` : "") +
    `<g>${body}</g></svg>`
  );
}

// Insets are absolute dp and a full adaptive-icon layer is 108 dp, so they map
// one to one onto the layer coordinates.
function renderInsetDrawable(inset, box, resources, context, depth) {
  const all = androidDimension(inset, "inset", 0);
  const left = androidDimension(inset, "insetLeft", all);
  const top = androidDimension(inset, "insetTop", all);
  const right = androidDimension(inset, "insetRight", all);
  const bottom = androidDimension(inset, "insetBottom", all);
  const inner = { x: box.x + left, y: box.y + top, width: box.width - left - right, height: box.height - top - bottom };
  if (!(inner.width > 0) || !(inner.height > 0)) unsupported();
  return renderAndroidDrawable(androidAttribute(inset, "drawable"), inner, resources, context, depth + 1);
}

// `box` is the drawable's bounds in layer coordinates (dp).
function renderAndroidDrawable(reference, box, resources, context, depth = 0) {
  if (typeof reference !== "string" || depth > maxAndroidDrawableDepth) unsupported();
  if (!reference.startsWith("@drawable/")) {
    // Plain colors are legal layers, e.g. android:drawable="@color/ic_launcher_background".
    const color = parseAndroidColor(reference, resources);
    return color
      ? `<rect x="${formatNumber(box.x)}" y="${formatNumber(box.y)}" width="${formatNumber(box.width)}" height="${formatNumber(box.height)}" ${svgPaint(color, "fill")}/>`
      : "";
  }
  const name = androidDrawableReferencePattern.exec(reference)?.[1];
  if (!name) unsupported();
  const filePath = findAndroidDrawable(resources.directory, name);
  const element = parseXmlElement(readAndroidResourceFile(filePath)).children[0];
  if (element?.name === "vector") return renderVectorDrawable(element, box, resources, context);
  if (element?.name === "inset") return renderInsetDrawable(element, box, resources, context, depth);
  // Bitmaps, shapes, layer lists, selectors and ripples are not translated.
  unsupported();
}

function drawableFolderRank(folder) {
  if (folder === "drawable") return 0;
  return /night/.test(folder) ? 2 : 1;
}

// Locates the XML drawable `res/drawable*/name.xml`, preferring the unqualified
// folder over night and other qualified variants.
function findAndroidDrawable(resDirectory, name) {
  let entries;
  try {
    entries = fs.readdirSync(resDirectory);
  } catch (error) {
    return null;
  }
  const folders = entries
    .filter((entry) => /^(?:drawable|mipmap)/.test(entry))
    .sort((left, right) => drawableFolderRank(left) - drawableFolderRank(right) || (left < right ? -1 : left > right ? 1 : 0));
  for (const folder of folders) {
    const folderPath = path.join(resDirectory, folder);
    if (!lstatEntry(folderPath)?.isDirectory()) continue;
    const filePath = path.join(folderPath, `${name}.xml`);
    if (lstatEntry(filePath)?.isFile()) return filePath;
  }
  return null;
}

// The descriptor lives in `res/mipmap-*/`, so its resources are one level up.
// Returns the SVG of the masked icon, or null when it cannot be translated faithfully.
function renderAdaptiveIcon(filePath, source) {
  const resDirectory = path.dirname(path.dirname(filePath));
  const layerBox = { x: 0, y: 0, width: adaptiveIconCanvas, height: adaptiveIconCanvas };
  try {
    const adaptiveIcon = parseXmlElement(source).children.find((child) => child.name === "adaptive-icon");
    if (!adaptiveIcon) return null;
    const resources = loadAndroidResources(resDirectory);
    const context = { definitions: [], gradientCount: 0 };
    const renderLayer = (name) => {
      const layer = adaptiveIcon.children.find((child) => child.name === name);
      if (!layer) unsupported();
      return renderAndroidDrawable(androidAttribute(layer, "drawable"), layerBox, resources, context);
    };
    const background = renderLayer("background");
    const foreground = renderLayer("foreground");
    const margin = (adaptiveIconCanvas - adaptiveIconVisible) / 2;
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${adaptiveIconSize}" height="${adaptiveIconSize}" viewBox="${margin} ${margin} ${adaptiveIconVisible} ${adaptiveIconVisible}">` +
      `<defs><clipPath id="mask"><rect x="${margin}" y="${margin}" width="${adaptiveIconVisible}" height="${adaptiveIconVisible}" rx="${adaptiveIconMaskRadius}" ry="${adaptiveIconMaskRadius}"/></clipPath></defs>` +
      `<g clip-path="url(#mask)">${background}${foreground}</g></svg>`
    );
  } catch (error) {
    // Unreadable resources and unsupported constructs both leave no icon at all.
    return null;
  }
}

// Reads only the file head: enough for dimensions, a content fingerprint, and
// weeding out unusable files before anything is decoded.
function readIconHint(filePath, extension, stats) {
  const head = Buffer.alloc(Math.min(stats.size, maxIconHeadBytes));
  let bytesRead = 0;
  try {
    const descriptor = fs.openSync(filePath, "r");
    try {
      bytesRead = fs.readSync(descriptor, head, 0, head.length, 0);
    } finally {
      fs.closeSync(descriptor);
    }
  } catch (error) {
    return null;
  }
  const data = head.subarray(0, bytesRead);
  let size = null;
  if (extension === ".ico") {
    const largest = readIcoFrames(data).reduce(
      (best, frame) => (!best || frame.width * frame.height > best.width * best.height ? frame : best),
      null,
    );
    size = largest ? { width: largest.width, height: largest.height } : null;
  } else if (extension === ".svg") {
    // Vector art scales without loss; undeclared dimensions count as high resolution.
    size = readSvgSize(data.toString("utf8")) || { width: 512, height: 512 };
  } else if (extension === ".xml") {
    // Only adaptive-icon descriptors qualify; any other XML is not an icon.
    if (!/<adaptive-icon\b/.test(data.toString("utf8"))) return null;
    size = { width: adaptiveIconSize, height: adaptiveIconSize };
  } else {
    size = readRasterSize(data, extension);
  }
  return { size, fingerprint: `${stats.size}:${crypto.createHash("sha1").update(data).digest("base64")}` };
}

function collectBaseIcons(scanner, basePath, tierOffset) {
  const found = [];
  const add = (filePath, source, tier, group, collapse) => {
    found.push({ filePath, source, tier: tier + tierOffset, group, collapse });
  };

  for (const reader of manifestIconReaders) {
    const manifestPath = path.join(basePath, reader.file);
    for (const { reference, source } of reader.read(manifestPath)) {
      const filePath = resolveIconReference(basePath, path.dirname(manifestPath), reference);
      if (filePath) add(filePath, source, 0, `${reader.file}\0${source}`, true);
    }
  }

  for (const rule of platformIconRules) {
    for (const pattern of rule.patterns) {
      for (const filePath of scanner.resolve(basePath, pattern)) {
        add(filePath, rule.source, 1, rule.source, rule.collapse === true);
      }
    }
  }

  for (const htmlFile of htmlIconFiles) {
    // Site-relative URLs resolve against the static folder first, then the source root.
    const directories = (htmlFile.startsWith("public/") ? ["public"] : ["public", "static", ".", "src"]).map(
      (directory) => path.join(basePath, directory),
    );
    for (const reference of readHtmlIconReferences(path.join(basePath, htmlFile))) {
      const filePath = directories
        .map((directory) => resolveIconReference(basePath, directory, cleanHtmlReference(reference)))
        .find(Boolean);
      if (filePath) add(filePath, "web", 1, "html", false);
    }
  }

  for (const anchor of projectIconAnchors) {
    const anchorPath = path.join(basePath, anchor);
    if (!lstatEntry(anchorPath)?.isDirectory()) continue;
    const directories = [anchorPath];
    for (const entry of scanner.listDirectory(anchorPath) || []) {
      if (directories.length > maxAnchorSubdirectories) break;
      if (entry.directory && !isSkippedDirectory(entry.name)) directories.push(path.join(anchorPath, entry.name));
    }
    for (const directoryPath of directories) {
      let matches = 0;
      for (const entry of scanner.listDirectory(directoryPath) || []) {
        if (!entry.file || iconNameWeight(entry.lowerName) === 0) continue;
        if (matches >= maxNamedMatchesPerDirectory) break;
        matches += 1;
        add(path.join(directoryPath, entry.name), "named", 2, "named", false);
      }
    }
  }

  return found;
}

function rankIconCandidates(rootPath) {
  const scanner = createIconScanner();
  const found = scanner
    .bases(rootPath)
    .flatMap(([basePath, isRoot]) => collectBaseIcons(scanner, basePath, isRoot ? 0 : 1));
  const hints = new Map();
  const rootDepth = rootPath.split(path.sep).length;
  const ranked = found
    .map((entry, order) => {
      const stats = lstatEntry(entry.filePath);
      const fileName = path.basename(entry.filePath).toLowerCase();
      if (!stats?.isFile() || stats.size === 0 || stats.size > maxInputBytes) return null;
      if (excludedIconNamePattern.test(fileName)) return null;
      let hint = hints.get(entry.filePath);
      if (hint === undefined) {
        hint = readIconHint(entry.filePath, path.extname(fileName), stats);
        hints.set(entry.filePath, hint);
      }
      if (!hint) return null;
      const nameWeight = iconNameWeight(fileName);
      // Declared icons are app icons whatever they are called; platform files only
      // when named like one, or named by size (`128x128.png`).
      const isAppIcon =
        entry.tier === 0 || (entry.tier <= 1 && (nameWeight >= 2 || iconFamilyKey(entry.filePath) === sizeOnlyFamily));
      return {
        ...entry,
        order,
        depth: entry.filePath.split(path.sep).length - rootDepth,
        // Within one weight the plain name (`ic_launcher`) leads its variants.
        nameClass: nameWeight,
        // An XML icon is reconstructed from vector drawables rather than stored pixels.
        synthetic: path.extname(fileName) === ".xml" ? 1 : 0,
        nameLength: fileName.length,
        size: hint.size,
        fingerprint: hint.fingerprint,
        weight: !isAppIcon ? nameWeight : appIconSources.has(entry.source) ? 3 : Math.max(nameWeight, 2),
        quality: iconQuality(hint.size),
      };
    })
    .filter(Boolean)
    .sort(
      (left, right) =>
        right.weight - left.weight ||
        left.tier - right.tier ||
        // The primary module sits closer to the root than vendored or reference copies.
        left.depth - right.depth ||
        right.nameClass - left.nameClass ||
        // Stored pixels are preferred over a reconstruction of the same icon.
        left.synthetic - right.synthetic ||
        right.quality - left.quality ||
        // `icon.png` is the plainer name than `icon-black.png`.
        left.nameLength - right.nameLength ||
        left.order - right.order,
    );

  // Size variants collapse first, so a low-resolution duplicate cannot survive
  // just because its sharper sibling was already claimed by an earlier source.
  const families = new Set();
  const filePaths = new Set();
  const fingerprints = new Set();
  const groupCounts = new Map();
  return ranked.filter((entry) => {
    const familyKey = `${entry.group}\0${entry.collapse ? "" : path.dirname(entry.filePath)}\0${iconFamilyKey(entry.filePath)}`;
    if (families.has(familyKey)) return false;
    families.add(familyKey);
    if (filePaths.has(entry.filePath) || fingerprints.has(entry.fingerprint)) return false;
    // Themed or density variants must not crowd the other sources out of the list.
    const groupKey = `${entry.tier}\0${entry.group}`;
    const groupCount = groupCounts.get(groupKey) || 0;
    if (groupCount >= maxIconCandidatesPerGroup) return false;
    groupCounts.set(groupKey, groupCount + 1);
    filePaths.add(entry.filePath);
    fingerprints.add(entry.fingerprint);
    return true;
  });
}

const isSafeSvg = (text) =>
  /<svg(?:\s|>)/i.test(text) && !unsafeSvgPattern.test(text.replace(safeEmbeddedPngPattern, "$1$2"));

// Returns the bytes sharp should decode with their pixel size, or the reason the
// file cannot be used.
function readIconInput(filePath) {
  const extension = path.extname(filePath).toLowerCase();
  // Adaptive icons reach this only through the project scan; the file picker does not list XML.
  const isAdaptiveIcon = extension === ".xml";
  if (!isAdaptiveIcon && !allowedExtensions.has(extension)) {
    return { error: "请选择 SVG、PNG、JPG、WebP、GIF、BMP 或 ICO 图片。" };
  }
  const unreadable = { error: "无法读取或转换图片，请更换文件后重试。" };
  let contents;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > maxInputBytes) {
      return { error: "图片文件无效或超过 5 MB 限制。" };
    }
    contents = fs.readFileSync(filePath);
  } catch (error) {
    return unreadable;
  }

  if (isAdaptiveIcon) {
    const svg = renderAdaptiveIcon(filePath, contents.toString("utf8"));
    return svg
      ? { input: Buffer.from(svg, "utf8"), size: { width: adaptiveIconSize, height: adaptiveIconSize } }
      : { error: "无法从该 XML 生成图标：它不是自适应图标，或使用了暂不支持的特性。" };
  }
  if (extension === ".svg") {
    const text = contents.toString("utf8");
    if (!isSafeSvg(text)) return { error: "SVG 包含不受支持的内容，请使用安全的 SVG 图标。" };
    return { input: Buffer.from(text) };
  }
  if (extension === ".ico") {
    // The extracted frame is always PNG, so its header states the size actually used.
    const frame = extractIcoFrame(contents);
    return frame ? { input: frame, size: readPngSize(frame) || undefined } : { error: "ICO 文件中没有可用的图标图像。" };
  }
  return { input: contents };
}

async function convertIcon(input) {
  const converted = await window.utools.sharp(input, {
    density: 144,
    limitInputPixels: 16_000_000,
  })
    .resize(128, 128, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 90 })
    .toBuffer();
  const output = Buffer.from(converted);
  return output.length > 0 && output.length <= maxOutputBytes
    ? `data:image/webp;base64,${output.toString("base64")}`
    : null;
}

async function pickProjectIcon() {
  if (!window.utools?.showOpenDialog) {
    return iconPickFailure("当前环境不支持本地图片选择器。");
  }

  const selected = await window.utools.showOpenDialog({
    title: "选择项目图标",
    properties: ["openFile"],
    filters: [{ name: "图片文件", extensions: ["svg", "png", "jpg", "jpeg", "webp", "gif", "bmp", "ico"] }],
  });
  const filePath = Array.isArray(selected) ? selected[0] : selected?.filePaths?.[0];
  if (!filePath) return { ok: true, canceled: true };

  const loaded = readIconInput(filePath);
  if (loaded.error) return iconPickFailure(loaded.error);
  if (typeof window.utools?.sharp !== "function") return iconPickFailure("当前环境不支持图片转换。");
  try {
    const dataUrl = await convertIcon(loaded.input);
    return dataUrl ? { ok: true, dataUrl } : iconPickFailure("图标转换结果无效或超过 256 KB 限制。");
  } catch (error) {
    return iconPickFailure("无法读取或转换图片，请更换文件后重试。");
  }
}

async function discoverProjectIcons(projectPath) {
  let rootPath;
  try {
    rootPath = fs.realpathSync(expandPath(projectPath));
    if (!fs.statSync(rootPath).isDirectory()) throw new Error("项目路径不是目录。");
  } catch (error) {
    return { ok: false, candidates: [], message: "路径不存在或当前设备无法访问。" };
  }
  if (typeof window.utools?.sharp !== "function") {
    return { ok: false, candidates: [], message: "当前环境不支持图片转换。" };
  }

  const converted = await Promise.all(
    rankIconCandidates(rootPath)
      .slice(0, maxIconCandidates)
      .map(async (entry) => {
        const loaded = readIconInput(entry.filePath);
        if (!loaded.input) return null;
        try {
          const dataUrl = await convertIcon(loaded.input);
          return dataUrl ? { entry, dataUrl, size: loaded.size || entry.size } : null;
        } catch (error) {
          return null;
        }
      }),
  );

  return {
    ok: true,
    candidates: converted.filter(Boolean).map(({ entry, dataUrl, size }) => ({
      relativePath: path.relative(rootPath, entry.filePath).replace(/\\/g, "/"),
      source: entry.source,
      ...(size ? { width: Math.round(size.width), height: Math.round(size.height) } : {}),
      dataUrl,
    })),
  };
}

module.exports = { pickProjectIcon, discoverProjectIcons };
