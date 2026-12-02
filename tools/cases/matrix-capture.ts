import { closeSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import type { Capture } from "./capture";

export type CapturedTest = Capture & { name: string; assertions: number };
type IndexedCapture = { capture: string; offset: number; bytes: number; name: string; originalName?: string };
export type MatrixEntry = IndexedCapture & { shape: string; fullGates: boolean };

export function withMatrixCaptures<T>(
  manifest: string,
  run: (entries: MatrixEntry[], read: (entry: MatrixEntry) => CapturedTest) => T,
): T {
  const { captureDirectory, entries } = JSON.parse(readFileSync(manifest, "utf8")) as {
    captureDirectory: string; entries: MatrixEntry[];
  };
  if (!Array.isArray(entries) || !entries.length) throw new Error("Empty matrix gate manifest");
  return withCaptureReader(captureDirectory, read => run(entries, read));
}

export function withCaptureReader<T>(captureDirectory: string, run: (read: (entry: IndexedCapture) => CapturedTest) => T): T {
  const files = new Map<string, number>();
  try {
    return run(entry => {
      if (!/^card-matrix-0[1-8]\.original\.jsonl$/.test(entry.capture)
        || !Number.isSafeInteger(entry.offset) || entry.offset < 0
        || !Number.isSafeInteger(entry.bytes) || entry.bytes <= 0) {
        throw new Error("Invalid capture reference for " + entry.name);
      }
      let fd = files.get(entry.capture);
      if (fd === undefined) {
        fd = openSync(join(captureDirectory, entry.capture), "r");
        files.set(entry.capture, fd);
      }
      const bytes = Buffer.allocUnsafe(entry.bytes);
      let read = 0;
      while (read < bytes.length) {
        const chunk = readSync(fd, bytes, read, bytes.length - read, entry.offset + read);
        if (!chunk) throw new Error("Incomplete original capture for " + entry.name);
        read += chunk;
      }
      const test = JSON.parse(bytes.toString("utf8")) as CapturedTest & { passed: boolean };
      if (test.name !== (entry.originalName ?? entry.name) || !test.passed) throw new Error("Wrong original capture for " + entry.name);
      return test;
    });
  } finally {
    for (const fd of files.values()) closeSync(fd);
  }
}
