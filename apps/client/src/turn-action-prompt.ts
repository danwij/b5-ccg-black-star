import type { LegalDecisionDescription, SeatObservation } from "@b5/rules-api";
import { actionReferencesCard, answersAreCards, cardTargetOption } from "./card-actions";
import { choiceFaction, sortDecisionCardChoices } from "./decision-card-choices";
import { choiceIsSelected, TAKE_BACK } from "./choice-selection";
import { conflictPlaques, CONFLICT_DETAILS_PREFIX } from "./conflict-briefing";

/** Preserve the authorized label and command; add a visual cue only to refusals. */
export function decisionActionAppearance(action: { id: string; label: string }) {
  const label = action.label.replace(/^× /, "");
  const decline = action.id.replace(/^(?:legal|action):/, "") === "decline" || /^decline\b/i.test(label);
  return { decline, label: decline ? `× ${label}` : action.label };
}

export interface TurnActionPrompt {
  /** Stable decision identity; content can refresh without reopening a hidden panel. */
  key: string;
  /** Changes when the displayed question or available answers change. */
  contentKey?: string;
  compact?: boolean;
  actionPhase?: { player: string; portrait?: string; turn: number; influence?: number; group?: string };
  sponsorSheet?: string;
  conflict?: boolean;
  borderRaid?: ReturnType<typeof borderRaidSummary>;
  sustain?: boolean;
  startCollapsed?: boolean;
  /** The whole question, shown on the folded button when its label alone would not say what to pick. */
  foldedQuestion?: string;
  /** The local player has a routine action opportunity. */
  attention?: boolean;
  label?: string;
  question?: string;
  source?: { viewRef: string; name: string };
  inspectionCards?: Array<{ viewRef: string; name: string }>;
  /** `own` marks the answer that is the player's own side, drawn apart from the others. */
  actions: Array<{ id: string; label: string; viewRef?: string; showFace?: boolean; selected?: boolean; own?: boolean; detail?: string; artRef?: string }>;
  commit?: { id: string; label: string; disabled: boolean };
}

export const ACTION_MENU = "local:action-menu:";
/** Leaves a target choice that has not been sent yet and returns to the card's actions. */
export const TARGETS_BACK = "local:targets:back";
const actionGroups = {
  hand: "Play from hand",
  influence: "Build influence",
  conflict: "Act in a conflict",
  cards: "Use cards in play",
  other: "Faction actions",
};
type ActionGroup = keyof typeof actionGroups;
export type ActionObservation = SeatObservation & { actionMenuGroup?: string };

