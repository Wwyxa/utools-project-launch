const fs = require("node:fs");
const path = require("node:path");

const maxInputBytes = 5 * 1024 * 1024;
const maxOutputBytes = 256 * 1024;
const allowedExtensions = new Set([".svg", ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
const safeEmbeddedPngPattern =
  /((?:href|xlink:href|src)\s*=\s*["'])data:image\/png;base64,[A-Za-z0-9+/]+={0,2}(["'])/gi;
const unsafeSvgPattern =
  /<!doctype|<!entity|@import|<\/?(?:script|iframe|object|embed|foreignobject)\b|\bon[a-z][\w-]*\s*=|javascript\s*:|\b(?:href|xlink:href|src)\s*=\s*["']?(?:https?:|ftp:|file:|data:|\/\/|\\\\)|url\(\s*["']?(?:https?:|ftp:|file:|data:|\/\/|\\\\)/i;

const iconPickFailure = (message) => ({ ok: false, message });

async function pickProjectIcon() {
  if (!window.utools?.showOpenDialog) {
    return iconPickFailure("当前环境不支持本地图片选择器。");
  }

  const selected = await window.utools.showOpenDialog({
    title: "选择项目图标",
    properties: ["openFile"],
    filters: [{ name: "图片文件", extensions: ["svg", "png", "jpg", "jpeg", "webp", "gif", "bmp"] }],
  });
  const filePath = Array.isArray(selected) ? selected[0] : selected?.filePaths?.[0];
  if (!filePath) return { ok: true, canceled: true };

  const extension = path.extname(filePath).toLowerCase();
  if (!allowedExtensions.has(extension)) return iconPickFailure("请选择 SVG、PNG、JPG、WebP、GIF 或 BMP 图片。");

  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size === 0 || stat.size > maxInputBytes) {
      return iconPickFailure("图片文件无效或超过 5 MB 限制。");
    }
    const contents = fs.readFileSync(filePath);
    let input = contents;
    if (extension === ".svg") {
      const text = contents.toString("utf8");
      if (!/<svg(?:\s|>)/i.test(text) || unsafeSvgPattern.test(text.replace(safeEmbeddedPngPattern, "$1$2"))) {
        return iconPickFailure("SVG 包含不受支持的内容，请使用安全的 SVG 图标。");
      }
      input = Buffer.from(text);
    }

    if (typeof window.utools?.sharp !== "function") return iconPickFailure("当前环境不支持图片转换。");
    const converted = await window.utools.sharp(input, {
      density: 144,
      limitInputPixels: 16_000_000,
    })
      .resize(128, 128, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 90 })
      .toBuffer();
    const output = Buffer.from(converted);
    if (output.length === 0 || output.length > maxOutputBytes) {
      return iconPickFailure("图标转换结果无效或超过 256 KB 限制。");
    }
    return { ok: true, dataUrl: `data:image/webp;base64,${output.toString("base64")}` };
  } catch (error) {
    return iconPickFailure("无法读取或转换图片，请更换文件后重试。");
  }
}

module.exports = { pickProjectIcon };
