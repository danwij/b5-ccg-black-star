import type { ChoiceOption, SeatObservation } from "@b5/rules-api";

/** Match complete instance references, including actions involving a host and another card. */
export function actionReferencesCard(id: string, ref: string): boolean {
  return id === ref || id.endsWith(`:${ref}`) || id.includes(`:${ref}:`);
}

export function legalCardActions(observation: SeatObservation, ref: string) {
  const decision = observation.pending?.decision;
  return observation.legalActions.filter(action => actionReferencesCard(action.id, ref) ||
    (decision?.kind === "target" && decision.chooserSeat === observation.recipient &&
      decision.options.some(option => option.id === action.id && option.targetRefs?.includes(ref))));
}

export interface CardActionGroup {
  label: string;
  actions: SeatObservation["legalActions"];
}

/** Presentation only: retain every original command, cost and variant in the second step. */
export function groupedCardActions(observation: SeatObservation, ref: string): CardActionGroup[] {
  const groups: CardActionGroup[] = [];
  const families = new Map<string, CardActionGroup>();
  const names: Record<string, string> = { attack: "Attack", lead: "Lead a fleet", support: "Support", oppose: "Oppose" };
  for (const action of legalCardActions(observation, ref)) {
    const kind = Object.keys(names).find(kind => action.id.startsWith(`${kind}:${ref}:`));
    if (!kind) { groups.push({label: action.label, actions: [action]}); continue; }
    let group = families.get(kind);
    if (!group) { group = {label: names[kind]!, actions: []}; families.set(kind, group); groups.push(group); }
    group.actions.push(action);
  }
  return groups.map(group => group.actions.length === 1 ? {...group, label: group.actions[0]!.label} : group);
}

/** Use board targets only if every alternative has a visible destination. */
export function cardActionTargets(observation: SeatObservation, source: string, actions: SeatObservation["legalActions"]): ChoiceOption[] {
  const options = actions.map(action => {
    const kind = ["attack", "lead", "support", "oppose"].find(kind => action.id.startsWith(`${kind}:${source}:`));
    if (!kind) return undefined;
    const rest = action.id.slice(kind.length + source.length + 2);
    const target = (observation.cards ?? []).find(card => !card.hidden && (rest === card.viewRef || rest.startsWith(`${card.viewRef}:`)));
    const conflict = (observation.conflicts ?? []).find(conflict => rest === conflict.id || rest.startsWith(`${conflict.id}:`));
    const ref = target?.viewRef ?? conflict?.tokenCard?.viewRef ?? conflict?.cardViewRef;
    if (!ref) return undefined;
    const option = observation.pending?.decision?.options.find(option => option.id === action.id);
    return {...option, id: action.id, label: action.label, targetRefs: [ref]};
  });
  return options.every(Boolean) ? options as ChoiceOption[] : [];
}

/** Board target selection must select an offered target, never implicitly invoke a card action. */
export function cardTargetOption(observation: SeatObservation, ref: string): string | undefined {
  const decision = observation.pending?.decision;
  if (!decision || decision.chooserSeat !== observation.recipient) return undefined;
  const token = observation.conflicts?.find(conflict => conflict.tokenCard?.viewRef === ref && conflict.status !== "resolved" && conflict.status !== "canceled");
  if (token) {
    const choices = decision.options.filter(option => option.id === token.id || option.targetRefs?.includes(ref));
    return choices.length === 1 ? choices[0]!.id : undefined;
  }
  const conflictIds = new Set(observation.conflicts?.filter(conflict =>
    conflict.cardViewRef === ref && (conflict.status === "initiated" || conflict.status === "declared")).map(conflict => conflict.id));
  const conflictChoices = decision.options.filter(option => option.conflictId && conflictIds.has(option.conflictId) && option.id === option.conflictId);
  if (conflictChoices.length) return conflictChoices.length === 1 ? conflictChoices[0]!.id : undefined;
  const sideSeat = decision.conflictId ? observation.factions.find(faction => faction.ambassadorViewRef === ref)?.seatId : undefined;
  const options = decision.options.filter(option => {
    const id = option.id.replace(/^local:selection:toggle:/, "");
    return id === ref || ((decision.kind === "hand-discard" || decision.kind === "discard") && id === `discard:${ref}`) || ((decision.kind === "target" || decision.borderRaidTargets) && option.targetRefs?.includes(ref)) ||
      (sideSeat && id === sideSeat && option.conflictId === decision.conflictId) ||
      ["target:", "char-target:", "fleet-target:", "location-target:"].some(prefix => id === prefix + ref);
  });
  // A target shared by multiple actions still needs an explicit action choice.
  return options.length === 1 ? options[0]!.id : undefined;
}

/** Every answer but a refusal is its own card on the table, whatever kind the engine gave the question. */
export function answersAreCards(observation: SeatObservation): boolean {
  const decision = observation.pending?.decision;
  // These have their own dialogs: a side, a raid target, looked-at cards, a sustain list, a discard mode.
  if (!decision || decision.conflictId || decision.borderRaidTargets || decision.inspectionChoices?.length ||
    ["sustain", "discard", "hand-discard", "hand-inspection"].includes(decision.kind)) return false;
  const answers = decision.options.filter(option => option.id !== "decline" && option.id !== "local:selection:confirm");
  const onTable = new Set([...(observation.cards ?? []), ...(observation.hand ?? [])]
    .filter(card => ["hand", "innerCircle", "support", "agenda"].includes(card.zone)).map(card => cardTargetOption(observation, card.viewRef)));
  // A single offer stays an explicit question.
  return answers.length > 1 && answers.every(option => onTable.has(option.id));
}

export function targetedCardActions(observation: SeatObservation, source: string, kind: "attack" | "lead") {
  return legalCardActions(observation, source).flatMap(action => {
    const prefix = `${kind}:${source}:`;
    if (!action.id.startsWith(prefix)) return [];
    const rest = action.id.slice(prefix.length);
    const target = observation.cards.find(card => !card.hidden && (rest === card.viewRef || rest.startsWith(`${card.viewRef}:`)));
    return target ? [{ ...action, targetRefs: [target.viewRef] }] : [];
  });
}