function actionPhasePrompt(o: ActionObservation, mercenary: boolean): TurnActionPrompt | null {
  if (!o.legalActions.length) return null;
  const cards = [...(o.hand ?? []), ...(o.cards ?? [])].filter(card => !card.hidden && card.zone !== "discard" && card.zone !== "deck");
  const groups = new Map<ActionGroup, { options: TurnActionPrompt["actions"]; names: Set<string> }>();
  const pass = o.legalActions.find(action => action.id === "pass");
  for (const {id, label} of o.legalActions) {
    if (id === "pass") continue;
    const verb = id.split(":", 1)[0];
    const source = cards.find(card => actionReferencesCard(id, card.viewRef));
    const group: ActionGroup = verb === "build" ? "influence" :
      ["support","oppose","attack","lead","racial-command","anti-psi"].includes(verb) ? "conflict" :
      source?.zone === "hand" ? "hand" : source ? "cards" : "other";
    let entries = groups.get(group);
    if (!entries) { entries = { options: [], names: new Set() }; groups.set(group, entries); }
    const parts = /^([^.]{1,38})\. (.{1,46})$/.exec(label);
    entries.options.push({id, label:parts?.[1] ?? label, detail:parts?.[2], artRef:source?.viewRef});
    entries.names.add(source?.name || label.split(". ")[0].replace(/\.$/, ""));
  }
  const selected = o.actionMenuGroup as ActionGroup | undefined;
  const active = selected && groups.get(selected);
  const actions: TurnActionPrompt["actions"] = active
    ? [{id: ACTION_MENU, label: "‹  All actions"}, ...active.options]
    : (Object.keys(actionGroups) as ActionGroup[]).flatMap(group => {
      const entries = groups.get(group);
      if (!entries) return [];
      const names = [...entries.names];
      const example = names.slice(0,2).join(" · ");
      return [{id:ACTION_MENU + group, label:actionGroups[group], artRef:entries.options.find(a => a.artRef)?.artRef, detail:
        group === "influence" && entries.options[0].detail ? entries.options[0].detail :
        example.length > 46 ? example.slice(0,43) + "…" : example + (names.length > 2 ? "…" : "")}];
    });
  const seat = o.factions?.find(f => f.seatId === o.recipient);
  const question = [`Turn ${o.turn}`, seat && `${seat.availableInfluence} influence available`].filter(Boolean).join("   ·   ");
  return { key: JSON.stringify([o.recipient, o.pending?.decisionId ?? o.version]),
    label: active && selected ? actionGroups[selected] : mercenary ? "Mercenary action" : "Action phase",
    question, actions, actionPhase:{player:seat?.displayName ?? "Your turn", portrait:seat?.ambassadorViewRef ?? undefined, turn:o.turn, influence:seat?.availableInfluence, group:active && selected || undefined}, compact:true, startCollapsed:true, attention:true, // the table stays in view: the folded button opens the list
    commit:pass && {id:pass.id,label:pass.label === "Pass" ? "Pass this action" : pass.label,disabled:false},
    contentKey:JSON.stringify([question, actions, pass, selected, mercenary]) };
}

