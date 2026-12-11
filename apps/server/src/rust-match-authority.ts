import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { isDeepStrictEqual } from "node:util";
import { isAbsolute } from "node:path";
import { catalogMap } from "@b5/card-catalog";
import { Engine, type ContinuationPosition, type LabInstallRequest, type MatchState } from "@b5/engine-kernel";
import type { CardDefinition, CardPlacementPreview, CommandResult, MatchCommand, PublicHealingExport, PublicStateReconstruction, SeatObservation } from "@b5/rules-api";
import type { NativePlacement } from "./visual-placement";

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
} & Partial<StatelessOperations>;

/** Synchronous whole-state operations; an authority without them leaves them to the TypeScript engine. */
export type StatelessOperations = {
  exportHealing: (state: MatchState, recipient: string) => PublicHealingExport | undefined;
  installLab: (state: MatchState, request: LabInstallRequest) => MatchState;
  /** The planning packet a computer seat reads. */
  capture: (state: MatchState, recipient: string) => PublicStateReconstruction;
};

export type RustDecision = {
  command: Pick<MatchCommand, "kind" | "args" | "expectedVersion" | "matchId" | "commandId">;
  path: string;
  plan: unknown;
  diagnostics: unknown;
};

type NativeReply<T> = { ok: true; value: T } | { ok: false; error: string };

function loadResidentRequest(path: string) {
  if (!isAbsolute(path)) throw new Error("B5_RUST_KERNEL_ADDON must be an absolute path to the compiled .node file.");
  const { abi, residentRequest } = createRequire(import.meta.url)(path);
  if (abi !== 2 || typeof residentRequest !== "function") {
    throw new Error("Rust match authority requires the resident addon API. Rebuild with npm run build:kernel:rust.");
  }
  return <T>(value: Record<string, unknown>): T => {
    const result = JSON.parse(residentRequest(JSON.stringify(value))) as NativeReply<T>;
    if (!result.ok) throw new Error(result.error);
    return result.value;
  };
}

/** Session-less addon operations over the full catalog, registered once. */
function loadStateless(path: string, definitions: ReadonlyMap<string, CardDefinition>) {
  const request = loadResidentRequest(path);
  let catalog: number | undefined;
  return <T>(op: string, snapshot: MatchState, value: Record<string, unknown>): T => {
    // The addon keeps a catalog per key; the content hash keeps unlike catalogs apart.
    catalog ??= request<number>({ op: "register-catalog", eventCatalog: Object.fromEntries(definitions),
      key: createHash("sha256").update(JSON.stringify([...definitions])).digest("hex") });
    return request<T>({ op, catalog, snapshot, ...value });
  };
}

export function loadRustPlacement(path: string): NativePlacement {
  const run = loadStateless(path, catalogMap());
  return (state, input) => run<CardPlacementPreview>("preview-placement", state, { input });
}

/** A fresh state for these factions: match setup stays in TypeScript. */
export function freshState(id: string, manifest: MatchState["manifest"], factions: ReadonlyArray<Record<string, unknown>>,
  definitions: ReadonlyMap<string, CardDefinition>): MatchState {
  return new Engine(id, manifest, factions.map(f => ({
    seatId: f.seatId as string, factionId: f.factionId as string, race: f.race as string,
    displayName: f.displayName as string, designations: [...f.designations as string[]],
  })), 1, { catalog: new Map(definitions) }).state;
}

export function loadRustSandbox(path: string, definitions: ReadonlyMap<string, CardDefinition> = catalogMap()) {
  const run = loadStateless(path, definitions);
  const baseline = (state: MatchState) => freshState(state.matchId, state.manifest, state.factions as never, definitions);
  return {
    exportHealing: (state: MatchState, recipient: string) => run<{ packet?: PublicHealingExport; issue?: string }>(
      "export-public-healing", state, { baseline: baseline(state), recipient }),
    simulate: (packet: PublicHealingExport, option: string, expected: PublicHealingExport["binding"], second?: string) =>
      run<unknown>("simulate-public-healing", freshState("public-simulation", packet.manifest, packet.factions as never, definitions),
        { packet, option, expected, second }),
    boundaryProblem: (state: MatchState, recipient: string) => run<string | null>(
      "continuation-boundary-problem", state, { baseline: baseline(state), recipient }),
    sample: (position: ContinuationPosition, seed: number) => run<MatchState>("sample-continuation",
      freshState("public-state-analysis", position.publicState.manifest, position.publicState.factions as never, definitions),
      { position, seed }),
  };
}

