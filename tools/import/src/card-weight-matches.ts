import { realpathSync as cliRealpath } from "node:fs";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { catalogMap } from "@b5/card-catalog";
import { HeuristicAgent, runSeatAgents } from "@b5/engine-kernel";
import type { DecisionAgent, PublicCard } from "@b5/rules-api";
import { createMultiplayerMatch, type MultiplayerCase } from "./computer-player-multiplayer";
import { CardMatchProfiler, summarizeMatchProfiles, type MatchProfile } from "./card-match-profile";

export interface CardSample {
  seat: string; deck: string; definitionId: string; name: string;
  seenInHand: boolean; offeredDecisions: number; selectedDecisions: number;
  unmodeledDecisions: number; positiveDecisions: number; firstSeenTurn: number;
  actions: Record<string, number>;
  /** Optional for compatibility with the first three frozen batches. */
  handTurns?: number;
  handOfferedDecisions?: number;
  handSelectedDecisions?: number;
  handUnmodeledDecisions?: number;
  handAtEnd?: number;
  handReasons?: Record<string, number>;
  searchOfferedDecisions?: number;
  searchSelectedDecisions?: number;
  directPlayEntries?: number;
}
export interface CardMatchResult {
  spec: MultiplayerCase; status: string; turn: number; commands: number; rejected: number;
  error?: string; winners: string[]; cards: CardSample[]; elapsedMs: number; traceHash: string;
  profile?: MatchProfile;
}

/** Explicit coverage takes precedence; legacy logs can contain mid-sentence labels. */
export function unmodeledScore(option:{reason:string;coverage?:"modeled"|"unmodeled"}):boolean{return option.coverage==="unmodeled"||option.coverage!=="modeled"&&/\bunmodeled\b/i.test(option.reason);}

/** Action IDs identify the incoming replacement in segment three, not the old host. */
export function cardActionSource(id: string, visible: ReadonlyMap<string, PublicCard>): PublicCard | undefined {
  const [action, first, second] = id.split(":");
  if (!["play", "sponsor", "replace", "declare", "activate", "support", "oppose", "attack", "assist", "drakh",
    "aftermath", "fleet-aftermath", "reveal", "promote", "heal", "repair", "drakh-pawn-conflict", "drakh-exchange", "declare-table-agenda", "declare-inspection", "lead"].includes(action)) return undefined;
  return visible.get(action === "replace" ? second : first);
}