/** Only offer actions already authorized by the current recipient's projection. */
export function turnActionPrompt(observation: SeatObservation): TurnActionPrompt | null {
  const pending = observation.pending;
  if (pending && !pending.youAreChooser) return null;
  const decision = pending?.decision;
  const sustain = decision?.kind === "sustain";
  const routine = decision?.kind === "action" || decision?.kind === "mercenary-action";
  if (routine) return actionPhasePrompt(observation, decision?.kind === "mercenary-action");
  const sourceRef = decision?.sourceCardRef ?? decision?.sourceRef;
  const sourceCard = sourceRef ? [...(observation.cards ?? []), ...(observation.hand ?? []), ...(decision?.sourceCard ? [decision.sourceCard] : [])]
    .find(card => card.viewRef === sourceRef && !card.hidden) : undefined;
  const sourceName = decision?.sourceCardName ?? sourceCard?.name;
  const source = sourceCard && sourceName ? { viewRef: sourceCard.viewRef, name: sourceName } : undefined;
  const text = decision?.prompt ?? pending?.publicPrompt;
  let question = !source && sourceName && text ? `${sourceName}: ${text}` : text;
  const discard = decision?.kind === "hand-discard" || decision?.kind === "discard";
  const confirm = observation.legalActions.find(action => action.id === "local:selection:confirm");
  const selection = discard && confirm || observation.legalActions.some(action => action.id.startsWith("local:selection:toggle:"));
  // The way back takes the dock's second button, so it stays in reach while the list is folded.
  const commit = selection ? { id: "local:selection:confirm", label: decision?.borderRaidTargets ? confirm?.label ?? "Choose target" : sustain ? confirm?.label ?? "Confirm sustain" : discard ? confirm?.label ?? "Discard" : "Commit", disabled: !confirm }
    : [TARGETS_BACK, TAKE_BACK].flatMap(id => observation.legalActions.some(action => action.id === id) ? [{ id, label: "‹ Back", disabled: false }] : [])[0];
  const offered = observation.legalActions
    .filter(action => !decision?.borderRaidTargets || action.id.startsWith("local:selection:toggle:"))
    .filter(action => !commit || action.id !== commit.id)
    .filter(action => !discard || !action.id.startsWith("local:selection:toggle:") && !observation.hand.some(card => action.id === card.viewRef || action.id === `discard:${card.viewRef}`))
    .map(({ id, label }) => ({ id, label, ...(id.startsWith("local:selection:toggle:") ? {selected:choiceIsSelected(observation,id)} : {}) }));
  const hasConflictDetails = offered.some(action => action.id.startsWith(CONFLICT_DETAILS_PREFIX));
  const inspectedChoices = pending?.youAreChooser ? decision?.inspectionChoices : undefined;
  const actions = inspectedChoices?.length ? offered.map(action => {
    const card = inspectedChoices.find(choice => choice.optionId === action.id)?.card;
    return card && !card.hidden ? { ...action, viewRef: card.viewRef, showFace: true } : action;
  }) : hasConflictDetails ? offered : sideChoices(observation, offered) ?? sortDecisionCardChoices(observation, offered)
    // A faction is recognised by its ambassador, so the answer shows that card.
    .map(action => action.viewRef && !decision?.conflictId && !decision?.borderRaidTargets && choiceFaction(observation, action.id) ? { ...action, showFace: true } : action);
  if (!actions.length && !(discard && commit)) return null;
  const cards = [...(observation.cards ?? []), ...(observation.hand ?? []),
    ...(observation.conflicts ?? []).flatMap(conflict => conflict.tokenCard ? [conflict.tokenCard] : [])];
  const inspectionCards = decision?.kind === "hand-inspection" ? decision.inspectionCardRefs?.flatMap(viewRef => {
    const card = cards.find(card => card.viewRef === viewRef && !card.hidden);
    return card ? [{ viewRef, name: card.name ?? "Card" }] : [];
  }) : undefined;
  // A compact pending control keeps all answers available, including prices and declines.
  // Do not auto-answer even when only one legal option exists.
  // Conflicts to support or oppose are cards on the table too: an open list lay over the very cards being chosen among.
  const pickCard = decision?.kind !== "target" && decision?.kind !== "sponsor-pick" && answersAreCards(observation);
  const boardFirst = pickCard || (decision?.kind === "target" || decision?.kind === "sponsor-pick") &&
    cards.some(card => !card.hidden && card.zone !== "deck" && card.zone !== "discard" && cardTargetOption(observation, card.viewRef));
  const compact = !sustain && (boardFirst || Boolean(decision?.optional && decision.min === 1 && decision.max === 1 && actions.length <= 3));
  const detailIds = offered.filter(a => a.id.startsWith(CONFLICT_DETAILS_PREFIX)).map(a => a.id.slice(CONFLICT_DETAILS_PREFIX.length));
  const conflictId = decision?.conflictId ?? (detailIds.length === 1 ? detailIds[0] : undefined);
  const conflict = conflictId && conflictPlaques(observation).find(p => p.id === conflictId);
  if (conflict) question = [conflict.initiator, conflict.target, conflict.tally, question].filter(Boolean).join("\n");

  let borderRaid: TurnActionPrompt["borderRaid"];
  if (decision?.borderRaidTargets) {
    const picked = actions.find(action => choiceIsSelected(observation, action.id));
    const preview = picked && decision.borderRaidTargets[picked.id.slice("local:selection:toggle:".length)];
    if (preview) {
      borderRaid = borderRaidSummary(observation, preview);
      question = [borderRaid.state, "If uncontested: " + borderRaid.loss, borderRaid.defence, borderRaid.reward].join("\n");
    }
  }

  let sponsorSheet: string | undefined;
  if (decision?.kind === "sponsor-pick" && source && boardFirst && !commit) {
    const costs = decision.options.flatMap(option => typeof option.influenceCost === "number" ? [option.influenceCost] : []);
    const seat = observation.factions?.find(f => f.seatId === observation.recipient);
    const uniform = costs.length && costs.every(cost => cost === costs[0]);
    const price = uniform ? `Cost ${costs[0]} influence` : costs.length ? `Cost ${Math.min(...costs)}–${Math.max(...costs)} influence` : "";
    const ordinary = seat && !seat.temporaryInfluence && !seat.bankedSponsorshipDiscount && !seat.scheduledInfluence?.length;
    const balance = uniform && ordinary && seat.availableInfluence >= costs[0] ? `Available ${seat.availableInfluence} → ${seat.availableInfluence - costs[0]}` : seat ? `Available influence ${seat.availableInfluence}` : "";
    const rotates = costs.length === decision.options.length && decision.options.every(o => o.id !== "faction" && !/does not rotate|no character rotates/i.test(o.label));
    sponsorSheet = [`Choose a sponsor for ${source.name}`, [price, balance].filter(Boolean).join(" · "), rotates ? "The chosen sponsor rotates." : ""].filter(Boolean).join("\n");
  }
  const label = decision?.borderRaidTargets ? "Border Raid · Choose target" : conflict ? conflict.text.split("\n")[0] : sustain ? "Sustain actions" : decision?.kind === "sponsor-pick" ? "Choose sponsor" :
    decision?.kind === "target" ? "Choose target" : "Decision pending";
  return { key: JSON.stringify([observation.recipient, pending?.decisionId ?? observation.version]),
    contentKey: JSON.stringify([source, question, actions, commit, inspectionCards, sponsorSheet]), sponsorSheet, borderRaid, conflict: Boolean(conflict), compact, ...(sustain ? { sustain } : {}),
    startCollapsed: boardFirst, ...(pickCard && question ? { foldedQuestion: source ? `${source.name}: ${question}` : question } : {}),
    label, source, question, actions, ...(inspectionCards?.length ? { inspectionCards } : {}), ...(commit ? { commit } : {}) };
}

