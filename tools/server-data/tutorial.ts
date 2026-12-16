import { catalogMap } from "@b5/card-catalog";
import type { Engine } from "@b5/engine-kernel";
import type { MatchCommand, SeatObservation } from "@b5/rules-api";
import { TUTORIAL_PARTS, type TutorialView } from "@b5/protocol";
import { practicePrinting } from "./decks";
import { createPracticeEngine } from "./practice-decks";
import { TUTORIAL_TEXT, TUTORIAL_TYPES, type Reading } from "./tutorial-text";

const catalog = catalogMap();
const YOU = "seat-1";
const { explanations, drawnExamples, quickStart, legacyIntro, contextualLessons, partIntros, partStages, openingTypes: OPENING_TYPES } = TUTORIAL_TEXT;

function partOf(engine: Engine): number {
  return partStages.findIndex(stages => stages.includes(engine.state.tutorial!.stage)) + 1;
}
function introLessons(engine: Engine): Reading[] {
  return engine.state.tutorial!.curriculum ? quickStart : legacyIntro;
}
function contextLesson(engine: Engine): Reading | undefined {
  const state = engine.state.tutorial!;
  const curriculum = state.curriculum;
  if (!curriculum) return;
  const part = partOf(engine);
  if (curriculum >= 5 && part > 1 && !state.readLessons?.includes(`part-${part}`)) return { id: `part-${part}`,
    title: `Part ${part} of ${TUTORIAL_PARTS.length}: ${TUTORIAL_PARTS[part - 1]}`,
    body: `${partIntros[part - 1]} Choose Exit to stop here; Learn to play can start any part.` };
  if (curriculum >= 5 && state.readLessons?.includes("skipped") && !state.readLessons.includes("routine-skips")) return { id: "routine-skips",
    title: "Routine steps are now automatic",
    body: "To keep each lesson focused, the tutorial now repeats routine choices you have already made once: keeping your hand, declining extra cards and continuing past reactions. It just did one for you. In practice games these choices are yours." };
  if (state.stage === "combat") {
    const conflict = combatConflict(engine);
    const attack = conflict && engine.state.attackHistory?.find(entry => entry.completed && entry.conflictId === conflict.id);
    if (!attack) return;
    if (!state.readLessons?.includes("combat-damage")) return { id: "combat-damage", title: "Inspect Sinclair's damage", cardRef: attack.attackerId,
      body: "Both characters dealt damage using their Diplomacy before the attack. Narn Aide dealt 2. Inspect Sinclair: his 2 normal damage lowered Diplomacy from 4 to 2 and Leadership from 3 to 1." };
    if (!state.readLessons?.includes("combat-neutralized")) return { id: "combat-neutralized", title: "Inspect the neutralized Aide", cardRef: attack.targetId,
      body: "Sinclair dealt 4. The first 2 reached the Aide's highest undamaged ability and neutralized it. The other 2 became severe damage. Inspect the Aide: its abilities are now zero, so it contributes no opposition." };
    return;
  }
  // The current course teaches the conflict area, reward and power during play.
  // Earlier saves retain their original reading order.
  return contextualLessons[state.stage]?.find(lesson => !state.readLessons?.includes(lesson.id) &&
    !(curriculum >= 3 && ["conflict-area", "reward", "power", "special-victory"].includes(lesson.id)));
}

