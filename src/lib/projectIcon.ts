const customIconPattern = /^data:image\/webp;base64,([A-Za-z0-9+/]+={0,2})$/;
const customIconMaxLength = 512 * 1024;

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