/** Sides of one conflict: the title and question already name it, so a box holds only whose side and its strength, yours first. */
function sideChoices(o: SeatObservation, offered: TurnActionPrompt["actions"]): TurnActionPrompt["actions"] | undefined {
  const seats = new Map(o.factions?.map(faction => [faction.seatId, faction.displayName]));
  // The engine words each side "Support <side> in <conflict> — that side is 2"; other choices among players keep their own labels.
  if (!o.pending?.decision?.conflictId || offered.length < 2 || !offered.every(action => seats.has(action.id) && /^Support .+ — ./.test(action.label))) return undefined;
  return offered.map(action => {
    const own = action.id === o.recipient;
    const standing = action.label.slice(action.label.lastIndexOf(" — ") + 3).replace(/^that side is /, "Strength ");
    return { ...action, label: `${own ? "Your side" : seats.get(action.id)}\n${standing[0]?.toUpperCase()}${standing.slice(1)}`, ...(own ? { own } : {}) };
  }).sort((a, b) => Number(Boolean(b.own)) - Number(Boolean(a.own)));
}

function borderRaidSummary(o: SeatObservation, target: NonNullable<LegalDecisionDescription["borderRaidTargets"]>[string]) {
  const names = (ids: string[]) => new Intl.ListFormat("en", {type:"conjunction"}).format(ids.map(id => o.factions.find(f => f.seatId === id)?.displayName ?? id));
  const seat = o.factions.find(f => f.seatId === target.targetSeat)!;
  const actor = o.factions.find(f => f.seatId === o.recipient)!;
  const civil = (race: string) => o.civilWarRaces?.includes(race);
  const politicalName = (f: typeof seat) => actor.race === seat.race || civil(f.race) ? f.displayName : f.race;
  const loss = target.lossSeats.length === 1 ? `${names(target.lossSeats)} loses` : `${names(target.lossSeats)} each lose`;
  return {
    state: civil(seat.race) ? `${seat.race} civil war is active` : `${seat.race} · No civil war`,
    loss: `${loss} 1 influence (minimum rating 3).`,
    defence: `${target.defendingSeats.map(id => names([id])).join(" or ")} can supply the single defending fleet.`,
    reward: `On resolution: ${politicalName(actor)} ↔ ${politicalName(seat)} tension +1. Win by 5 or more: gain 1 influence.`,
  };
}