export function createTutorialEngine(displayName = "Player", part = 1) {
  const prepared = createPracticeEngine("human-diplomacy", "narn-war", displayName, 11, (_engine, decks) => {
    const cards = decks[0]!.deck.cards;
    const duplicate = cards.find(c => c.definitionId === practicePrinting(1016))!;
    duplicate.count -= 1;
    decks[0]!.deck.cards = [...cards, { definitionId: practicePrinting(309), count: 1 }];
  });
  const { engine } = prepared;
  // Setup-only permutation of actual deck instances; no extra draws or fake cards.
  const order = engine.state.deckOrder[YOU];
  const used = new Set<string>();
  const chosen = TUTORIAL_TYPES.map(type => {
    const id = order.find(id => !used.has(id) && catalog.get(engine.state.instances[id].definitionId)?.primaryType === type &&
      (type !== "conflict" || catalog.get(engine.state.instances[id].definitionId)?.name === "Affirmation of Power") &&
      (type !== "fleet" || catalog.get(engine.state.instances[id].definitionId)?.name === "Picket Fleet") &&
      (type !== "aftermath" || catalog.get(engine.state.instances[id].definitionId)?.name === "Diplomatic Advantage"));
    if (!id) throw new Error(`Tutorial deck is missing ${type}.`);
    used.add(id); return id;
  });
  const remaining = order.filter(id => !used.has(id));
  const secondConflict = remaining.find(id => catalog.get(engine.state.instances[id].definitionId)?.name === "Affirmation of Power");
  const opponent = engine.state.factions[1].seatId, opponentDeck = engine.state.deckOrder[opponent];
  const aide = opponentDeck.find(id => catalog.get(engine.state.instances[id].definitionId)?.name === "Narn Aide");
  if (!secondConflict || !aide) throw new Error("The combat lesson needs a second Affirmation of Power and a Narn Aide.");
  const rest = remaining.filter(id => id !== secondConflict);
  rest.splice(1, 0, secondConflict); // After the turn-eight draw, in the two-card aftermath reward.
  engine.state.deckOrder[YOU] = [...chosen, ...rest];
  engine.state.deckOrder[opponent] = [aide, ...opponentDeck.filter(id => id !== aide)];
  engine.state.tutorial = { revision: 0, stage: "intro", intro: 0, explainedDraws: 0, curriculum: 5, readLessons: [] };
  // shortcut: a later part replays the earlier parts' scripted choices (about a second for part 4); store prepared states if that ever feels slow.
  for (let guard = 0; partOf(engine) < Math.min(part, TUTORIAL_PARTS.length); guard++) {
    if (guard > 300) throw new Error("The tutorial could not reach the chosen part.");
    if (readingLesson(engine)) { advanceTutorial(engine, engine.state.tutorial.revision); continue; }
    const observation = own(engine);
    const result = applyTutorialCommand(engine, YOU, { matchId: engine.state.matchId, commandId: `tutorial-skip-${guard}`, expectedVersion: observation.version,
      kind: "submitChoice", args: { decisionId: observation.pending!.decision!.decisionId, optionIds: tutorialChoice(engine)!.ids } });
    if (!result.ok) throw new Error(result.error?.message ?? "The tutorial could not reach the chosen part.");
  }
  // Someone starting at a later part has not seen the routine-steps notice; show it at their first skipped step.
  engine.state.tutorial.readLessons = engine.state.tutorial.readLessons!.filter(id => id !== "skipped" && id !== "routine-skips");
  return prepared;
}

