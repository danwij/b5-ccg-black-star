import { statSync } from "node:fs";

/** Client build output names content-hashed chunks `<name>-<8 character hash>.<ext>`. */
const HASHED_CLIENT_ASSET = /^\/assets\/[^/]+-[A-Za-z0-9_-]{8}\.(?:js|css)$/;

/** A new build gives changed content a new URL, so these may be cached indefinitely. */
export function hashedClientAsset(pathname: string): boolean {
  return HASHED_CLIENT_ASSET.test(pathname);
}

export type StaticEncoding = "br" | "gzip";

const SUFFIX: Record<StaticEncoding, string> = { br: ".br", gzip: ".gz" };

/** Encodings the request accepts, best first. `q=0` is an explicit refusal. */
export function acceptedEncodings(header: string | string[] | undefined): StaticEncoding[] {
  const value = Array.isArray(header) ? header.join(",") : header ?? "";
  const accepted = new Set<string>();
  for (const part of value.split(",")) {
    const [name, ...parameters] = part.trim().toLowerCase().split(";").map(piece => piece.trim());
    const quality = parameters.find(parameter => parameter.startsWith("q="));
    if (name && (!quality || Number(quality.slice(2)) > 0)) accepted.add(name);
  }
  return (["br", "gzip"] as const).filter(encoding => accepted.has(encoding));
}

export interface FileStamp { size: number; mtimeMs: number }

function stampOf(file: string): FileStamp | null {
  try {
    const stat = statSync(file);
    return stat.isFile() ? { size: stat.size, mtimeMs: stat.mtimeMs } : null;
  } catch {
    return null;
  }
}

/**
 * The precompressed sibling written by the client build, if the request accepts it.
 * A sibling older than its source is stale and is never served.
 */
export function precompressedVariant(
  file: string,
  header: string | string[] | undefined,
  stamp: (file: string) => FileStamp | null = stampOf,
): { file: string; encoding: StaticEncoding; size: number } | null {
  const source = stamp(file);
  if (!source) return null;
  for (const encoding of acceptedEncodings(header)) {
    const variant = stamp(file + SUFFIX[encoding]);
    if (variant && variant.size > 0 && variant.mtimeMs >= source.mtimeMs)
      return { file: file + SUFFIX[encoding], encoding, size: variant.size };
  }
  return null;
}
