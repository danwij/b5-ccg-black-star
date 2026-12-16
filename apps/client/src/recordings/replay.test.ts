// Replays recorded tables against `MatchSession`: what the player was shown, what they chose, and what the
// client must send. The recordings (apps/client/recordings) were made on 2026-12-16 from the client tests that
// played through the frozen TypeScript engine; each file is named after its test file.
// A recording is a list of steps. `new`, `set` and `call` are inputs; `ret`, `get` and `cb` (a call the client
// makes, usually `send`) are compared. Steps between `cb` and `cbret` happen while the client waits for that call.
// When the client should behave differently, edit the recording.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { MatchSession } from "../match-session";

type Step = { e: string; id: number; n: number; k: number; prop: string; method: string; args: unknown[]; value: unknown; error?: string };
const folder = fileURLToPath(new URL("../../recordings/", import.meta.url));
const plain = (value: unknown) => JSON.parse(JSON.stringify(value, (_key, v) => typeof v === "function" ? { $: "fn" } : v) ?? "null");

async function replay(steps: Step[], values: unknown[]) {
  let uuid = 0, at = 0;
  vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(() => `client-uuid-${++uuid}` as ReturnType<Crypto["randomUUID"]>);
  const sessions = new Map<number, MatchSession>(), callbacks = new Map<number, (...args: unknown[]) => unknown>();
  /** The recorded value, with large shared values and functions put back. */
  const read = (value: unknown): unknown => {
    const tag = value as { $?: string; v?: number } | null;
    if (tag?.$ === "value") return read(values[tag.v!]);
    if (tag?.$ === "undefined") return undefined;
    if (tag?.$ === "fn") return callback(tag.v!);
    if (tag?.$) throw new Error(`Unknown recorded value ${tag.$}`);
    if (Array.isArray(value)) return value.map(read);
    return value && typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, v]) => [key, read(v)])) : value;
  };
  const same = (actual: unknown, recorded: unknown, what: string) => expect(plain(actual), `step ${at}, ${what}`).toEqual(plain(read(recorded)));
  function callback(id: number) {
    if (!callbacks.has(id)) callbacks.set(id, (...args) => {
      const step = steps[at];
      if (step?.e !== "cb" || step.k !== id) throw new Error(`Step ${at}: the client made a call that was not recorded: ${JSON.stringify(args[0])?.slice(0, 300)}`);
      // Only the message: `send`'s second argument says whether the socket must be open.
      same(args[0], step.args[0], "sent by the client"); at++;
      while (steps[at]!.e !== "cbret") if (run() instanceof Promise) throw new Error(`Step ${at}: a move inside another move.`);
      return read(steps[at++]!.value);
    });
    return callbacks.get(id)!;
  }
  function run(): void | Promise<void> {
    const step = steps[at++]!, session = sessions.get(step.id) as unknown as Record<string, unknown>;
    if (step.e === "new") { sessions.set(step.id, new MatchSession(...step.args.map(read) as ConstructorParameters<typeof MatchSession>)); return; }
    if (step.e === "set") { session[step.prop] = read(step.value); return; }
    if (step.e === "get") { same(session[step.prop], step.value, step.prop); return; }
    if (step.e !== "call") throw new Error(`Step ${at - 1}: unexpected ${step.e}`);
    const finish = (value: unknown) => {
      const ret = steps[at]; if (ret?.e !== "ret" || ret.n !== step.n) throw new Error(`Step ${at}: the client did not do what was recorded: ${JSON.stringify(ret)?.slice(0, 300)}`);
      same(value, ret.value, `answer of ${step.method}`); at++;
    };
    const value = (session[step.method] as (...args: unknown[]) => unknown)(...step.args.map(read));
    return value instanceof Promise ? value.then(finish) : finish(value);
  }
  while (at < steps.length) await run();
}

// The client waits 15 s for an answer after each choice; those timers must never fire here.
beforeAll(() => { vi.useFakeTimers(); });
afterAll(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
for (const file of readdirSync(folder).sort()) describe(file, () => {
  const { tests, values } = JSON.parse(readFileSync(folder + file, "utf8")) as { tests: Record<string, Step[]>; values: unknown[] };
  for (const [name, steps] of Object.entries(tests)) it(name, () => replay(steps, values));
});