function draws(engine: Engine) {
  return (engine.state.drawHistory ?? []).filter(draw => draw.seatId === YOU).slice(0, TUTORIAL_TYPES.length);
}
function drawnCard(engine: Engine, index: number) {
  const record = draws(engine)[index];
  return record && engine.state.instances[record.instanceId];
}
function own(engine: Engine) { return engine.project(YOU); }
function option(engine: Engine, predicate: (id: string) => boolean) {
  return own(engine).legalActions.find(action => predicate(action.id));
}
function combatConflict(engine: Engine) {
  return engine.state.conflicts.find(c => c.initiatorSeat === YOU && c.id !== engine.state.tutorial!.conflictId);
}
function chooseComputer(engine: Engine) {
  const pending = engine.state.pending;
  if (!pending || pending.chooserSeat === YOU) throw new Error("The player must make their own tutorial choices.");
  const observation = engine.project(pending.chooserSeat), decision = observation.pending!.decision!;
  const conflict = engine.state.tutorial?.stage === "combat" ? combatConflict(engine) : undefined;
  let combatAction;
  if (conflict?.status === "initiated" && decision.kind === "action") {
    const aide = observation.cards.find(c => c.controllerSeat === pending.chooserSeat && c.zone === "support" && c.name === "Narn Aide")
      ?? observation.hand.find(c => c.name === "Narn Aide");
    if (aide) {
      const id = aide.zone === "hand" ? `sponsor:${aide.viewRef}` : `oppose:${aide.viewRef}:${conflict.id}`;
      combatAction = decision.options.find(o => o.id === id);
    }
  }
  const fallback = decision.options.find(o => ["pass", "decline", "none", "abstain"].includes(o.id));
  const choice = combatAction ?? fallback;
  const ids = choice ? [choice.id] : decision.options.slice(0, decision.min).map(o => o.id);
  const result = engine.apply(pending.chooserSeat, { matchId: engine.state.matchId, commandId: `tutorial-${engine.state.version}-${engine.state.tutorial!.revision}`,
    expectedVersion: engine.project(pending.chooserSeat).version, kind: "submitChoice", args: { decisionId: decision.decisionId, optionIds: ids } });
  if (!result.ok) throw new Error(result.error?.message ?? "The tutorial action was rejected.");
}
function ownAction(engine: Engine) { const p = own(engine).pending; return p?.youAreChooser && p.decision?.kind === "action"; }
function susan(engine: Engine) {
  return Object.values(engine.state.instances).find(c => c.ownerSeat === YOU && c.definitionId === practicePrinting(1437))!;
}
function trainingCard(engine: Engine, name: string) {
  return Object.values(engine.state.instances).find(c => c.ownerSeat === YOU && catalog.get(c.definitionId)?.name === name)!;
}
function readyForConflicts(engine: Engine): boolean {
  return engine.state.tutorial!.explainedDraws >= TUTORIAL_TYPES.length && susan(engine).zone === "innerCircle" &&
    own(engine).factions.find(f => f.seatId === YOU)!.influenceRating >= 10;
}
function startEarlyRecruitment(engine: Engine): void {
  if (engine.state.tutorial!.stage === "develop" && ownAction(engine) && susan(engine).zone === "hand" &&
    own(engine).factions.find(f => f.seatId === YOU)!.influenceRating >= 6) engine.state.tutorial!.stage = "recruit";
}
function cardRef(engine: Engine, definitionId: string) {
  return [...own(engine).hand, ...own(engine).cards].find(c => c.definitionId === definitionId)?.viewRef;
}

