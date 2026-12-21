import type { ChoiceOption, PublicCard, SeatObservation } from "@b5/rules-api";
import { cardActionTargets } from "./card-actions";

export const CONFLICT_DETAILS_PREFIX = "local:conflict-details:";

export interface ConflictPlaque {
  id: string;
  text: string;
  tally: string;
  initiator: string;
  /** "Target: …", when the conflict has a target this seat may see. */
  target?: string;
  highlighted: boolean;
  cardViewRef?: string;
}

function factionName(observation: SeatObservation, seatId: string | null): string {
  if (!seatId) return "no faction";
  return observation.factions.find(seat => seat.seatId === seatId)?.displayName ?? seatId;
}

/** A short name for one side of a tally: "You", else the race, else the full name when two seats share a race. */
export function sideName(observation: SeatObservation, seatId: string): string {
  if (seatId === observation.recipient) return "You";
  const seat = observation.factions.find(entry => entry.seatId === seatId);
  if (!seat) return seatId;
  return seat.race && observation.factions.filter(entry => entry.race === seat.race).length === 1 ? seat.race : seat.displayName;
}

export function conflictInitiator(observation: SeatObservation, seatId: string): string {
  return seatId === observation.recipient ? "You initiated" : `Started by ${factionName(observation, seatId)}`;
}

/** Include declarations and the conflict in the current resolution/aftermath decision. */
export function conflictPlaques(observation: SeatObservation): ConflictPlaque[] {
  const decision = observation.pending?.decision;
  const focus = decision?.conflictId;
  const resolvingCards = observation.phase === "resolution" || decision?.kind === "aftermath"
    ? new Set((observation.cards ?? []).filter(card => card.primaryType === "conflict" && card.zone === "support" && !card.attachedTo).map(card => card.viewRef))
    : undefined;
  return (observation.conflicts ?? []).filter(conflict =>
    conflict.id === focus || ["declared", "initiated", "postponed"].includes(conflict.status)
    || (conflict.status === "resolved" && conflict.cardViewRef && resolvingCards?.has(conflict.cardViewRef))
  ).map(conflict => conflictPlaque(observation, conflict));
}

function conflictPlaque(observation: SeatObservation, conflict: SeatObservation["conflicts"][number]): ConflictPlaque {
  const briefing = conflict.briefing;
  const named = conflict.tokenCard?.name ?? conflict.name ?? conflict.type;
  const type = conflict.tokenCard?.conflictToken?.type ?? (conflict.tokenCard?.conflictToken?.participationAbilities.join(" / ") || conflict.type);
  const title = conflict.faceDown ? "Face-down conflict" : named.toLowerCase() === type.toLowerCase() ? named : `${named} · ${type}`;
  const initiator = conflictInitiator(observation, conflict.initiatorSeat);
  // The target gets its own line: after a long faction name it was easy to miss, most of all when it was you.
  // shortcut: "you" is matched on the faction's name, the only form the target comes in; send the target seat if two seats can ever share a name.
  const label = conflict.faceDown ? undefined : briefing?.targetLabel;
  const yourCard = conflict.targetCharacterRef && observation.cards?.find(card => card.viewRef === conflict.targetCharacterRef)?.controllerSeat === observation.recipient;
  const target = label && `Target: ${label === factionName(observation, observation.recipient) ? "you" : yourCard ? `your ${label}` : label}`;
  const lines = [title, initiator, ...(target ? [target] : [])];
  const standing = conflict.faceDown ? undefined : briefing?.standing;
  const tallyStart = lines.length;
  if (conflict.status === "canceled") lines.push("Canceled");
  else if (conflict.status === "resolved" && !conflict.faceDown) {
    const outcome = conflict.won == null ? "Resolved" : conflict.won ? "Won" : "Lost";
    lines.push(outcome);
  }
  else if (conflict.status === "declared") lines.push("Awaiting initiation");
  else if (conflict.status === "postponed") lines.push("Postponed");
  else if (!standing || standing.concealed) lines.push("Strength concealed");
  else if (standing.sides) {
    const entries = Object.entries(standing.sides);
    // Full faction names hold "·" themselves ("Computer · Narn · Home"), so a tally built from them read as one run-on list.
    lines.push(entries.length ? `Strength: ${entries.map(([seat, amount]) => `${sideName(observation, seat)}: ${amount}`).join(", ")}` : "No strength on any side yet");
  } else {
    lines.push(`Support ${standing.support ?? 0} · Opposition ${standing.opposition ?? 0}${standing.requiredMargin !== undefined ? ` · needs ${standing.requiredMargin}` : ""}`);
  }
  const tally = lines.slice(tallyStart).join("\n");
  const participants = conflict.faceDown ? [] : briefing?.participants ?? [];
  const influence = conflict.faceDown || conflict.status !== "initiated" ? [] : briefing?.influence ?? [];
  if (!participants.length && !influence.length && conflict.status === "initiated" && !conflict.faceDown) lines.push("No committed strength yet");
  for (const { pool, role, amount } of influence) {
    lines.push(`${{ babylon5: "Babylon 5", shadow: "Shadow", vorlon: "Vorlon" }[pool]} influence ${role}s (${amount})`);
  }
  for (const participant of participants) {
    const verb = participant.role === "oppose" ? "opposes" : participant.role === "attack" ? "attacks for" : participant.role === "leader" ? "leads for" : "supports";
    const amount = participant.amount !== undefined ? ` (${participant.amount})` : "";
    lines.push(`${participant.name ?? "A hidden card"} ${verb}${participant.role === "oppose" ? "" : ` ${factionName(observation, participant.sideSeat)}`}${amount}`);
  }
  return { id: conflict.id, text: lines.join("\n"), tally: tally.replace(/ · needs [^\n]+$/, ""), initiator, target: target || undefined, highlighted: observation.pending?.decision?.conflictId === conflict.id, cardViewRef: conflict.tokenCard?.viewRef ?? conflict.cardViewRef };
}

