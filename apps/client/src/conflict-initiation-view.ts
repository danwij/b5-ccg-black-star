import type { ConflictRoundEntry, SeatObservation } from "@b5/rules-api";

/**
 * Bug 12 (R1 p. 12 steps 1-2): the Conflict Round from declaration through initiation, one row per
 * declared conflict in presentation order. Built only from the seat's own `conflictRound` projection,
 * so it shows nothing a seat may not see.
 */
export interface ConflictRoundRow {
  conflictId: string;
  order: number;
  initiator: string;
  source: string;
  target: string;
  state: ConflictRoundEntry["status"];
  highlighted: boolean;
}

export interface ConflictRoundPanel {
  /** Changes with the turn, so a hidden panel reopens for the next round. */
  key: string;
  header: string;
  rows: ConflictRoundRow[];
  /** "Still to name a target: …", or "" once every target is named. */
  waiting: string;
  /** The whole panel as one sentence group, for the hidden native label. */
  description: string;
}

function seatName(observation: SeatObservation, seatId: string): string {
  if (seatId === observation.recipient) return "You";
  return observation.factions.find(seat => seat.seatId === seatId)?.displayName ?? seatId;
}

function sourceText(entry: ConflictRoundEntry): string {
  if (!entry.name && !entry.type) return "Face-down conflict";
  if (!entry.name) return `${entry.type} conflict`;
  return entry.type && entry.name.toLowerCase() !== entry.type.toLowerCase() ? `${entry.name} · ${entry.type}` : entry.name;
}

function targetText(observation: SeatObservation, entry: ConflictRoundEntry): string {
  if (entry.status === "choosing") {
    const who = seatName(observation, entry.initiatorSeat);
    return who === "You" ? "You are choosing a target" : `${who} is choosing a target`;
  }
  if (entry.status === "named") return entry.targetLabel ? `Target: ${entry.targetLabel}` : "No target";
  return entry.targetLabel ? `Target: ${entry.targetLabel}` : "Target named at initiation";
}

/** The public conflict-target choices, as the turn planner's sandbox lists them. */
const CONFLICT_TARGET = /^(faction|fleet|location|character|agenda|discard-character|any-in-play|faction-pair)-conflict-target$|^war-target$/;

/** Outside the Conflict Round a conflict initiates at once (Action Round, R1 p. 12): one row while its target is chosen. */
function singleConflictPanel(observation: SeatObservation): ConflictRoundPanel | undefined {
  const pending = observation.pending, decision = pending?.decision;
  if (observation.phase === "conflict" || !pending || !decision || !CONFLICT_TARGET.test(decision.kind)) return undefined;
  const chooser = seatName(observation, pending.chooserSeat), source = decision.sourceCard?.name ?? "a conflict";
  const header = `${observation.phase === "action" ? "Action Round" : "Initiating"} — ${chooser === "You" ? "you initiate" : `${chooser} initiates`} ${source}`;
  const target = chooser === "You" ? "You are choosing a target" : `${chooser} is choosing a target`;
  const rows: ConflictRoundRow[] = [{ conflictId: decision.conflictId ?? "", order: 1, initiator: chooser, source, target, state: "choosing", highlighted: true }];
  return { key: `conflict-single:${observation.turn}:${pending.decisionId}`, header, rows, waiting: "", description: `${header}. ${target}.` };
}

export function conflictRoundPanel(observation: SeatObservation): ConflictRoundPanel | undefined {
  const round = observation.conflictRound;
  if (!round || !round.entries.length) return singleConflictPanel(observation);
  const rows = round.entries.map((entry, index): ConflictRoundRow => ({
    conflictId: entry.conflictId,
    order: index + 1,
    initiator: seatName(observation, entry.initiatorSeat),
    source: sourceText(entry),
    target: targetText(observation, entry),
    state: entry.status,
    highlighted: index === round.currentIndex,
  }));
  const chooser = round.chooserSeat ? seatName(observation, round.chooserSeat) : undefined;
  const header = round.step === "initiate" && round.currentIndex !== null
    ? `Initiating ${round.currentIndex + 1} of ${rows.length}${chooser ? ` — ${chooser} ${chooser === "You" ? "are" : "is"} choosing a target` : ""}`
    : `Declaring conflicts — ${rows.length} declared${chooser ? ` · ${chooser === "You" ? "your" : `${chooser}'s`} turn` : ""}`;
  const waiting = round.pendingSeats.length
    ? `Still to name a target: ${round.pendingSeats.map(seat => seatName(observation, seat)).join(", ")}`
    : "";
  const description = [`Conflict Round. ${header}.`,
    ...rows.map(row => `${row.order}. ${row.initiator}: ${row.source}. ${row.target}.`), waiting].filter(Boolean).join(" ");
  return { key: `conflict-round:${observation.turn}`, header, rows, waiting, description };
}