function tutorialLesson(engine: Engine): TutorialView | undefined {
  const state = engine.state.tutorial;
  if (!state) return undefined;
  const history = draws(engine);
  const types = history.map(d => catalog.get(engine.state.instances[d.instanceId].definitionId)!.primaryType);
  const openingTypes = state.curriculum
    ? OPENING_TYPES.filter(type => type === "character" ? state.stage !== "intro" || state.intro > 0
      : type === "agenda" ? state.stage !== "intro" : state.readLessons?.includes("opening-event"))
    : state.stage === "intro" ? OPENING_TYPES.slice(0, Math.max(0, Math.min(3, state.intro - 1))) : OPENING_TYPES;
  const base = { revision: state.revision, part: partOf(engine), turn: engine.state.turn, phase: engine.state.phase, drawnTypes: types, explainedTypes: [...openingTypes, ...types.slice(0, state.explainedDraws)],
    hideOpponent: ["intro", "sponsor-agenda", "sponsor-fleet", "develop", "recruit", "promote"].includes(state.stage), complete: state.stage === "complete" };
  const reading = state.stage === "intro" ? introLessons(engine)[state.intro] : contextLesson(engine);
  if (reading) return { ...base, title: reading.title, body: reading.body, area: reading.area,
    cardRef: reading.cardRef ?? (reading.printing ? cardRef(engine, practicePrinting(reading.printing)) : undefined), action: "Continue" };
  const card = drawnCard(engine, state.explainedDraws);
  if (card) {
    const definition = catalog.get(card.definitionId)!;
    return { ...base, title: `New type ${base.explainedTypes.length + 1}/10: ${definition.primaryType}`,
      body: `${definition.name}. ${((state.curriculum ?? 0) >= 3 && drawnExamples[definition.name]) || explanations[definition.primaryType]}`, action: "Continue", cardRef: card.id };
  }
  const rating = own(engine).factions.find(f => f.seatId === YOU)!.influenceRating;
  if (state.stage === "sponsor-agenda") return { ...base, title: "Play A Rising Power", body: "An agenda guides your strategy. Sponsor A Rising Power for 0 influence. Sinclair must still rotate to sponsor it. The agenda stays beside your ambassador.", action: "Sponsor A Rising Power", cardRef: cardRef(engine, practicePrinting(16)) };
  if (state.stage === "sponsor-fleet") return { ...base, title: "Sponsor Picket Fleet", body: "Pay 3 available influence and rotate Sinclair. Your rating stays at 4; your budget falls to 1. The fleet enters support.", action: "Sponsor Picket Fleet", cardRef: cardRef(engine, trainingCard(engine, "Picket Fleet").definitionId) };
  if (state.stage === "develop") {
    const build = option(engine, id => id.startsWith("build:"));
    const secondBuilder = susan(engine).zone === "innerCircle";
    return { ...base, title: `${secondBuilder ? "Build with two characters" : "Build influence"} · ${rating}/10`,
      body: rating >= 10 ? "You reached the building ceiling. Conflicts and card effects can raise your rating further. Finish the remaining card-type introductions before your first conflict."
        : secondBuilder ? "Each ready Inner Circle character can build separately. Pay 3 available influence and rotate the highlighted builder to gain 1 rating. You can build twice this turn if both are ready and you can pay."
        : "Pay 3 available influence and rotate Sinclair to raise your rating by 1. The new point is immediately available. Building stops at rating ten.",
      action: build && rating < 10 ? "Use the highlighted builder" : "Finish the turn" };
  }
  if (state.stage === "recruit") return { ...base, title: "Recruit Susan", body: "Sponsor Susan for 4 influence and rotate Sinclair. She enters support. Characters in support cannot build influence; promotion will bring her into the Inner Circle.", action: "Sponsor Susan", cardRef: cardRef(engine, practicePrinting(1437)) };
  if (state.stage === "promote") return { ...base, title: "Promote Susan", body: "Promotion costs Susan's printed 4 plus 1 for your existing Inner Circle member: 5 influence. Sinclair rotates to promote her. Susan joins the Inner Circle ready.", action: "Promote Susan", cardRef: cardRef(engine, practicePrinting(1437)) };
  if (state.stage === "declare") return { ...base, title: "Declare Affirmation of Power", body: "Declare this diplomatic conflict in the Conflict round. Read its success and failure results first. Declaring it does not commit a character to support it.", action: "Declare the conflict" };
  if (state.stage === "support") return { ...base, title: "Commit Sinclair to support", body: "Find Affirmation of Power in the center of the table. It starts with zero support. Rotate Sinclair to add his 4 Diplomacy. Other factions can commit eligible cards to either side.", action: "Support with Sinclair" };
  if (state.stage === "resolve") return { ...base, title: "Pass toward resolution", body: "Once all factions pass, conflicts proceed toward resolution. Support must beat opposition unless the conflict says otherwise. Its printed result and any aftermath opportunities follow.", action: "Pass" };
  if (state.stage === "combat") return { ...base, title: "Attack a conflict participant", body: "Watch for Narn Aide to oppose the conflict. Once it commits, Sinclair can attack it using Diplomacy.", action: "Use the table controls" };
  if (state.stage === "victory") return { ...base, title: "Ready for practice", body: "In practice, your deck is shuffled and your opponent can oppose a conflict or attack a participant. Read the conflict reward before committing your characters. Open Topics for combat, protection and table politics.", action: "Finish tutorial" };
  if ((state.curriculum ?? 0) >= 4) return { ...base, title: "Ready to play", body: "You have met all ten card types. In your last conflict, Susan provided the winning support and Sinclair removed the opposition by attacking. Keep exploring here or leave the table to start computer practice.", action: "Keep exploring" };
  return { ...base, title: "Ready to play", body: "You have met all ten card types and completed your first conflict. Open Topics for a short refresher, or keep exploring with normal legal actions. Leave the table to start computer practice.", action: "Keep exploring" };

}

interface TutorialChoice {
  ids: string[];
  cardRef?: string;
  instruction: string;
  title?: string;
  body?: string;
  /** A repeated bookkeeping choice the tutorial makes for the learner after the first time. */
  routine?: "response" | "discard" | "buy";
}

