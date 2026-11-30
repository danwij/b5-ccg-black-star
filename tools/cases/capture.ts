// Gate 2 capture: every top-level Engine.apply (actor, command, result, after-state) per engine, and
// each engine's final state. The original test and its case file are both captured this way and
// must agree. Command IDs are left as they are; gate 2 renames them (see renameIds).

/** Replace each command ID (as a JSON string) by its name. Longest first, so `cmd-1` does not rewrite part of `cmd-12`. */
export function renameIds(text: string, names: ReadonlyMap<string, string>): string {
  return [...names].sort((a, b) => b[0].length - a[0].length).reduce((out, [id, name]) => out.split(JSON.stringify(id)).join(JSON.stringify(name)), text);
}
import { Engine } from "@b5/engine-kernel";
import type { CommandResult, MatchCommand } from "@b5/rules-api";

export type CapturedCommand = { id: string; engine: number; actor: string; kind: string; args: unknown; ok: boolean; error?: string; result: string; state: string };
/** `parents[e]` is the engine `e` was restarted from (case runs only), or -1. */
export type Capture = { commands: CapturedCommand[]; finals: string[]; skips: number[]; parents: number[] };

let active: { engines: Engine[]; commands: CapturedCommand[]; skips: number[]; parents: number[] } | undefined;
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

export function startCapture(): void { active = { engines: [], commands: [], skips: [], parents: [] }; }

/** The case harness registers each engine it creates, with the setup commands its base stands for. */
export function registerEngine(engine: Engine, skip: number, parent?: Engine): void {
  if (!active) return;
  const position = index(engine);
  active.skips[position] = skip;
  active.parents[position] = parent ? index(parent) : -1;
}

export function stopCapture(): Capture {
  if (!active) return { commands: [], finals: [], skips: [], parents: [] };
  const { engines, commands, skips, parents } = active;
  active = undefined;
  return {
    commands,
    finals: engines.map(engine => JSON.stringify(engine.state)),
    skips: engines.map((_, position) => skips[position] ?? 0),
    parents: engines.map((_, position) => parents[position] ?? -1),
  };
}
