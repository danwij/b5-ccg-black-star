import type { Engine } from "@b5/engine-kernel";
import type { MatchCommand } from "@b5/rules-api";
import { writeFileSync } from "node:fs";

export type Request = { op: string; [key: string]: unknown };
export type Exchange = {
  request: Request;
  expected: object;
  inspect?: (value: unknown) => void;
  context?: { phase: string; flow?: string };
};

export const json = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export const ok = (value: unknown) => ({ ok: true, value });

type CheckpointOptions = {
  eventCatalog: object;
  deckCatalogOrder: string[];
  completeCatalog?: boolean;
};

// Record after fixture setup. Keep commands resident until the fixture explicitly
// reconnects or places the oracle at another position.
export function recordFixtureCheckpoint(
  exchanges: Exchange[],
  engine: Engine,
  options: CheckpointOptions,
) {
  exchanges.push({
    request: { op: "load", ...options, snapshot: json(engine.snapshot()) },
    expected: ok(null),
  });
}

export function recordFixtureCommand(
  exchanges: Exchange[],
  engine: Engine,
  actor: string,
  command: MatchCommand,
) {
  const flow = engine.state.pending?.resume.flow;
  const context = { phase: engine.state.phase, flow: typeof flow === "string" ? flow : undefined };
  const result = json(engine.apply(actor, command));
  exchanges.push(
    { request: { op: "apply", actor, command: json(command) }, expected: ok({ status: "recorded", result }), context },
    { request: { op: "snapshot" }, expected: ok(json(engine.snapshot())), context },
  );
  return result;
}

export function seatVisibility(engine: Engine, recipient: string) {
  const { manifest, version, cards, hand, pending, opponentHandCounts, deckCounts } =
    engine.project(recipient, false);
  const ref = ({ viewRef, definitionId, hidden }: typeof cards[number]) =>
    ({ viewRef, definitionId, hidden });
  const byRef = new Map(cards.map(card => [card.viewRef, ref(card)]));
  // Native visibility enumerates cards in checkpoint order.
  const ordered = Object.values(engine.state.instances).flatMap(card =>
    byRef.get(card.id) ?? byRef.get(card.secretKey) ?? []);
  if (ordered.length !== cards.length) throw new Error("Projection contains an unknown card reference.");
  return json({
    recipient, manifest, version, cards: ordered, hand: hand.map(ref), opponentHandCounts, deckCounts,
    pending: pending && {
      decisionId: pending.decisionId, chooserSeat: pending.chooserSeat, youAreChooser: pending.youAreChooser,
      publicPrompt: pending.publicPrompt, decisionVisible: pending.decision !== null,
    },
  });
}

/** Start capture at a fixture's completed setup, while leaving normal Vitest runs unchanged. */
export function captureFixture(name: string, engine: Engine, catalog: ReadonlyMap<string, unknown>) {
  const output = process.env.B5_KERNEL_FIXTURE_TRACE;
  if (!output) return undefined;
  const exchanges: Exchange[] = [];
  const options = {
    eventCatalog: Object.fromEntries(catalog),
    deckCatalogOrder: [...catalog.keys()].sort((a, b) => a.localeCompare(b)),
    completeCatalog: true,
  };
  recordFixtureCheckpoint(exchanges, engine, options);
  return {
    checkpoint: () => recordFixtureCheckpoint(exchanges, engine, options),
    apply: (actor: string, command: MatchCommand) => {
      const result = recordFixtureCommand(exchanges, engine, actor, command);
      for (const { seatId: recipient } of engine.state.factions) {
        exchanges.push(
          { request: { op: "seat-visibility", recipient }, expected: ok(seatVisibility(engine, recipient)) },
          { request: { op: "project-events", recipient }, expected: ok(json(engine.projectEvents(recipient))) },
        );
      }
      return result;
    },
    save: () => writeFileSync(output, JSON.stringify({ name, exchanges })),
  };
}

export function firstDifference(expected: unknown, actual: unknown, path = "$"): string | undefined {
  if (Object.is(expected, actual)) return undefined;
  if (expected && actual && typeof expected === "object" && typeof actual === "object"
      && Array.isArray(expected) === Array.isArray(actual)) {
    const left = expected as Record<string, unknown>;
    const right = actual as Record<string, unknown>;
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) {
      const next = `${path}[${JSON.stringify(key)}]`;
      if (!Object.hasOwn(right, key)) return `${next} missing in Rust`;
      if (!Object.hasOwn(left, key)) return `${next} only in Rust`;
      const nested = firstDifference(left[key], right[key], next);
      if (nested) return nested;
    }
    return undefined;
  }
  const summary = (value: unknown) => (JSON.stringify(value) ?? "undefined").slice(0, 120);
  return `${path} expected ${summary(expected)}, got ${summary(actual)}`;
}