/** A slow gold pulse keeps the collapsed action control discoverable. */
export function actionMenuAttentionStyle(elapsedMs: number, reducedMotion: boolean) {
  const wave = reducedMotion ? 0.65 : (1 - Math.cos(elapsedMs * Math.PI / 900)) / 2;
  const rgb = [Math.round(205 + wave * 50), Math.round(153 + wave * 66), Math.round(47 + wave * 82)];
  return { color: `#${rgb.map(value => value.toString(16).padStart(2, "0")).join("")}`, width: 2.5 + wave * 1.5 };
}

/** Bound dense choices to the available board; both renderers use the same pages. */
export const SUSTAIN_CHECKBOX_INSET = 46;

export function turnPromptPage(prompt: TurnActionPrompt, board: PromptRect, requestedPage = 0) {
  const width = Math.min(360, Math.max(1, board.w - 24));
  const question = prompt.commit ? prompt.question?.replace(/\b\d+ selected\b/g, "000 selected") : prompt.question;
  const raid = prompt.borderRaid;
  const sections = raid ? [
    {text:"If the raid is uncontested", size:13, color:"#bad0df"},
    {text:raid.loss, size:17, color:"#ffdf9f"},
    {text:raid.defence, size:14, color:"#e1eaf0"},
    {text:raid.reward, size:13, color:"#b7cbd9"},
  ].map(row => ({...row, h: Math.ceil(row.text.length / Math.max(1,Math.floor((width-24)/(row.size*.55)))) * (row.size+4) + 7})) : [];
  const noteHeight = raid ? 28 + sections.reduce((sum,row) => sum+row.h,0) : question
    ? Math.max(44, question.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / Math.max(1, Math.floor((width - 24) / 8)))), 0) * 18 + 8) : 44;
  const sourceHeight = prompt.source ? Math.max(44, Math.ceil((prompt.source.name.length + 10) / Math.max(1, Math.floor((width - 48) / 9))) * 20 + 12) : 0;
  const noteTop = 44 + sourceHeight;
  const cardTop = noteTop + 4 + noteHeight;
  const cardCount = prompt.inspectionCards?.length ?? 0;
  const cardWidth = cardCount ? Math.max(1, Math.min(96, Math.floor((width - 24 - (cardCount - 1) * 8) / cardCount))) : 0;
  const cardHeight = Math.round(cardWidth * 510 / 356);
  const top = cardTop + (cardCount ? cardHeight + 8 : 0);
  // Long answers need the full panel width, with enough height for wrapped text.
  const faceWidth = prompt.actions.some(action => action.showFace) ? 56 : 0;
  const faceHeight = Math.round(faceWidth * 510 / 356);
  const columns = prompt.conflict || prompt.sustain || faceWidth || prompt.actions.some(action => action.label.length > 48) ? 1 : Math.max(1, Math.min(2, prompt.actions.length));
  const buttonWidth = (width - 24 - (columns - 1) * 8) / columns;
  const lines = (label: string, face: boolean | undefined) => {
    const inset = prompt.sustain ? SUSTAIN_CHECKBOX_INSET : face ? faceWidth + 16 : 0;
    const charactersPerLine = Math.max(1, Math.floor((buttonWidth - 24 - inset) / 9));
    return label.split("\n").reduce((total, line) => {
      let count = 1, used = 0;
      for (const word of line.split(/\s+/)) {
        if (used && used + 1 + word.length > charactersPerLine) { count++; used = 0; }
        used += (used ? 1 : 0) + word.length;
      }
      return total + count;
    }, 0);
  };
  const buttonHeight = Math.max(raid ? 48 : 60, faceHeight + 16, ...prompt.actions.map(action => lines(decisionActionAppearance(action).label, action.showFace) * 20 + 16));
  const rowHeight = buttonHeight + 4;
  const commitHeight = prompt.commit ? 48 : 0;
  const rows = Math.max(1, Math.floor((board.h - 24 - top - 44 - commitHeight) / rowHeight));
  const size = rows * columns;
  const pages = Math.max(1, Math.ceil(prompt.actions.length / size));
  const page = Math.max(0, Math.min(requestedPage, pages - 1));
  const choiceHeight = Math.ceil(Math.min(size, prompt.actions.length) / columns) * rowHeight;
  const actionsTop = raid ? noteTop + 28 : top;
  let sectionY = actionsTop + choiceHeight + 4;
  const raidSections = sections.map(section => {const y=sectionY;sectionY+=section.h;return {...section,y};});
  return { actions: prompt.actions.slice(page * size, (page + 1) * size), page, pages, noteHeight, noteTop, sourceHeight, cardTop, cardWidth, cardHeight, faceWidth, faceHeight, top:actionsTop, raidSections, columns, buttonHeight, rowHeight,
    commitHeight, height: top + choiceHeight + (pages > 1 ? 44 : 8) + commitHeight };
}