/** Inspect a marker as readily as a physical card; keep live standing with its rules. */
export function conflictInspectionCard(observation: SeatObservation, ref: string): PublicCard | undefined {
  const plaques = conflictPlaques(observation).filter(plaque => plaque.cardViewRef === ref);
  const plaque = plaques.find(entry => entry.highlighted) ?? plaques.at(-1);
  const conflict = plaque && observation.conflicts.find(entry => entry.id === plaque.id);
  if (conflict?.faceDown && conflict.initiatorSeat !== observation.recipient) return undefined;
  const card = conflict?.tokenCard ?? [...observation.cards, ...observation.hand].find(card => card.viewRef === ref);
  if (!card || card.hidden) return undefined;
  return plaque ? { ...card, text: `${card.text ?? ""}\n\nConflict status\n${plaque.text}` } : card;
}

/** Local inspection options never become board targets or commands. */
export function conflictParticipationChoices(observation: SeatObservation, source: string, actions: SeatObservation["legalActions"]): ChoiceOption[] {
  if (actions.length < 2 || !actions.every(action => ["support", "oppose"].some(role => action.id.startsWith(`${role}:${source}:`)))) return [];
  return actions.flatMap(action => {
    const target = action.id.slice(action.id.indexOf(":") + source.length + 2);
    const conflict = observation.conflicts.find(entry => target === entry.id || target.startsWith(`${entry.id}:`));
    const option = cardActionTargets(observation, source, [action])[0] ?? action;
    if (!conflict) return [option];
    const plaque = conflictPlaque(observation, conflict);
    return [
      { ...option, label: `${option.label} · ${plaque.initiator}` },
      { id: `${CONFLICT_DETAILS_PREFIX}${conflict.id}`, label: `Details · ${plaque.text.split("\n")[0]} · ${plaque.initiator}` },
    ];
  }).filter((option, index, options) => options.findIndex(entry => entry.id === option.id) === index);
}

export function conflictDetailsCard(observation: SeatObservation, id: string): PublicCard | undefined {
  const conflict = observation.conflicts.find(entry => entry.id === id);
  if (!conflict) return undefined;
  const plaque = conflictPlaque(observation, conflict);
  const card = plaque.cardViewRef && conflictInspectionCard(observation, plaque.cardViewRef);
  return card || {
    viewRef: `${CONFLICT_DETAILS_PREFIX}${id}`, primaryType: "conflict", name: plaque.text.split("\n")[0],
    text: plaque.text, ownerSeat: conflict.initiatorSeat, controllerSeat: conflict.initiatorSeat,
    zone: "support", hidden: false, rotated: false, neutralized: false, normalDamage: 0, severeDamage: 0, marks: {},
  };
}
