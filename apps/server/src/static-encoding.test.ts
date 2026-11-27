import { describe, expect, it } from "vitest";
import { acceptedEncodings, hashedClientAsset, precompressedVariant, type FileStamp } from "./static-encoding";

describe("static client delivery", () => {
  it("treats only content-hashed build chunks as immutable", () => {
    expect(hashedClientAsset("/assets/main-CeXh23xG.js")).toBe(true);
    expect(hashedClientAsset("/assets/table-preview-screen-jK0SVBEX.js")).toBe(true);
    expect(hashedClientAsset("/assets/index-D_k-a1b2.css")).toBe(true);
    expect(hashedClientAsset("/index.html")).toBe(false);
    expect(hashedClientAsset("/")).toBe(false);
    expect(hashedClientAsset("/assets/main.js")).toBe(false);
    expect(hashedClientAsset("/assets/cards/main-CeXh23xG.js")).toBe(false);
    expect(hashedClientAsset("/assets/main-CeXh23xG.js.map")).toBe(false);
  });

  it("orders accepted encodings and honors refusals", () => {
    expect(acceptedEncodings("gzip, deflate, br, zstd")).toEqual(["br", "gzip"]);
    expect(acceptedEncodings("gzip;q=1.0, br;q=0")).toEqual(["gzip"]);
    expect(acceptedEncodings("GZIP")).toEqual(["gzip"]);
    expect(acceptedEncodings("identity")).toEqual([]);
    expect(acceptedEncodings(undefined)).toEqual([]);
    expect(acceptedEncodings(["gzip", "br"])).toEqual(["br", "gzip"]);
  });

  const files = (entries: Record<string, FileStamp>) => (file: string) => entries[file] ?? null;

  it("serves the best fresh sibling the request accepts", () => {
    const stamp = files({
      "main.js": { size: 1000, mtimeMs: 10 },
      "main.js.br": { size: 200, mtimeMs: 11 },
      "main.js.gz": { size: 300, mtimeMs: 11 },
    });
    expect(precompressedVariant("main.js", "gzip, br", stamp)).toEqual({ file: "main.js.br", encoding: "br", size: 200 });
    expect(precompressedVariant("main.js", "gzip", stamp)).toEqual({ file: "main.js.gz", encoding: "gzip", size: 300 });
    expect(precompressedVariant("main.js", "identity", stamp)).toBeNull();
    expect(precompressedVariant("main.js", undefined, stamp)).toBeNull();
  });

  it("never serves a stale, empty or missing sibling", () => {
    const stale = files({
      "main.js": { size: 1000, mtimeMs: 20 },
      "main.js.br": { size: 200, mtimeMs: 10 },
      "main.js.gz": { size: 300, mtimeMs: 20 },
    });
    expect(precompressedVariant("main.js", "br, gzip", stale)?.encoding).toBe("gzip");
    const empty = files({ "main.js": { size: 1000, mtimeMs: 1 }, "main.js.br": { size: 0, mtimeMs: 2 } });
    expect(precompressedVariant("main.js", "br", empty)).toBeNull();
    expect(precompressedVariant("main.js", "br", files({ "main.js": { size: 1000, mtimeMs: 1 } }))).toBeNull();
    expect(precompressedVariant("missing.js", "br", files({}))).toBeNull();
  });
});
