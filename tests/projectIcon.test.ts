import { describe, expect, it } from "vitest";
import { normalizeProjectCustomIcon } from "../src/lib/projectIcon";

const webp = `data:image/webp;base64,${Buffer.from("RIFF\x00\x00\x00\x00WEBPtest").toString("base64")}`;

describe("project custom icons", () => {
  it("accepts only bounded WebP data URLs with a valid signature", () => {
    expect(normalizeProjectCustomIcon(webp)).toBe(webp);
    expect(normalizeProjectCustomIcon("data:image/png;base64,iVBORw0KGgo=")).toBeNull();
    expect(normalizeProjectCustomIcon("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=")).toBeNull();
    expect(normalizeProjectCustomIcon("data:image/webp;base64,bm90LWFuLWltYWdl")).toBeNull();
    expect(normalizeProjectCustomIcon("https://example.com/icon.webp")).toBeNull();
    expect(normalizeProjectCustomIcon(`data:image/webp;base64,${"A".repeat(600 * 1024)}`)).toBeNull();
  });
});
