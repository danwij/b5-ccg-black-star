import { createHash } from "node:crypto";
import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { isAbsolute } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { catalogMap } from "@b5/card-catalog";
import { Engine, type MatchState } from "@b5/engine-kernel";
import type { CardDefinition, CommandResult, MatchCommand, SeatObservation } from "@b5/rules-api";

export type MatchAuthority = ((engine: Engine, actor: string, command: MatchCommand) => CommandResult) & {
  deferred: (engine: Engine, actor: string, command: MatchCommand) => Promise<CommandResult>;
  /** The seat's view as Rust returned it with the last command, when it did. */
  view: (engine: Engine, recipient: string) => SeatObservation | undefined;
  /** Close the native match; the next command opens it again from the engine's state. */
  release: (engine: Engine) => void;
  isOpen: (engine: Engine) => boolean;
  injectPanic: (engine: Engine) => void | Promise<void>;
  /** The current computer player's decision for this seat, searched in Rust. */
  decide: (engine: Engine, seat: string, budget: { maxSteps: number; deadlineMs: number; untimed?: boolean }) => Promise<RustDecision>;
};

export type RustDecision = {
  command: Pick<MatchCommand, "kind" | "args" | "expectedVersion" | "matchId" | "commandId">;
  path: string;
  plan: unknown;
  diagnostics: unknown;
};

/** A fresh state for these factions: match setup stays in TypeScript. */
function freshState(id: string, manifest: MatchState["manifest"], factions: ReadonlyArray<Record<string, unknown>>,
  definitions: ReadonlyMap<string, CardDefinition>): MatchState {
  return new Engine(id, manifest, factions.map(f => ({
    seatId: f.seatId as string, factionId: f.factionId as string, race: f.race as string,
    displayName: f.displayName as string, designations: [...f.designations as string[]],
  })), 1, { catalog: new Map(definitions) }).state;
}

const refusal = (engine: Engine, command: MatchCommand, code: string, message: string): CommandResult => ({
  ok: false, commandId: command.commandId, version: engine.state.version, error: { code, message }, events: [],
});
/** The checks the TypeScript engine makes before a command reaches the Rust match. */
const admit = (engine: Engine, command: MatchCommand): CommandResult | undefined => {
  if (command.matchId !== engine.state.matchId) return refusal(engine, command, "match", "Match mismatch.");
  if (!command.commandId.includes("-") || /[^a-z0-9-]/i.test(command.commandId)) {
    return refusal(engine, command, "illegal", "Invalid command ID.");
  }
};


type Child = ChildProcessByStdio<Writable, Readable, null>;
type Reply = { id: number; ok: boolean; error?: string; unsupported?: boolean; poisoned?: boolean } & Record<string, unknown>;

/**
 * The `engine-service` child process: 4-byte big-endian length, then UTF-8 JSON, both ways.
 * Requests carry an `id`; answers may arrive in any order.
 */
class EngineProcess {
  generation = 0;
  private child?: Child;
  private next = 1;
  private readonly waiting = new Map<number, { generation: number; resolve(reply: Reply): void; reject(error: Error): void }>();
  private chunks: Buffer[] = [];
  private buffered = 0;
  private catalog?: { generation: number; ready: Promise<unknown> };

  constructor(private readonly path: string, private readonly catalogKey: string, private readonly catalogJson: () => string) {}

  private start(): Child {
    const child = spawn(this.path, [], { stdio: ["pipe", "pipe", "inherit"], windowsHide: true });
    this.child = child;
    const generation = this.generation += 1;
    this.chunks = [];
    this.buffered = 0;
    child.stdout.on("data", (chunk: Buffer) => { if (this.child === child) this.receive(chunk); });
    const failed = (reason: string) => {
      // Its matches are gone: the generation names the next child.
      if (this.child === child) { this.child = undefined; this.generation += 1; }
      const error = new Error(`The Rust engine process stopped (${reason}); its matches reopen from their saved state.`);
      for (const [id, pending] of this.waiting) {
        if (pending.generation === generation) { this.waiting.delete(id); pending.reject(error); }
      }
    };
    child.on("exit", (code, signal) => failed(`exit ${code ?? signal}`));
    child.on("error", error => failed(error.message));
    // A write after the child died fails here; the exit handler answers the callers.
    child.stdin.on("error", () => undefined);
    return child;
  }

