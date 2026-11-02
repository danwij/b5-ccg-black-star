import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { SeatObservation } from "@b5/rules-api";
import type { TableLabView, TableSocialView } from "../table-screen";
import { graphicsLabel, type TableGraphics } from "../table-graphics";
import { matchPresentation } from "./match-presentation";
import type { LiveTableView, PreviewAction } from "./table-preview-screen";
import { cardOptions, optionViewRef } from "../choice-targeting";
import { livePlacements } from "./live-placement";
import { cardTargetOption, legalCardActions } from "../card-actions";

export function liveMatchView(observation: SeatObservation, catalog: readonly OwnerCardFace[], status: string,
  quality: TableGraphics, social: TableSocialView, lab: TableLabView | null,
  opponentSeat: string | undefined, onAction: (id: string) => void, onCard: (id: string) => void,
  onDraft: (text: string) => void): LiveTableView {
  const lines = [`Turn ${observation.turn} · ${observation.phase} · ${observation.substep}`,
    observation.status === "finished" ? `Match finished: ${observation.winners.map(winner => winner.seatId).join(", ")}` : observation.pending?.publicPrompt ?? "Waiting for the next decision.", status];
  for (const seat of observation.factions) {
    lines.push(`${seat.displayName}${seat.seatId === observation.recipient ? " (you)" : ""}: influence ${seat.availableInfluence}/${seat.influenceRating}, applied ${seat.appliedInfluence}, temporary ${seat.temporaryInfluence}, power ${seat.power}, unrest ${seat.unrest}. Deck ${observation.deckCounts[seat.seatId] ?? 0}, discard ${observation.discardCounts[seat.seatId] ?? 0}, hand ${seat.seatId === observation.recipient ? observation.hand.length : observation.opponentHandCounts[seat.seatId] ?? 0}`);
  }
  for (const conflict of observation.conflicts) lines.push(`${conflict.faceDown ? "Face-down conflict" : conflict.name ?? conflict.type}: ${conflict.status} · support ${conflict.currentStrength?.support ?? conflict.support}, opposition ${conflict.currentStrength?.opposition ?? conflict.opposition}`);
  const presentation = matchPresentation(observation, catalog, opponentSeat);
  if (presentation.diplomaticStates) lines.push(presentation.diplomaticStates);
  const actions: PreviewAction[] = [];
  const add = (id: string, label: string) => actions.push({ id, label, disabled: false });
  add("graphics", `Graphics: ${graphicsLabel(quality)}`);
  add("leave", "Leave table");
  for (const action of observation.legalActions) add(`legal:${action.id}`, action.label);
  if (observation.factions.length > 2) for (const seat of observation.factions.filter(seat => seat.seatId !== observation.recipient))
    add(`opponent:${seat.seatId}`, `View opponent: ${seat.displayName}${seat.seatId === opponentSeat ? " (shown)" : ""}`);
  if (lab) for (const seat of lab.seats) add(`lab:${seat.seatId}`, `${seat.seatId === lab.activeSeatId ? "Viewing" : "View as"} ${seat.label}`);
  // Every authorized card remains inspectable even when it is outside the focused 3D field.
  const cards = new Map([...observation.cards, ...observation.hand].map(card => [card.viewRef, card]));
  for (const card of cards.values()) if (!card.hidden) {
    const states = [card.zone, card.rotated ? "rotated" : "", card.neutralized ? "neutralized" : "", card.normalDamage ? `${card.normalDamage} damage` : "", card.severeDamage ? `${card.severeDamage} severe` : ""].filter(Boolean).join(", ");
    add(`inspect:${card.viewRef}`, `${card.name} · ${states}`);
  }
  if (social.enabled) {
    add("channel:all", "Chat: Everyone");
    for (const seat of social.humans.filter(seat => seat.seatId !== observation.recipient)) add(`channel:${seat.seatId}`, `Chat: ${seat.displayName}`);
    add("mic", social.micMuted ? "Unmute microphone" : "Mute microphone");
    add("send", "Send chat message");
    lines.push(`Chat: ${social.channel === "all" ? "Everyone" : social.humans.find(seat => seat.seatId === social.channel)?.displayName ?? social.channel}. ${social.voiceStatus}`);
    for (const message of social.messages.filter(message => social.channel === "all" ? message.channel === "all" :
      typeof message.channel === "object" && ((message.fromSeatId === observation.recipient && message.channel.dm === social.channel) ||
        (message.fromSeatId === social.channel && message.channel.dm === observation.recipient))).slice(-10)) {
      lines.push(`${social.humans.find(seat => seat.seatId === message.fromSeatId)?.displayName ?? message.fromSeatId}: ${message.text}`);
    }
  }
  const own = observation.factions.find(seat => seat.seatId === observation.recipient);
  const summary = [lines[0], lines[1], own ? `Your influence ${own.availableInfluence}/${own.influenceRating} · Power ${own.power}` : ""].filter(Boolean).join("\n\n");
  return { presentation, summary, status: lines.filter(Boolean).join("\n\n"), actions,
    legalCardRefs: new Set([...cards.keys()].filter(ref => cardTargetOption(observation, ref) || legalCardActions(observation, ref).length).concat([...cardOptions(observation.pending?.decision).map(option => option.viewRef),
      ...(observation.pending?.decision?.options ?? []).filter(option => cards.has(option.id)).map(option => option.id),
      ...observation.legalActions.map(action => optionViewRef(action.id)).filter((ref): ref is string => ref !== null)])),
    placements: livePlacements(observation),
    targetCardRefs: new Set([...cards.keys()].filter(ref => cardTargetOption(observation, ref))),
    onAction, onCard: id => {
      const option = cardTargetOption(observation, id);
      if (option) onAction(`legal:${option}`);
      else onCard(id);
    }, chat: social.enabled ? { draft: social.draft, onDraft, onSend: () => onAction("send") } : undefined };
}
