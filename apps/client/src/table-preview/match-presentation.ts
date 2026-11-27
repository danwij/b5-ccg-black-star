import type { OwnerCardFace } from "@b5/card-catalog/face";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { publicDiscardPile } from "../discard-pile";
import { matchCardFace } from "../public-card-face";
import { conflictTokenCards } from "../conflict-tokens";
import { createDemoState, type DemoCard, type DemoState } from "./demo-state";
import type { CrystalInfluence } from "./influence-crystals";
import { playerResources, type PlayerResources } from "../player-resources";
// The model only: "./tension-table" also holds the Babylon GUI widget, which
// would pull the 3D engine into the startup bundle through the live view.
import { tensionTableView, type TensionTableView } from "../politics-model";
import { cardTargetOption } from "../card-actions";
import { decisionChoiceCard } from "../decision-card-choices";
import { orderedHand } from "../hand-order";

export interface MatchPresentation {
  state: DemoState;
  faces: OwnerCardFace[];
  publicCards: Map<string, PublicCard>;
  influenceScores: string;
  diplomaticStates: string;
  crystalInfluence: CrystalInfluence[];
  resourcePlayers?: PlayerResources[];
  tensionTable?: TensionTableView;
}

const DISCARD_STACK = 3;

/** Only the recipient's projection enters the renderer. Never reconstruct hidden decks. */
export function matchPresentation(observation: SeatObservation, catalog: readonly OwnerCardFace[], opponentSeat?: string): MatchPresentation {
  const other = observation.factions.find(seat => seat.seatId === opponentSeat && seat.seatId !== observation.recipient)?.seatId
    ?? observation.factions.find(seat => seat.seatId !== observation.recipient)?.seatId;
  // Keep conflict cards in shared space through declaration, participation and aftermath.
  // Their authoritative zone moves them to the discard pile when cleanup completes.
  const tokens = conflictTokenCards(observation);
  const conflictRefs = new Set((observation.conflicts ?? []).flatMap(conflict =>
    conflict.cardViewRef ? [conflict.cardViewRef] : []).concat(tokens.map(card => card.viewRef)));
  const hand = orderedHand(observation.hand);
  const handRefs = new Set(hand.map(card => card.viewRef));
  const visible = new Map([...observation.cards.filter(card => !handRefs.has(card.viewRef)), ...hand, ...tokens].map(card => [card.viewRef, card]));
  const rootOf=(card:PublicCard):PublicCard=>{
    const seen=new Set<string>();let root=card;
    while(root.attachedTo && !seen.has(root.viewRef)){seen.add(root.viewRef);const parent=visible.get(root.attachedTo);if(!parent)break;root=parent;}
    return root;
  };
  const faces: OwnerCardFace[] = [];
  const cards: DemoCard[] = [];
  const publicCards = new Map<string, PublicCard>();
  for (const card of visible.values()) {
    const root=rootOf(card);
    if (root.controllerSeat !== observation.recipient && root.controllerSeat !== other && !root.uncontrolledGlobal && !root.conflictToken && !conflictRefs.has(root.viewRef)
      && !cardTargetOption(observation, card.viewRef)) continue;
    if (!["hand", "innerCircle", "support", "agenda"].includes(card.zone)) continue;
    if (card.zone === "hand" && card.controllerSeat !== observation.recipient) continue;
    // Live conflict standing belongs to the HUD/inspector, not a repainted face texture.
    const effective = matchCardFace(card, catalog, observation.factions.find(seat => seat.seatId === card.controllerSeat)?.race ?? null);
    const face = { ...effective, id: card.viewRef };
    if (!card.hidden) faces.push(face);
    publicCards.set(card.viewRef, card);
    const seat = card.controllerSeat === observation.recipient ? "player" : "opponent";
    const zone = card.zone === "hand" ? "hand" : "table";
    cards.push({ instanceId: card.viewRef, definitionId: card.hidden ? "hidden" : card.viewRef,
      name: card.hidden ? "Face-down card" : card.name ?? "Card", zone, seat,
      order: cards.filter(entry => entry.zone === zone && entry.seat === seat).length,
      primaryType: face.primaryType, ambassador: observation.factions.some(faction => faction.ambassadorViewRef === card.viewRef),
      attachedTo: card.attachedTo, rotated: card.rotated, placementArea: !card.attachedTo && conflictRefs.has(card.viewRef) ? "conflict" : card.zone === "support" ? "support" : undefined });
  }
  for (const [seatId, seat] of [[observation.recipient, "player"], [other, "opponent"]] as const) {
    if (!seatId) continue;
    const pile = publicDiscardPile(observation, seatId);
    const shown = pile.cards.slice(0, Math.min(DISCARD_STACK, pile.ordered ? pile.cards.length : pile.knownTopCount ?? 0));
    if (!shown.length) {
      cards.push({
        instanceId: `discard-pile:${seatId}`,
        definitionId: `discard-pile:${seatId}`,
        name: pile.count ? `Discard ${pile.count}` : "Discard",
        zone: "discard",
        seat,
        order: 0,
        primaryType: "Character",
        ambassador: false,
      });
    }
    for (const [index, card] of shown.entries()) {
      const effective = matchCardFace(card, catalog, observation.factions.find(faction => faction.seatId === card.controllerSeat)?.race ?? null);
      const face = { ...effective, id: card.viewRef };
      faces.push(face);
      publicCards.set(card.viewRef, card);
      cards.push({
        instanceId: card.viewRef,
        definitionId: card.viewRef,
        name: card.name ?? "Card",
        zone: "discard",
        seat,
        order: index,
        primaryType: face.primaryType,
        ambassador: false,
      });
    }
    for (const zone of ["deck", "hand"] as const) {
      if (zone === "hand" && seat === "player") continue;
      const count = zone === "deck" ? observation.deckCounts[seatId] ?? 0 : observation.opponentHandCounts[seatId] ?? 0;
      // A stack needs only one mesh; the actual count is shown in the controls.
      for (let index = 0; index < (zone === "deck" ? Math.min(1, count) : count); index++) {
        cards.push({ instanceId: `hidden:${seatId}:${zone}:${index}`, definitionId: "hidden", name: "Hidden card",
          zone, seat, order: index, primaryType: "Character", ambassador: false });
      }
    }
  }
  // Dialogue previews may reference an announced source or a public card outside
  // the two displayed boards. Make its face available without adding a table mesh.
  if (observation.pending?.youAreChooser) {
    const source = observation.pending.decision?.sourceCard;
    const inspectionCards = observation.pending.decision?.inspectionCardRefs?.map(ref => visible.get(ref)) ?? [];
    const choices = [source, ...inspectionCards, ...(observation.legalActions ?? []).map(action => decisionChoiceCard(observation, action.id))];
    for (const card of choices) {
      if (!card || card.hidden || publicCards.has(card.viewRef)) continue;
      publicCards.set(card.viewRef, card);
      faces.push({ ...matchCardFace(card, catalog, observation.factions.find(faction => faction.seatId === card.controllerSeat)?.race ?? null), id: card.viewRef });
    }
  }
  return { state: { ...createDemoState([], { presentField: true }), cards,
    babylon5Influence: observation.globals.babylon5Influence,
    shadowInfluence: observation.globals.shadowInfluence,
    vorlonInfluence: observation.globals.vorlonInfluence }, faces, publicCards,
    influenceScores: [observation.recipient, other].flatMap(id => {
      const seat = observation.factions.find(faction => faction.seatId === id);
      return seat ? [`${id === observation.recipient ? "You" : "Opponent"} · ${seat.displayName}: Influence ${seat.influenceRating} · Available ${seat.availableInfluence}${seat.temporaryInfluence ? ` (+${seat.temporaryInfluence} temporary)` : ""} · Power ${seat.power}`] : [];
    }).join("\n"),
    resourcePlayers: playerResources(observation),
    tensionTable: tensionTableView(observation),
    crystalInfluence: [observation.recipient, other].flatMap(id => {
      const seat = observation.factions.find(faction => faction.seatId === id);
      return seat ? [{ seatId: seat.seatId, name: seat.displayName, seat: id === observation.recipient ? "player" as const : "opponent" as const,
        rating: seat.influenceRating, available: seat.availableInfluence, applied: seat.appliedInfluence, temporary: seat.temporaryInfluence,
        power: seat.power, powerBreakdown: seat.powerBreakdown }] : [];
    }),
    diplomaticStates: (observation.states ?? []).map(state => {
      const parties = state.parties.map(id => {
        const faction = observation.factions.find(seat => seat.seatId === id);
        return faction ? `${faction.displayName} (${faction.race})` : id;
      }).join(" ↔ ");
      const kind = state.kind === "free-trade" ? "Trade pact" : state.kind.replaceAll("-", " ");
      return `${kind}: ${parties}${state.active === false ? " (inactive)" : ""}`;
    }).join("\n"),
  };
}