/** Both seats' telemetry is an offline artifact, never input to another controller. */
export async function collectCardMatch(spec: MultiplayerCase, limit: number, options: { profiling?: boolean; rawProfilePath?: string } = {}): Promise<CardMatchResult> {
  const engine = createMultiplayerMatch(spec), catalog = catalogMap(), started = performance.now();
  const profiler = options.profiling === false ? undefined : new CardMatchProfiler();
  await profiler?.start();
  const project = engine.project.bind(engine);
  engine.project = seat => {
    const start = performance.now();
    try { return project(seat); } finally { profiler?.record("project", start); }
  };
  const rows = new Map<string, CardSample>(), trace = createHash("sha256");
  const observedHandTurns = new Set<string>();
  let commands = 0, rejected = 0, pending: (() => void) | undefined;
  const apply = engine.apply.bind(engine);
  engine.apply = (seat, command) => {
    const context = profiler ? { ordinal: commands + 1, turn: engine.state.turn,
      phase: engine.state.phase, substep: engine.state.substep, seat, kind: command.kind,
      flow: engine.state.pending ? String(engine.state.pending.resume.flow ?? "") : undefined, optionIds: [...(command.args.optionIds as string[] ?? [])] } : undefined;
    const start = performance.now();
    const result = apply(seat, command);
    if (context) profiler!.recordCommand(start, context);
    commands++;
    trace.update(JSON.stringify({ seat, command, ok: result.ok }));
    if (result.ok) pending?.(); else rejected++;
    pending = undefined;
    if (commands % 100 === 0) process.send?.({ kind: "progress", commands, rejected, turn: engine.state.turn, profile: profiler?.checkpoint() });
    return result;
  };
  const agents = Object.fromEntries(engine.state.factions.map(faction => {
    const policy = new HeuristicAgent(catalog.values());
    const agent: DecisionAgent = {
      agentType: policy.agentType, agentVersion: policy.agentVersion,
      async decide(input) {
        const rankStart = performance.now();
        const view = input.observation, ranked = policy.rank(input);
        profiler?.record("telemetryRank", rankStart);
        const decideStart = performance.now();
        const choice = await policy.decide(input);
        profiler?.record("decide", decideStart);
        const visible = new Map([...view.cards, ...view.hand].filter(c => !c.hidden && c.definitionId).map(c => [c.viewRef, c]));
        const sample = (id: string) => {
          const key = `${view.recipient}|${id}`;
          let row = rows.get(key);
          if (!row) {
            row = { seat: view.recipient, deck: spec.decks[Number(view.recipient.split("-")[1]) - 1], definitionId: id,
              name: catalog.get(id)?.name ?? id, seenInHand: false, offeredDecisions: 0, selectedDecisions: 0,
              unmodeledDecisions: 0, positiveDecisions: 0, firstSeenTurn: view.turn, actions: {},
              handTurns: 0, handOfferedDecisions: 0, handSelectedDecisions: 0, handUnmodeledDecisions: 0, handAtEnd: 0, handReasons: {}, searchOfferedDecisions: 0, searchSelectedDecisions: 0, directPlayEntries: 0 };
            rows.set(key, row);
          }
          return row;
        };
        for (const card of view.hand) if (card.definitionId) {
          const row = sample(card.definitionId); row.seenInHand = true;
          const key = `${view.recipient}|${card.definitionId}|${view.turn}`;
          if (!observedHandTurns.has(key)) { row.handTurns!++; observedHandTurns.add(key); }
        }
        // Only source-bearing actions count as card use; selecting a victim or
        // payment contributor is not evidence that we chose to play that card.
        const offered = new Map<string, typeof ranked>();
        for (const option of ranked) {
          const source = cardActionSource(option.id, visible);
          if (!source?.definitionId || source.controllerSeat !== view.recipient) continue;
          const group = offered.get(source.definitionId) ?? [];
          group.push(option); offered.set(source.definitionId, group);
        }
        const selected = (choice.command.args.optionIds ?? []) as string[];
        const freeSource = choice.command.kind === "freeCharacterEntry" && typeof choice.command.args.actionId === "string" ? visible.get(choice.command.args.actionId.split(":")[2]) : undefined;
        const search = view.pending?.decision?.cardSearch;
        pending = () => {
          // Search acquisition is distinct from use; a direct entry never visited hand.
          const searched = new Map<string, string[]>();
          for (const candidate of search?.candidates ?? []) {
            const ids = searched.get(candidate.definitionId) ?? [];
            ids.push(candidate.optionId); searched.set(candidate.definitionId, ids);
          }
          for (const [id, ids] of searched) {
            const row = sample(id); row.searchOfferedDecisions!++;
            const count = ids.filter(id => selected.includes(id)).length;
            if (count) {
              row.searchSelectedDecisions!++;
              const action = search!.destination === "play" ? "search-play" : "search-hand";
              row.actions[action] = (row.actions[action] ?? 0) + count;
              if (search!.destination === "play") row.directPlayEntries! += count;
            }
          }
          if(freeSource?.definitionId && freeSource.controllerSeat===view.recipient){const row=sample(freeSource.definitionId);row.offeredDecisions++;row.selectedDecisions++;row.handOfferedDecisions!++;row.handSelectedDecisions!++;row.actions["sponsor"]=(row.actions["sponsor"]??0)+1;}
          for (const [id, options] of offered) {
            const row = sample(id); row.offeredDecisions++;
            if (options.some(o => o.score > 0)) row.positiveDecisions++;
            if (options.every(unmodeledScore)) row.unmodeledDecisions++;
            const used = options.filter(o => selected.includes(o.id));
            if (used.length) row.selectedDecisions++;
            const handOptions = options.filter(o => cardActionSource(o.id, visible)?.zone === "hand");
            if (handOptions.length) {
              row.handOfferedDecisions!++;
              if (handOptions.some(o => selected.includes(o.id))) row.handSelectedDecisions!++;
              if (handOptions.every(unmodeledScore)) row.handUnmodeledDecisions!++;
              for (const reason of new Set(handOptions.map(o => o.reason))) row.handReasons![reason] = (row.handReasons![reason] ?? 0) + 1;
            }
            for (const option of used) { const action = option.id.split(":")[0]; row.actions[action] = (row.actions[action] ?? 0) + 1; }
          }
        };
        return choice;
      },
    };
    return [faction.seatId, agent];
  }));
  let status: string, error: string | undefined;
  try { status = (await runSeatAgents(engine, agents, { maxSteps: 1, deadlineMs: 1000 }, limit)).reason; }
  catch (cause) { status = "failed"; error = String(cause); }
  for (const faction of engine.state.factions) for (const card of engine.project(faction.seatId).hand) {
    const row = rows.get(`${faction.seatId}|${card.definitionId}`);
    if (row) row.handAtEnd!++;
  }
  const profile = await profiler?.finish(options.rawProfilePath);
  return { spec, status, error, turn: engine.state.turn, commands, rejected, profile,
    winners: engine.state.winners.map(w => w.seatId), cards: [...rows.values()], elapsedMs: performance.now() - started, traceHash: trace.digest("hex") };
}