export function loadRustLab(path: string, definitions: ReadonlyMap<string, CardDefinition> = catalogMap()) {
  const run = loadStateless(path, definitions);
  return (state: MatchState, request: LabInstallRequest) => run<MatchState>("install-lab", state, { request });
}

export function loadRustReconstruction(path: string, definitions: ReadonlyMap<string, CardDefinition> = catalogMap()) {
  const run = loadStateless(path, definitions);
  return {
    capture: (state: MatchState, recipient: string) =>
      run<PublicStateReconstruction>("capture-public-state", state, { recipient }),
    reconstruct: (packet: PublicStateReconstruction, expected: PublicStateReconstruction["binding"]) => {
      // Match setup stays in TypeScript: the packet's factions seed a fresh state.
      const fresh = new Engine("public-state-analysis", packet.manifest, packet.factions.map(f => ({
        seatId: f.seatId as string, factionId: f.factionId as string, race: f.race as string,
        displayName: f.displayName as string, designations: [...f.designations as string[]],
      })), 1, { catalog: new Map(definitions) }).state;
      return run<MatchState>("reconstruct-public-state", fresh, { packet, expected });
    },
  };
}

export const refusal = (engine: Engine, command: MatchCommand, code: string, message: string): CommandResult => ({
  ok: false, commandId: command.commandId, version: engine.state.version, error: { code, message }, events: [],
});
/** The checks the TypeScript engine makes before a command reaches the Rust match. */
export const admit = (engine: Engine, command: MatchCommand): CommandResult | undefined => {
  if (command.matchId !== engine.state.matchId) return refusal(engine, command, "match", "Match mismatch.");
  if (!command.commandId.includes("-") || /[^a-z0-9-]/i.test(command.commandId)) {
    return refusal(engine, command, "illegal", "Invalid command ID.");
  }
};

type NativeBridge = {
  registerCatalog(key: string, catalog?: string): boolean;
  matchOpen(catalog: string, snapshot: string): number;
  matchClose(handle: number): boolean;
  matchApply(handle: number, actor: string, command: string): Promise<string>;
  matchApplySync(handle: number, actor: string, command: string): string;
  matchInjectPanic(handle: number): string;
  matchDecide(handle: number, seat: string, request: string): Promise<string>;
};
type Answer =
  | { ok: true; result: CommandResult; state: MatchState; views: Record<string, SeatObservation> }
  | { ok: false; error: string; unsupported?: boolean; poisoned?: boolean };
type Resident = { handle?: number; state?: MatchState; baseline?: string; views: Record<string, SeatObservation>; queue: Promise<unknown>; pending: number };