  private receive(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.buffered += chunk.length;
    while (this.buffered >= 4) {
      if (this.chunks[0]!.length < 4) this.chunks = [Buffer.concat(this.chunks, this.buffered)];
      const end = 4 + this.chunks[0]!.readUInt32BE(0);
      // Joined only once the whole message is here.
      if (this.buffered < end) return;
      const all = this.chunks.length === 1 ? this.chunks[0]! : Buffer.concat(this.chunks, this.buffered);
      const reply = JSON.parse(all.toString("utf8", 4, end)) as Reply;
      this.chunks = end === all.length ? [] : [all.subarray(end)];
      this.buffered = all.length - end;
      const pending = this.waiting.get(reply.id);
      this.waiting.delete(reply.id);
      pending?.resolve(reply);
    }
  }

  /** `fields` as a request; `raw` is JSON text spliced in as further fields, so it is not encoded twice. */
  send(fields: Record<string, unknown>, raw = ""): Promise<Reply> {
    const child = this.child ?? this.start();
    const id = this.next++;
    const text = JSON.stringify({ ...fields, id });
    const body = Buffer.from(raw ? `${text.slice(0, -1)},${raw}}` : text, "utf8");
    const head = Buffer.alloc(4);
    head.writeUInt32BE(body.length);
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { generation: this.generation, resolve, reject });
      child.stdin.write(head);
      child.stdin.write(body);
    });
  }

  /** The catalog, sent once per child process. */
  ready(): Promise<unknown> {
    if (!this.child) this.start();
    if (this.catalog?.generation !== this.generation) {
      const ready = this.send({ op: "catalog", key: this.catalogKey }, `"catalog":${this.catalogJson()}`).then(reply => {
        if (!reply.ok) throw new Error(reply.error);
      });
      this.catalog = { generation: this.generation, ready };
      // A failed registration is retried by the next caller.
      ready.catch(() => { if (this.catalog?.ready === ready) this.catalog = undefined; });
    }
    return this.catalog.ready;
  }

  stop(): void {
    const child = this.child;
    if (!child) return;
    this.child = undefined;
    this.generation += 1;
    child.stdin.end();
  }
}

/** Apply a `match_host::diff` change to `old`, copying only the changed paths. */
export function applyPatch(old: any, change: any): any {
  if ("=" in change) return change["="];
  if (change.o) {
    const next = { ...old };
    for (const key of change.d) delete next[key];
    for (const [key, part] of Object.entries(change.o)) next[key] = applyPatch(old?.[key], part);
    return next;
  }
  const next = old.slice(0, change.n);
  for (const [index, part] of Object.entries(change.a)) next[Number(index)] = applyPatch(old[Number(index)], part);
  return next;
}

type Resident = {
  handle?: number; generation?: number; state?: MatchState; baseline?: string;
  views: Record<string, SeatObservation>; queue: Promise<unknown>; pending: number;
};

/**
 * Matches held in the `engine-service` child process. The engine's state stays a mirror of the Rust
 * match: each command answers with the changes to it and to the seat views, not whole copies.
 * If the child stops, the commands in flight fail, the next one starts a new child, and each match
 * reopens there from its mirror, which is the state last saved.
 */
export type ProcessAuthority = MatchAuthority & { stop(): void };