/** Investigation queue, never an automatic verdict that a card is a bad fit. */
export function unplayedCardInvestigations(games: CardMatchResult[]) {
  const flags = new Map<string, { deck: string; definitionId: string; name: string; games: number;
    measuredHandGames: number; maxObservedHandTurns: number; unmodeledOffers: number; offeredButUnselected: number;
    gamesWithoutObservedOffer: number; reasons: Record<string, number> }>();
  for (const game of games) for (const row of game.cards) {
    const played = row.handSelectedDecisions ?? ["play", "sponsor", "declare", "aftermath", "fleet-aftermath", "drakh", "replace"].reduce((sum, action) => sum + (row.actions[action] ?? 0), 0);
    if (!row.seenInHand || played > 0 || row.handTurns !== undefined && row.handTurns < 3) continue;
    const key = `${row.deck}|${row.definitionId}`;
    const flag = flags.get(key) ?? { deck: row.deck, definitionId: row.definitionId, name: row.name, games: 0,
      measuredHandGames: 0, maxObservedHandTurns: 0, unmodeledOffers: 0, offeredButUnselected: 0, gamesWithoutObservedOffer: 0, reasons: {} };
    flag.games++;
    if (row.handTurns !== undefined) { flag.measuredHandGames++; flag.maxObservedHandTurns = Math.max(flag.maxObservedHandTurns, row.handTurns); }
    const offers = row.handOfferedDecisions ?? row.offeredDecisions;
    flag.unmodeledOffers += row.handUnmodeledDecisions ?? row.unmodeledDecisions;
    flag.offeredButUnselected += offers;
    if (!offers) flag.gamesWithoutObservedOffer++;
    for (const [reason, count] of Object.entries(row.handReasons ?? {})) flag.reasons[reason] = (flag.reasons[reason] ?? 0) + count;
    flags.set(key, flag);
  }
  return [...flags.values()].sort((a, b) => b.games - a.games || b.unmodeledOffers - a.unmodeledOffers);
}

export function summarizeCardMatches(games: CardMatchResult[]) {
  const cards = new Map<string, CardSample & { gamesSeen: number; completedGamesSeen: number; gamesWon: number; gamesUsed: number; handMeasurementGames: number }>();
  for (const game of games) for (const row of game.cards) {
    const key = `${row.deck}|${row.definitionId}`;
    const total = cards.get(key) ?? { ...row, seat: "all", seenInHand: false, offeredDecisions: 0, selectedDecisions: 0,
      positiveDecisions: 0, unmodeledDecisions: 0, actions: {}, gamesSeen: 0, completedGamesSeen: 0, gamesWon: 0, gamesUsed: 0,
      handMeasurementGames: 0, handTurns: undefined, handOfferedDecisions: undefined, handSelectedDecisions: undefined,
      handUnmodeledDecisions: undefined, handAtEnd: undefined, handReasons: undefined,
      searchOfferedDecisions: undefined, searchSelectedDecisions: undefined, directPlayEntries: undefined };
    total.gamesSeen++; if (row.selectedDecisions || row.directPlayEntries) total.gamesUsed++;
    for (const key of ["searchOfferedDecisions", "searchSelectedDecisions", "directPlayEntries"] as const)
      if (row[key] !== undefined) total[key] = (total[key] ?? 0) + row[key];
    if (game.status === "finished" && !game.rejected) { total.completedGamesSeen++; if (game.winners.includes(row.seat)) total.gamesWon++; }
    total.seenInHand ||= row.seenInHand;
    if (row.handTurns !== undefined) {
      total.handMeasurementGames++;
      for (const key of ["handTurns", "handOfferedDecisions", "handSelectedDecisions", "handUnmodeledDecisions", "handAtEnd"] as const)
        total[key] = (total[key] ?? 0) + (row[key] ?? 0);
      total.handReasons ??= {};
      for (const [reason, count] of Object.entries(row.handReasons ?? {})) total.handReasons[reason] = (total.handReasons[reason] ?? 0) + count;
    }
    for (const key of ["offeredDecisions", "selectedDecisions", "positiveDecisions", "unmodeledDecisions"] as const) total[key] += row[key];
    for (const [action, count] of Object.entries(row.actions)) total.actions[action] = (total.actions[action] ?? 0) + count;
    total.firstSeenTurn = Math.min(total.firstSeenTurn, row.firstSeenTurn); cards.set(key, total);
  }
  return { statuses: Object.fromEntries([...new Set(games.map(g => g.status))].map(status => [status, games.filter(g => g.status === status).length])),
    commands: games.reduce((n, g) => n + g.commands, 0), rejected: games.reduce((n, g) => n + g.rejected, 0), cards: [...cards.values()],
    unplayedInvestigations: unplayedCardInvestigations(games),
    performance: summarizeMatchProfiles(games.map(game => game.profile)),
    interpretation: "Exploratory self-play telemetry, grouped by deck and card. Repeated offers are correlated decisions, not independent trials. Wins conditional on exposure do not estimate a card's causal value. Capped/failed games have no win/loss label. Unplayed cards require policy-versus-deck-fit investigation, not automatic removal. Legacy samples lack hand duration and hand-specific scoring reasons. No weights are fitted or promoted. Use paired weight perturbations and held-out seeds before changing policy." };
}