export function loadRustMatchAuthority(path: string): MatchAuthority & StatelessOperations {
  if (!isAbsolute(path)) throw new Error("B5_RUST_KERNEL_ADDON must be an absolute path to the compiled .node file.");
  const native = createRequire(import.meta.url)(path) as NativeBridge & { abi?: number };
  if (native.abi !== 2 || typeof native.matchApply !== "function") {
    throw new Error("Rust match authority requires the resident bridge. Rebuild with npm run build:kernel:rust.");
  }
  // One catalog per process, sent once.
  const entries = JSON.stringify(Object.fromEntries(catalogMap()));
  const catalog = createHash("sha256").update(entries).digest("hex");
  native.registerCatalog(catalog, entries);

  const residents = new WeakMap<Engine, Resident>();
  const resident = (engine: Engine): Resident => {
    let found = residents.get(engine);
    if (!found) residents.set(engine, found = { views: {}, queue: Promise.resolve(), pending: 0 });
    return found;
  };
  const close = (match: Resident) => {
    if (match.handle !== undefined) native.matchClose(match.handle);
    match.handle = match.state = match.baseline = undefined;
    match.views = {};
  };
  // Rust is the authority and the engine's state a mirror of it. Anything else that replaces that
  // state (resume, a rollback) is a new save to open from.
  const open = (engine: Engine, match: Resident): number => {
    // A mechanic lab and the tutorial edit their state between commands, so they open from it every time.
    const edited = engine.state.lab || engine.state.tutorial;
    if (match.handle !== undefined && match.state === engine.state && !edited) return match.handle;
    close(match);
    match.handle = native.matchOpen(catalog, JSON.stringify(engine.state));
    match.state = engine.state;
    return match.handle;
  };
  const settle = (engine: Engine, match: Resident, command: MatchCommand, text: string): CommandResult => {
    const answer = JSON.parse(text) as Answer;
    if (!answer.ok) {
      if (answer.unsupported) {
        return refusal(engine, command, "unsupported",
          `This command is outside the Rust match engine's current coverage (${answer.error}).`);
      }
      // A poisoned match reopens from the last accepted state, which is the one saved.
      if (answer.poisoned) close(match);
      throw new Error(answer.error);
    }
    // The typed model writes keys in its own order; recording recovery compares the manifest as text.
    if (isDeepStrictEqual(answer.state.manifest, engine.state.manifest)) answer.state.manifest = engine.state.manifest;
    engine.restore(answer.state);
    match.state = engine.state;
    match.views = answer.views;
    return answer.result;
  };

  // Setup and recording recovery are synchronous in the gateway.
  const authority = ((engine, actor, command) => {
    const match = resident(engine);
    if (match.pending) throw new Error("A command is still running for this match.");
    return admit(engine, command)
      ?? settle(engine, match, command, native.matchApplySync(open(engine, match), actor, JSON.stringify(command)));
  }) as MatchAuthority & StatelessOperations;
  /** Off the event loop, one command at a time per match, in call order. */
  authority.deferred = (engine, actor, command) => {
    const match = resident(engine);
    const text = JSON.stringify(command);
    match.pending += 1;
    const run = match.queue.then(async () => {
      try {
        return admit(engine, command)
          ?? settle(engine, match, command, await native.matchApply(open(engine, match), actor, text));
      } finally { match.pending -= 1; }
    });
    match.queue = run.catch(() => undefined);
    return run;
  };
  authority.decide = (engine, seat, budget) => {
    const match = resident(engine);
    match.pending += 1;
    const run = match.queue.then(async () => {
      try {
        const handle = open(engine, match);
        // The planner's reconstruction starts from a fresh state, which only the open match decides.
        match.baseline ??= JSON.stringify(freshState(engine.state.matchId, engine.state.manifest, engine.state.factions as never, catalogMap()));
        const request = `{"baseline":${match.baseline},${JSON.stringify(budget).slice(1)}`;
        const answer = JSON.parse(await native.matchDecide(handle, seat, request)) as
          ({ ok: true } & RustDecision) | { ok: false; error: string };
        if (!answer.ok) throw new Error(answer.error);
        return answer;
      } finally { match.pending -= 1; }
    });
    match.queue = run.catch(() => undefined);
    return run;
  };
  authority.view = (engine, recipient) => {
    const match = residents.get(engine);
    return match && match.state === engine.state ? match.views[recipient] : undefined;
  };
  authority.release = engine => {
    const match = residents.get(engine);
    if (match && !match.pending) close(match);
  };
  authority.isOpen = engine => residents.get(engine)?.handle !== undefined;
  authority.injectPanic = engine => {
    const match = resident(engine);
    const handle = open(engine, match);
    const answer = JSON.parse(native.matchInjectPanic(handle)) as Answer;
    if (!answer.ok && answer.poisoned) return;
    throw new Error("The injected panic did not poison the match.");
  };
  authority.capture = loadRustReconstruction(path).capture;
  authority.installLab = loadRustLab(path);
  const sandbox = loadRustSandbox(path);
  authority.exportHealing = (state, recipient) => sandbox.exportHealing(state, recipient).packet;
  return authority;
}