export function loadRustProcessAuthority(path: string): ProcessAuthority {
  if (!isAbsolute(path)) throw new Error("B5_RUST_ENGINE_SERVICE must be an absolute path to the engine-service binary.");
  const serialize = () => JSON.stringify(Object.fromEntries(catalogMap()));
  const entries = serialize();
  const catalog = createHash("sha256").update(entries).digest("hex");
  // Memory toggle B5_CATALOG_SINGLE_COPY=1: the catalogue JSON (about 3 MB) is not kept; a child
  // (re)start serializes the same catalogue again. By default the text is kept for restarts.
  const service = new EngineProcess(path, catalog, process.env.B5_CATALOG_SINGLE_COPY === "1" ? serialize : () => entries);

  const residents = new WeakMap<Engine, Resident>();
  const resident = (engine: Engine): Resident => {
    let found = residents.get(engine);
    if (!found) residents.set(engine, found = { views: {}, queue: Promise.resolve(), pending: 0 });
    return found;
  };
  const close = (match: Resident) => {
    if (match.handle !== undefined && match.generation === service.generation) {
      service.send({ op: "close", handle: match.handle }).catch(() => undefined);
    }
    match.handle = match.generation = match.state = match.baseline = undefined;
    match.views = {};
  };
  const adopt = (engine: Engine, match: Resident, state: MatchState, views: Record<string, SeatObservation>) => {
    // The typed model writes keys in its own order; recording recovery compares the manifest as text.
    if (isDeepStrictEqual(state.manifest, engine.state.manifest)) state.manifest = engine.state.manifest;
    // Not `restore`, which would copy the whole state again.
    engine.state = state;
    match.state = state;
    match.views = views;
  };
  const failure = (reply: Reply) => new Error(reply.error ?? "The Rust engine process failed.");
  // Anything else that replaces the engine's state (resume, a rollback, a synchronous command) is
  // a new save to open from.
  const open = async (engine: Engine, match: Resident): Promise<number> => {
    // A mechanic lab and the tutorial edit their state between commands, so they open from it every time.
    const edited = engine.state.lab || engine.state.tutorial;
    if (match.handle !== undefined && match.generation === service.generation && match.state === engine.state && !edited) {
      return match.handle;
    }
    close(match);
    await service.ready();
    const generation = service.generation;
    const reply = await service.send({ op: "open", key: catalog, snapshot: engine.state });
    if (!reply.ok) throw failure(reply);
    adopt(engine, match, reply.state as MatchState, reply.views as Record<string, SeatObservation>);
    match.handle = reply.handle as number;
    match.generation = generation;
    return match.handle;
  };
  const settle = (engine: Engine, match: Resident, command: MatchCommand, reply: Reply): CommandResult => {
    if (!reply.ok) {
      if (reply.unsupported) {
        return refusal(engine, command, "unsupported",
          `This command is outside the Rust match engine's current coverage (${reply.error}).`);
      }
      // A poisoned match reopens from the last accepted state, which is the one saved.
      if (reply.poisoned) close(match);
      throw failure(reply);
    }
    adopt(engine, match,
      reply.state ? applyPatch(engine.state, reply.state) : engine.state,
      reply.views ? applyPatch(match.views, reply.views) : match.views);
    return reply.result as CommandResult;
  };
  /** One request at a time per match, in call order. */
  const queued = <T>(engine: Engine, work: (match: Resident) => Promise<T>): Promise<T> => {
    const match = resident(engine);
    match.pending += 1;
    const run = match.queue.then(async () => {
      try { return await work(match); } finally { match.pending -= 1; }
    });
    match.queue = run.catch(() => undefined);
    return run;
  };

  // shortcut: match setup and recording recovery call the authority synchronously, which a child
  // process cannot answer, so those commands run in the TypeScript engine and the Rust match reopens
  // from the result at the next live command. Upgrade when the gateway's synchronous paths are async.
  const authority = ((engine, actor, command) => {
    const match = resident(engine);
    if (match.pending) throw new Error("A command is still running for this match.");
    close(match);
    return Engine.prototype.apply.call(engine, actor, command);
  }) as ProcessAuthority;
  authority.deferred = (engine, actor, command) => queued(engine, async match => {
    const refused = admit(engine, command);
    if (refused) return refused;
    const handle = await open(engine, match);
    return settle(engine, match, command,
      await service.send({ op: "apply", handle, actor }, `"command":${JSON.stringify(command)}`));
  });
  authority.decide = (engine, seat, budget) => queued(engine, async match => {
    const handle = await open(engine, match);
    // The planner's reconstruction starts from a fresh state, which only the open match decides.
    match.baseline ??= JSON.stringify(freshState(engine.state.matchId, engine.state.manifest, engine.state.factions as never, catalogMap()));
    const reply = await service.send({ op: "decide", handle, seat },
      `"request":{"baseline":${match.baseline},${JSON.stringify(budget).slice(1)}`);
    if (!reply.ok) throw failure(reply);
    return reply as unknown as RustDecision;
  });
  authority.view = (engine, recipient) => {
    const match = residents.get(engine);
    return match && match.state === engine.state ? match.views[recipient] : undefined;
  };
  authority.release = engine => {
    const match = residents.get(engine);
    if (match && !match.pending) close(match);
  };
  authority.isOpen = engine => {
    const match = residents.get(engine);
    return match?.handle !== undefined && match.generation === service.generation;
  };
  authority.injectPanic = engine => queued(engine, async match => {
    const reply = await service.send({ op: "inject-panic", handle: await open(engine, match) });
    if (!reply.ok && reply.poisoned) { close(match); return; }
    throw new Error("The injected panic did not poison the match.");
  });
  authority.stop = () => service.stop();
  return authority;
}
