// Stage F parity: every public-state capture and reconstruction the running tests make is repeated
// on the Rust addon and compared. Use with tools/kernel-parity/surface-parity.config.ts.
import { appendFileSync } from "node:fs";
import { afterAll, expect, vi } from "vitest";
import { loadRustReconstruction } from "../../apps/server/src/rust-match-authority";

const tally = { matched: 0, unsupported: new Map<string, number>(), diverged: [] as string[] };

vi.mock("../../packages/engine-kernel/src/public-state-reconstruction", async importOriginal => {
  const actual = await importOriginal<typeof import("../../packages/engine-kernel/src/public-state-reconstruction")>();
  const addon = process.env.B5_RUST_KERNEL_ADDON!;
  const loaded = new WeakMap<object, ReturnType<typeof loadRustReconstruction>>();
  const native = (catalog: ReadonlyMap<string, never>) => {
    let entry = loaded.get(catalog);
    if (!entry) loaded.set(catalog, entry = loadRustReconstruction(addon, catalog));
    return entry;
  };
  const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
  const compare = (label: string, expected: () => unknown, rust: () => unknown) => {
    let want: unknown, wantError: string | undefined;
    try { want = plain(expected()); } catch (error) { wantError = (error as Error).message; }
    try {
      const got = plain(rust());
      if (wantError !== undefined) tally.diverged.push(`${label}: TypeScript refused (${wantError}), Rust did not`);
      else { expect(got).toEqual(want); tally.matched += 1; }
    } catch (error) {
      const message = (error as Error).message;
      if (message === wantError) tally.matched += 1;
      else if (message.startsWith("not translated yet")) tally.unsupported.set(message, (tally.unsupported.get(message) ?? 0) + 1);
      else tally.diverged.push(`${label}: ${message.slice(0, 1500)}`);
    }
  };
  return {
    ...actual,
    capturePublicState: (...args: Parameters<typeof actual.capturePublicState>) => {
      const [engine, recipient, catalog] = args;
      const state = plain(engine.state);
      compare("capture", () => actual.capturePublicState(...args), () => native(catalog as never).capture(state, recipient));
      return actual.capturePublicState(...args);
    },
    reconstructPlanningState: (...args: Parameters<typeof actual.reconstructPlanningState>) => {
      const [packet, expected, catalog] = args;
      compare("reconstruct", () => actual.reconstructPlanningState(...args), () => native(catalog as never).reconstruct(packet, expected));
      return actual.reconstructPlanningState(...args);
    },
    reconstructPublicState: (...args: Parameters<typeof actual.reconstructPublicState>) => {
      const [packet, expected, definitions] = args;
      const catalog = new Map([...definitions].map(d => [d.id, d]));
      compare("reconstruct", () => actual.reconstructPublicState(packet, expected, catalog.values()).engine.state,
        () => native(catalog as never).reconstruct(packet, expected));
      return actual.reconstructPublicState(packet, expected, catalog.values());
    },
  };
});

afterAll(() => {
  const line = JSON.stringify({ file: expect.getState().testPath, matched: tally.matched,
    unsupported: Object.fromEntries(tally.unsupported), diverged: tally.diverged.slice(0, 5), divergences: tally.diverged.length });
  appendFileSync(process.env.B5_SURFACE_PARITY_LOG ?? "surface-parity.jsonl", line + "\n");
});
