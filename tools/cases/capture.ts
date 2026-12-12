// Gate 2 capture: every top-level Engine.apply (actor, command, result, after-state) per engine, and
// each engine's final state. The original test and its case file are both captured this way and
// must agree. Command IDs are left as they are; gate 2 renames them (see renameIds).

/** Replace each command ID (as a JSON string) by its name. Longest first, so `cmd-1` does not rewrite part of `cmd-12`. */
export function renameIds(text: string, names: ReadonlyMap<string, string>): string {
  return [...names].sort((a, b) => b[0].length - a[0].length).reduce((out, [id, name]) => out.split(JSON.stringify(id)).join(JSON.stringify(name)), text);
}
/**
 * Command IDs neither run knows (commands a fixture ran outside the capture, such as at module load,
 * numbered by a process-wide counter) become `#foreign-<n>` in order of first appearance. Names that
 * gate 2 or a base already gave (`#cmd-`, `#base-`) are kept.
 */
export function renameForeignIds(text: string): string {
  const order: string[] = [];
  for (const match of text.matchAll(/"commandId":("(?:[^"\\]|\\.)*")/g)) {
    const id = JSON.parse(match[1]) as string;
    if (!/^#(cmd|base)-\d+$/.test(id) && !order.includes(id)) order.push(id);
  }
  return order.reduce((out, id, position) => out.split(JSON.stringify(id)).join(JSON.stringify(`#foreign-${position}`)), text);
}
import { Engine } from "@b5/engine-kernel";
import type { CommandResult, MatchCommand } from "@b5/rules-api";

export type CapturedCommand = { id: string; engine: number; actor: string; kind: string; args: unknown; ok: boolean; error?: string; result: string; state: string };
/** `parents[e]` is the engine `e` was restarted from (case runs only), or -1. `discarded[e]`: engines
 * the base of `e` built and threw away during its setup (they come just before it in the original). */
export type Capture = { commands: CapturedCommand[]; finals: string[]; skips: number[]; parents: number[]; discarded: number[] };

// Engines are numbered when they first apply or project, in both runs; the case harness's
// registrations (setup skip, restart parent) are kept per engine object until then.
let active: { engines: Engine[]; commands: CapturedCommand[]; meta: Map<Engine, { skip: number; parent?: Engine; discarded?: number }> } | undefined;
let depth = 0;
const original = Engine.prototype.apply;
const originalProject = Engine.prototype.project;

const index = (engine: Engine): number => {
  if (!active) return -1;
  let found = active.engines.indexOf(engine);
  if (found < 0) found = active.engines.push(engine) - 1;
  return found;
};

Engine.prototype.apply = function (this: Engine, actor: string, command: MatchCommand): CommandResult {
  if (!active || depth > 0) return original.call(this, actor, command);
  depth += 1;
  let result: CommandResult;
  try { result = original.call(this, actor, command); } finally { depth -= 1; }
  const { commandId: _id, expectedVersion: _version, matchId: _match, ...rest } = command;
  active.commands.push({
    id: command.commandId, engine: index(this), actor, kind: rest.kind, args: JSON.parse(JSON.stringify(rest.args ?? {})), ok: result.ok,
    error: result.ok ? undefined : result.error?.code, result: JSON.stringify(result), state: JSON.stringify(this.state),
  });
  return result;
};
// Engines that are only projected still count, so their final state is compared.
Engine.prototype.project = function (this: Engine, ...args: Parameters<Engine["project"]>) {
  if (active && depth === 0) index(this);
  return originalProject.apply(this, args);
};

// A mechanic lab's install changes the state without a command, so it numbers its engine too.
const originalInstallLab = Engine.prototype.installLab;
Engine.prototype.installLab = function (this: Engine, ...args: Parameters<Engine["installLab"]>) {
  if (active && depth === 0) index(this);
  return originalInstallLab.apply(this, args);
};

/** The number the capture gives `engine` (numbering it now if it has none). */
export function engineNumber(engine: Engine): number { return index(engine); }

/** The last command captured so far (the bug-12 recorder reads the option a `choose` step submitted). */
export function lastCapturedCommand(): CapturedCommand | undefined { return active?.commands.at(-1); }

export function startCapture(): void { active = { engines: [], commands: [], meta: new Map() }; }

/** The case harness registers each engine it creates, with the setup commands its base stands for. */
export function registerEngine(engine: Engine, skip: number, parent?: Engine, discarded = 0): void {
  if (!active) return;
  active.meta.set(engine, { skip, parent, discarded });
  // In the original, a fixture setup's own commands number its engine at once.
  if (skip > 0 || discarded > 0) index(engine);
}

export function stopCapture(): Capture {
  if (!active) return { commands: [], finals: [], skips: [], parents: [], discarded: [] };
  const { engines, commands, meta } = active;
  active = undefined;
  // A parent that never ran (a restart of a restart) passes its own parent on.
  const parentOf = (engine: Engine): number => {
    let parent = meta.get(engine)?.parent;
    while (parent && !engines.includes(parent)) parent = meta.get(parent)?.parent;
    return parent ? engines.indexOf(parent) : -1;
  };
  return {
    commands,
    finals: engines.map(engine => JSON.stringify(engine.state)),
    skips: engines.map(engine => meta.get(engine)?.skip ?? 0),
    parents: engines.map(parentOf),
    discarded: engines.map(engine => meta.get(engine)?.discarded ?? 0),
  };
}