export interface PromptRect { x: number; y: number; w: number; h: number }

/** A short phone can borrow space above the board while keeping the bottom navigation clear. */
export function fitActionPhaseBoard(board: PromptRect, needed: number): PromptRect {
  const extra = Math.min(board.y, Math.max(0, needed + 8 - board.h));
  return {...board, y:board.y - extra, h:board.h + extra};
}

/** Keep a decision dock stable while cards move; reconsider on resize or a new decision. */
export class DecisionDockPlacement {
  private decision = "";
  private positions = new Map<string, PromptRect>();
  place(decision: string, board: PromptRect, obstacles: readonly PromptRect[], width = 200, height = 44): PromptRect {
    if (decision !== this.decision) {this.decision = decision; this.positions.clear();}
    const key = JSON.stringify([board, width, height]);
    let rect = this.positions.get(key);
    if (!rect) {rect = layoutDecisionDock(board, obstacles, width, height); this.positions.set(key, rect);}
    return {...rect};
  }
}

/** The folded button: a short label, or a question that needs room to wrap. */
export function foldedPromptSize(prompt: TurnActionPrompt): { w: number; h: number } {
  if (prompt.sponsorSheet) return { w: 360, h: 124 };
  if (!prompt.foldedQuestion) return { w: prompt.commit ? 320 : 200, h: 44 };
  const perLine = prompt.commit ? 24 : 36;
  const lines = prompt.foldedQuestion.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0);
  return { w: 360, h: Math.max(44, lines * 20 + 20) };
}

/** Prefer a free lower edge; fall back to the least occupied edge on dense tables. */
export function layoutDecisionDock(board: PromptRect, obstacles: readonly PromptRect[] = [], width = 200, height = 44): PromptRect {
  const w = Math.min(width, Math.max(1, board.w - 24)), h = Math.min(height, board.h);
  const left = board.x + Math.min(12, Math.max(0, board.w - w) / 2);
  const right = board.x + board.w - w - Math.min(12, Math.max(0, board.w - w) / 2);
  const bottom = board.y + Math.max(0, board.h - h - 8), top = board.y + Math.min(8, Math.max(0, board.h - h));
  const candidates = [{x:right,y:bottom,w,h},{x:left,y:bottom,w,h},{x:right,y:top,w,h},{x:left,y:top,w,h}];
  const overlap = (rect: PromptRect) => obstacles.reduce((sum, other) => sum +
    Math.max(0, Math.min(rect.x + rect.w, other.x + other.w) - Math.max(rect.x, other.x)) *
    Math.max(0, Math.min(rect.y + rect.h, other.y + other.h) - Math.max(rect.y, other.y)), 0);
  return candidates.reduce((best, rect) => overlap(rect) < overlap(best) ? rect : best);
}

/** Center on the table when possible, shifting just enough to clear the reserved side panel. */
export function layoutTurnActionPrompt(board: PromptRect, count: number, height?: number, compact = board.w < 900, centerX = board.x + board.w / 2): PromptRect {
  const w = Math.min(360, Math.max(1, board.w - 24));
  const h = height ?? 100 + Math.ceil(count / 2) * 52;
  return {x: Math.min(board.x + board.w - w, Math.max(board.x, centerX - w / 2)), y: board.y + Math.max(0, compact ? board.h - h - 8 : (board.h - h) / 2), w, h};
}