function readingLesson(engine: Engine): boolean {
  const stage = engine.state.tutorial!.stage;
  return stage === "intro" || stage === "victory" || stage === "complete" || Boolean(contextLesson(engine)) || Boolean(drawnCard(engine, engine.state.tutorial!.explainedDraws));
}

/** One permitted player intent, derived from the current authoritative decision. */
function tutorialChoice(engine: Engine): TutorialChoice | undefined {
  if (!engine.state.tutorial || readingLesson(engine)) return;
  const observation = own(engine), decision = observation.pending?.decision;
  if (!observation.pending?.youAreChooser || !decision) return;
  const stage = engine.state.tutorial.stage;
  const extendedConflict = (engine.state.tutorial.curriculum ?? 0) >= 3 && stage === "resolve";
  const find = (predicate: (id: string) => boolean) => decision.options.find(o => predicate(o.id));
  let action: typeof decision.options[number] | undefined;
  let title: string | undefined, body: string | undefined;
  if (decision.kind === "action") {
    if (stage === "sponsor-agenda") action = find(id => id === `sponsor:${trainingCard(engine, "A Rising Power").id}`);
    if (stage === "sponsor-fleet") action = find(id => id === `sponsor:${trainingCard(engine, "Picket Fleet").id}`);
    if (stage === "develop") action = find(id => id.startsWith("build:"));
    if (stage === "recruit") action = find(id => id === `sponsor:${susan(engine).id}`);
    if (stage === "promote") action = find(id => id === `promote:${susan(engine).id}`);
    if (stage === "support") action = find(id => id.startsWith(`support:${engine.state.factions[0].ambassadorInstanceId}:`));
    if (extendedConflict) {
      action = find(id => id === `support:${susan(engine).id}:${engine.state.tutorial!.conflictId}`);
      if (action) {
        title = "Add Susan's Diplomacy";
        body = "Sinclair supplied 4 support. Susan adds 1 more. The larger reward on Affirmation of Power needs a winning margin of ten, so keep your agenda ready for the next action.";
      } else {
        action = find(id => id === `activate:${trainingCard(engine, "A Rising Power").id}`);
        title = "Use your agenda for 5 more support";
        body = "Your characters supplied 5 support together. Rotate A Rising Power to add 5 more. Its ability applies because this Diplomacy conflict can give you influence.";
      }
    }
  }
  if (extendedConflict && decision.kind === "aftermath") {
    action = find(id => id.startsWith("aftermath:") && catalog.get(engine.state.instances[id.slice(10)]?.definitionId)?.name === "Diplomatic Advantage");
    title = "Play your first aftermath";
    body = "You won by ten. Affirmation of Power gives you and Babylon 5 two influence each. That same margin lets you play Diplomatic Advantage on Sinclair. It will offer you a second free card in the Draw round.";
  }
  if (decision.kind === "declare" && (stage === "declare" || stage === "combat")) action = find(id => id.startsWith("declare:") &&
    catalog.get(engine.state.instances[id.slice(8)]?.definitionId)?.name === "Affirmation of Power");
  if (stage === "combat") {
    if (decision.kind === "declare") {
      title = "Start a contested conflict";
      body = "Declare your second Affirmation of Power. This time the Narn will oppose you. Keep Sinclair ready to attack a character once it joins the conflict.";
    }
    if (decision.kind === "action") {
      const conflict = combatConflict(engine);
      const aide = observation.cards.find(c => c.controllerSeat !== YOU && c.zone === "support" && c.name === "Narn Aide");
      action = find(id => id === `attack:${engine.state.factions[0].ambassadorInstanceId}:${aide?.viewRef}:${conflict?.id}`);
      if (action) {
        title = "Attack Narn Aide with Sinclair";
        body = "Narn Aide rotated to oppose with 2 Diplomacy, making it a legal target. Attack with Sinclair's 4 Diplomacy. Both characters deal damage at the same time. Susan supplies your conflict support.";
      } else {
        action = find(id => id === `support:${susan(engine).id}:${conflict?.id}`);
        title = "Send Susan to support";
        body = "Commit Susan's 1 Diplomacy to the conflict. Sinclair stays ready. Once Narn Aide commits to opposition, Sinclair can attack it.";
      }
    }
  }
  if (action) {
    const ref = action.id.split(":")[1];
    const card = engine.state.instances[ref], name = catalog.get(card.definitionId)!.name;
    // Option labels carry live detail ("(diplomacy), started by … — support is 0"); the guide names only the action.
    const label = action.label.split(/\. | \(|, started/)[0].replace(/\.$/, "");
    return { ids: [action.id], cardRef: ref, title, body, instruction: `Click or tap ${name}, then choose “${label}”.` };
  }
  if (extendedConflict && decision.freeDrawCount) {
    const extraDraw = find(id => id === "free-draw:2");
    if (extraDraw) return { ids: [extraDraw.id], title: "Use your extra free draw",
      body: "Diplomatic Advantage is attached to Sinclair. You can now draw one or two free cards. Take two this time. Check your hand afterward to see what your conflict earned.",
      instruction: `Choose “${extraDraw.label}” in the table controls.` };
  }
  if (decision.kind === "sponsor-pick") {
    const sponsor = find(id => id === engine.state.factions[0].ambassadorInstanceId) ?? decision.options[0];
    if (sponsor) return { ids: [sponsor.id], cardRef: sponsor.id, title: "Choose the sponsor", body: "Select the highlighted Inner Circle character as sponsor. This pays the cost and rotates that character. You can choose directly on the board; the choice list is also available.", instruction: `Click or tap ${catalog.get(engine.state.instances[sponsor.id]?.definitionId)?.name ?? sponsor.label}.` };
  }
  const safe = find(id => ["pass", "decline", "none", "abstain", "done"].includes(id)) ?? (decision.min > 0 ? decision.options[0] : undefined);
  if (!safe && decision.min > 0) throw new Error("The tutorial has no permitted player choice at this decision.");
  const label = safe?.label ?? "Confirm 0 selections";
  const instruction = `Choose “${label}” in the table controls.`;
  if (stage === "combat" && decision.kind === "buy") return { ids: [safe!.id], instruction, title: "Take your new conflict into combat",
    body: "Your free draws included another Affirmation of Power. Decline the extra purchase to start the next turn with both characters ready." };
  if (stage === "combat" && decision.kind === "response") return { ids: [safe!.id], instruction, title: "Let Narn Aide enter play",
    body: "G'Kar sponsored Narn Aide. Let that action stand. The Aide can join the conflict on a later action this round." };
  if (stage === "combat" && decision.kind === "action") return { ids: [safe!.id], instruction, title: "Resolve the contested conflict",
    body: "Inspect the totals. Susan still supplies 1 support. Narn Aide contributes 0 opposition after the attack. Pass to resolve Affirmation of Power." };
  if (decision.kind === "declare") return { ids: [safe!.id], instruction, title: "Decline a conflict for now", body: "Decline this conflict opportunity while you develop your faction. Later, you will declare a conflict from its card." };
  if (decision.kind === "action" && stage === "declare") return { ids: [safe!.id], instruction,
    title: "Ten influence: finish your actions",
    body: "Your builders are rotated. Pass now to finish your actions. Next turn, declare Affirmation of Power in the Conflict round." };
  if (decision.kind === "action") return { ids: [safe!.id], instruction, title: stage === "resolve" ? "Pass to resolve the conflict" : "Pass this action", body: extendedConflict ? "You have 10 support against 0 opposition. Pass to let the conflict resolve. If everyone passes in succession, the Action round ends and the printed result takes effect." : "A pass gives the next faction an opportunity. You may act again if another faction takes an action. When all factions pass in succession, the Action round ends." };
  if (decision.kind === "response") return { ids: safe ? [safe.id] : [], instruction, routine: "response", title: "Finish the reaction opportunity", body: "Some cards can respond to an action. Nothing responds here, so continue. In ordinary play, eligible card responses appear at this point." };
  if (decision.kind === "discard") return { ids: safe ? [safe.id] : [], instruction, routine: extendedConflict ? undefined : "discard", title: "Keep your hand", body: engine.state.turn === 1 ? "This is the Draw round. Keep your hand and take your free card. Next turn, Ready refreshes Sinclair and your spending budget before the Conflict and Action rounds." : extendedConflict ? "Keep the cards in your hand. With Diplomatic Advantage on your ambassador, you get to choose how many free cards to draw next." : "Keep these cards for the next turn. Ending discards moves you to your free draw." };
  if (decision.kind === "buy") return { ids: safe ? [safe.id] : [], instruction, routine: "buy", title: "Take only the free draw", body: "Extra cards cost 3 influence each after the free draw. Decline purchases for this lesson so new card types arrive one at a time." };
  return { ids: safe ? [safe.id] : [], instruction, title: "Complete the turn's choice", body: `Use the indicated table control to finish this choice. Open the action prompt if its choices are collapsed.` };
}

/** Advance only computer decisions; player choices, including passes, always stop here. */
export function settleTutorial(engine: Engine): void {
  if (!engine.state.tutorial) return;
  for (let guard = 0; guard < 150; guard++) {
    // Read each time: an authority may answer a command with a new state object.
    const state = engine.state.tutorial!;
    if (state.stage === "sponsor-agenda" && trainingCard(engine, "A Rising Power").zone === "agenda") state.stage = "sponsor-fleet";
    if (state.stage === "sponsor-fleet" && trainingCard(engine, "Picket Fleet").zone === "support") state.stage = "develop";
    if (state.stage === "recruit" && susan(engine).zone === "support") state.stage = "promote";
    if (state.stage === "promote" && susan(engine).zone === "innerCircle") state.stage = "develop";
    if (state.stage === "develop" && readyForConflicts(engine)) state.stage = "declare";
    startEarlyRecruitment(engine);
    const conflict = engine.state.conflicts.find(c => c.initiatorSeat === YOU && c.status === "initiated");
    if (state.stage === "declare" && conflict) {
      state.conflictId = conflict.id;
      state.influenceBeforeConflict = own(engine).factions.find(f => f.seatId === YOU)!.influenceRating;
      state.stage = "support";
    }
    const taught = engine.state.conflicts.find(c => c.id === state.conflictId);
    if (state.stage === "support" && taught?.commitments.some(c => c.instanceId === engine.state.factions[0].ambassadorInstanceId)) state.stage = "resolve";
    if (state.stage === "resolve" && taught?.status === "resolved" && ((state.curriculum ?? 0) < 3 ||
      engine.state.drawHistory?.some(draw => draw.seatId === YOU && draw.turn === engine.state.turn && draw.kind === "free"))) state.stage = (state.curriculum ?? 0) >= 4 ? "combat" : "victory";
    if (state.stage === "combat" && combatConflict(engine)?.status === "resolved") state.stage = "victory";
    if ((state.stage !== "complete" && readingLesson(engine)) || !engine.state.pending) return;
    if (engine.state.pending.chooserSeat !== YOU) { chooseComputer(engine); continue; }
    // The learner makes each routine choice once; after that the tutorial repeats it and says so.
    const choice = tutorialChoice(engine);
    if ((state.curriculum ?? 0) < 5 || !choice?.routine || !state.readLessons?.includes(`did-${choice.routine}`)) return;
    const observation = own(engine);
    const result = engine.apply(YOU, { matchId: engine.state.matchId, commandId: `tutorial-routine-${engine.state.version}-${state.revision}`, expectedVersion: observation.version,
      kind: "submitChoice", args: { decisionId: observation.pending!.decision!.decisionId, optionIds: choice.ids } });
    if (!result.ok) throw new Error(result.error?.message ?? "The tutorial could not repeat a routine step.");
    if (!engine.state.tutorial!.readLessons!.includes("skipped")) engine.state.tutorial!.readLessons!.push("skipped");
  }
  throw new Error("The teaching opponent could not finish its decision.");
}

export function tutorialView(engine: Engine): TutorialView | undefined {
  if (engine.state.status === "finished") return undefined;
  const lesson = tutorialLesson(engine);
  if (!lesson || lesson.complete || readingLesson(engine)) return lesson;
  const choice = tutorialChoice(engine);
  return { ...lesson, title: choice?.title ?? lesson.title, body: choice?.body ?? lesson.body,
    cardRef: choice?.cardRef, waitingForAction: true,
    instruction: choice?.instruction ?? "Waiting for the teaching opponent's decision.",
    action: choice?.cardRef ? "Use the highlighted card" : "Use the table controls" };
}

/** The Continue button acknowledges explanations; it can never perform a player action. */
export function advanceTutorial(engine: Engine, revision: number): void {
  const state = engine.state.tutorial;
  if (!state || revision !== state.revision) throw new Error("This tutorial step has already changed.");
  const reading = contextLesson(engine);
  if (reading) (state.readLessons ??= []).push(reading.id);
  else if (state.stage === "intro") {
    if (++state.intro === introLessons(engine).length) state.stage = "sponsor-agenda";
  } else if (drawnCard(engine, state.explainedDraws)) state.explainedDraws++;
  else if (state.stage === "victory") state.stage = "complete";
  else throw new Error("Perform the indicated card or table action to progress.");
  state.revision++;
  settleTutorial(engine);
}

/** Enforce the same lesson restriction used to project the visible card actions. */
export function applyTutorialCommand(engine: Engine, actor: string, command: MatchCommand): ReturnType<Engine["apply"]> {
  const choice = tutorialChoice(engine), decision = own(engine).pending?.decision;
  const ids = command.args.optionIds;
  if (actor !== YOU || command.matchId !== engine.state.matchId || command.kind !== "submitChoice" || !choice || !decision ||
    command.args.decisionId !== decision.decisionId || !Array.isArray(ids) || ids.length !== choice.ids.length || ids.some((id, i) => id !== choice.ids[i]))
    return { ok: false, commandId: command.commandId, version: engine.state.version, events: [], error: { code: "tutorial", message: "Only the indicated tutorial action is available. Follow the guide and use its highlighted card or table control." } };
  const result = engine.apply(actor, command);
  if (result.ok) {
    const state = engine.state.tutorial!;
    if (choice.routine && !state.readLessons?.includes(`did-${choice.routine}`)) (state.readLessons ??= []).push(`did-${choice.routine}`);
    state.revision++; settleTutorial(engine);
  }
  return result;
}

/** Tutorial projections deliberately start with a solo table; no hidden opponent UI leaks. */
export function tutorialObservation(engine: Engine, seatId: string): SeatObservation {
  const observation = engine.project(seatId);
  const view = tutorialView(engine);
  if (!view) return observation;
  const guided = !view.complete;
  const choice = guided ? tutorialChoice(engine) : undefined;
  const allowed = new Set(choice?.ids ?? []);
  return { ...observation,
    // Keep the teaching card visible even in the normal 2D renderer's bounded
    // hand row. This is a presentation order only; instance/deck order is intact.
    hand: view.cardRef ? [...observation.hand.filter(c => c.viewRef === view.cardRef), ...observation.hand.filter(c => c.viewRef !== view.cardRef)] : observation.hand,
    factions: view.hideOpponent ? observation.factions.filter(f => f.seatId === seatId) : observation.factions,
    initiative: view.hideOpponent ? observation.initiative.filter(id => id === seatId) : observation.initiative,
    activeSeat: view.hideOpponent && observation.activeSeat !== seatId ? null : observation.activeSeat,
    cards: view.hideOpponent ? observation.cards.filter(c => c.controllerSeat === seatId || c.uncontrolledGlobal) : observation.cards,
    opponentHandCounts: view.hideOpponent ? {} : observation.opponentHandCounts,
    legalActions: guided ? observation.legalActions.filter(action => allowed.has(action.id)) : observation.legalActions,
    pending: guided && observation.pending ? { ...observation.pending, youAreChooser: Boolean(choice),
      publicPrompt: view.instruction ?? view.title,
      decision: choice && observation.pending.decision ? { ...observation.pending.decision,
        options: observation.pending.decision.options.filter(option => allowed.has(option.id)),
        min: choice.ids.length, max: choice.ids.length, prompt: view.instruction! } : null } : observation.pending,
  };
}