async function supervise(spec: MultiplayerCase, limit: number, seconds: number, profiling: boolean, rawProfilePath: string): Promise<CardMatchResult> {
  const started = performance.now();
  const child = spawn(process.execPath, ["--max-old-space-size=1536", "--import", "tsx", fileURLToPath(import.meta.url), "--worker", JSON.stringify(spec), String(limit), profiling ? rawProfilePath : "--no-profile"],
    { windowsHide: true, stdio: ["ignore", "ignore", "pipe", "ipc"] });
  let result: CardMatchResult | undefined, timedOut = false, error = "", progress: { commands: number; turn: number; rejected: number; profile?: MatchProfile } = { commands: 0, turn: 0, rejected: 0 };
  child.stderr?.on("data", data => { error = (error + String(data)).slice(-2000); });
  child.on("message", (message: any) => { if (message.kind === "result") result = message.value; else if (message.kind === "progress") { const { commands, turn, rejected, profile } = message; progress = { commands, turn, rejected, profile }; } });
  const timer = setTimeout(() => { timedOut = true; child.kill(); }, seconds * 1000);
  const code = await new Promise<number | null>(done => { child.once("error", cause => { error = String(cause); done(-1); }); child.once("close", done); });
  clearTimeout(timer);
  if (!timedOut && code === 0 && result) return result;
  return { spec, status: timedOut ? "wall-timeout" : "failed", error, ...progress, winners: [], cards: [], elapsedMs: performance.now() - started, traceHash: "" };
}

if (process.argv[1] && cliRealpath(resolve(process.argv[1])) === cliRealpath(fileURLToPath(import.meta.url))) {
  if (process.argv[2] === "--worker") {
    const value = await collectCardMatch(JSON.parse(process.argv[3]), Number(process.argv[4]), {
      profiling: process.argv[5] !== "--no-profile", rawProfilePath: process.argv[5] === "--no-profile" ? undefined : process.argv[5],
    });
    process.send?.({ kind: "result", value }, () => process.disconnect());
  } else {
    const config = JSON.parse(readFileSync(process.argv[2], "utf8")) as { cases: MultiplayerCase[]; limit: number; timeoutSeconds: number; heldOutSeeds: number[]; profiling?: boolean };
    if (!config.cases.length || config.cases.length > 100 || !Number.isInteger(config.limit) || config.limit < 1 || config.limit > 10000 ||
      !(config.timeoutSeconds > 0 && config.timeoutSeconds <= 600) || (config.profiling !== undefined && typeof config.profiling !== "boolean") || !config.heldOutSeeds.length || config.cases.some(c => config.heldOutSeeds.includes(c.seed))) throw new Error("Invalid bounded training configuration or overlapping held-out seeds.");
    const directory = resolve(process.argv[3]); mkdirSync(directory, { recursive: false });
    const games: CardMatchResult[] = [];
    const provenance = { node: process.version, agentVersion: new HeuristicAgent(catalogMap().values()).agentVersion,
      frozenManifestHash: createHash("sha256").update(readFileSync("frozen-run.json")).digest("hex"), profiling: config.profiling !== false, cpuSamplingIntervalUs: config.profiling === false ? null : 10000 };
    const save = () => writeFileSync(resolve(directory, "summary.json"), JSON.stringify({ schema: "b5.card-evidence.v2", config, provenance, evaluated: games.length,
      ...summarizeCardMatches(games), games: games.map(({ cards, ...game }) => game) }, null, 2));
    save();
    for (const [index, spec] of config.cases.entries()) {
      console.log(`Starting ${index + 1}/${config.cases.length}: seed ${spec.seed}, rotation ${spec.rotation}`);
      const game = await supervise(spec, config.limit, config.timeoutSeconds, config.profiling !== false, resolve(directory, `match-${index + 1}.cpuprofile`)); games.push(game);
      writeFileSync(resolve(directory, `match-${index + 1}.json`), JSON.stringify(game, null, 2)); save();
      console.log(JSON.stringify({ match: index + 1, status: game.status, turn: game.turn, commands: game.commands, cards: game.cards.length }));
    }
  }
}
