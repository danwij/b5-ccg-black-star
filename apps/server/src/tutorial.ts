import { catalogMap } from "@b5/card-catalog";
import type { Engine } from "@b5/engine-kernel";
import type { CardType, SeatObservation } from "@b5/rules-api";
import type { TutorialView } from "@b5/protocol";
import { createPracticeEngine, practicePrinting } from "./practice-decks";

const catalog = catalogMap();
const YOU = "seat-1";
export const TUTORIAL_TYPES: CardType[] = ["fleet", "group", "location", "enhancement", "contingency", "character", "event", "agenda", "conflict", "aftermath"];
// R1 v1.3b (10 March 2000), pp. 4–8, 10–15, 15–22. These are teaching
// summaries; effective printed text and the original-profile engine govern play.
const explanations: Record<CardType, string> = {
  character: "Characters supply Diplomacy, Intrigue, Psi, Military and Leadership. Your ambassador starts in the Inner Circle. Recruit other characters into support; promotion brings them into the Inner Circle. A ready Inner Circle character can rotate to build influence.",
  fleet: "Fleets provide Military strength. Sponsor them using an eligible Inner Circle sponsor and the printed cost. They can participate in suitable Military conflicts; a character with Leadership can lead a fleet. Conflicts and attacks are separate actions.",
  group: "Groups represent organizations rather than individual characters. Sponsor them with an eligible sponsor, then use the abilities and restrictions printed on the card. Do not treat a group as a character or an Inner Circle builder.",
  location: "Locations represent places your faction controls. Sponsor them and follow their printed benefits and restrictions. Some locations can become targets of Military conflicts; losing an important location can change your strategy.",
  enhancement: "Enhancements add lasting effects to the card or faction specified in their text. Choose an eligible target and pay the cost. Read which abilities, protection or permissions this enhancement supplies.",
  agenda: "Agendas set your strategy and may provide additional power or abilities. Normally you have one agenda in play; follow its sponsorship and reveal rules. A revealed Major Agenda replaces standard victory eligibility with its special victory requirements.",
  event: "Events produce effects when played and normally go to the discard pile afterward. Pay their influence cost and meet their timing and target requirements. Not Meant to Be can reverse an eligible event; it is not a general response to every action.",
  contingency: "Contingencies prepare a hidden response. Play one face down on an eligible host and reveal it only when its printed trigger and requirements allow. Read its host, cost and reveal effect; owning a contingency does not make its response automatic.",
  conflict: "Conflicts are declared in the Conflict round, normally one per faction each turn. Their type determines the relevant ability. During actions, ready eligible cards rotate to support or oppose. Resolution compares strength and applies this card's result. Winning does not always award influence: read the printed reward.",
  aftermath: "Aftermaths are played in the aftermath opportunity for a resolved conflict. Check the printed participant, outcome, margin and target requirements. Some leave a lasting effect under a card. An aftermath is not an ordinary action-round event.",
};
const intros = [
  ["Welcome to your first table", "You lead the Earth Alliance on the normal match table. Start alone and meet your opponent after learning the basics. This training version of A Rising Power keeps its normal opening and includes all ten card types. Tutorial draws are arranged to introduce them one at a time; ordinary matches shuffle. You can inspect cards, minimize the guide or exit at any time.", "Explore the opening"],
  ["Your normal starting hand", "You select four opening cards rather than drawing randomly: Jeffrey Sinclair plus Susan Ivanova, A Rising Power and Not Meant to Be. The three additional cards have different types. Sinclair starts in play, so three cards remain in your hand. Select any visible card to read it at full size.", "Meet your ambassador"],
  ["Characters and rotation", explanations.character + " Rotating a card uses it for the turn. Ready restores cards at the start of the next turn; a rotated card cannot simply be used again.", "Inspect your agenda"],
  ["An agenda gives you a plan", explanations.agenda + " A Rising Power is your opening agenda. Keep it in hand for this first exercise so Sinclair is free to build.", "Meet your event"],
  ["Events have timing", explanations.event + " Keep Not Meant to Be for an eligible opposing event; there is no need to play every card immediately.", "Learn influence"],
  ["Influence: rating versus budget", "You start at influence rating 4. Available influence is your spending budget; applying influence moves it to applied influence without reducing your rating. Ready restores that budget. Each point of rating also contributes one base power. Temporary influence helps pay costs but adds no rating or power.", "Try building influence"],
] as const;

export function createTutorialEngine(displayName = "Player") {
  const prepared = createPracticeEngine("human-diplomacy", "narn-war", displayName, 11, (_engine, decks) => {
    const cards = decks[0]!.deck.cards;
    const duplicate = cards.find(c => c.definitionId === practicePrinting(1016))!;
    duplicate.count -= 2;
    decks[0]!.deck.cards = [...cards, { definitionId: practicePrinting(309), count: 1 }, { definitionId: practicePrinting(16), count: 1 }];
  });
  const { engine } = prepared;
  // Setup-only permutation of actual deck instances; no extra draws or fake cards.
  const order = engine.state.deckOrder[YOU];
  const used = new Set<string>();
  const chosen = TUTORIAL_TYPES.map(type => {
    const id = order.find(id => !used.has(id) && catalog.get(engine.state.instances[id].definitionId)?.primaryType === type &&
      (type !== "conflict" || catalog.get(engine.state.instances[id].definitionId)?.name === "Affirmation of Power") &&
      (type !== "aftermath" || catalog.get(engine.state.instances[id].definitionId)?.name === "Diplomatic Advantage"));
    if (!id) throw new Error(`Tutorial deck is missing ${type}.`);
    used.add(id); return id;
  });
  engine.state.deckOrder[YOU] = [...chosen, ...order.filter(id => !used.has(id))];
  engine.state.tutorial = { revision: 0, stage: "intro", intro: 0, explainedDraws: 0 };
  return prepared;
}

function draws(engine: Engine) {
  return (engine.state.drawHistory ?? []).filter(draw => draw.seatId === YOU).slice(0, 10);
}
function drawnCard(engine: Engine, index: number) {
  const record = draws(engine)[index];
  return record && engine.state.instances[record.instanceId];
}
function own(engine: Engine) { return engine.project(YOU); }
function option(engine: Engine, predicate: (id: string) => boolean) {
  return own(engine).legalActions.find(action => predicate(action.id));
}
function choose(engine: Engine, id?: string) {
  const pending = engine.state.pending;
  if (!pending) throw new Error("The tutorial has no pending decision.");
  const decision = engine.project(pending.chooserSeat).pending!.decision!;
  const fallback = decision.options.find(o => ["pass", "decline", "none", "abstain"].includes(o.id));
  const ids = id ? [id] : fallback ? [fallback.id] : decision.options.slice(0, decision.min).map(o => o.id);
  const result = engine.apply(pending.chooserSeat, { matchId: engine.state.matchId, commandId: `tutorial-${engine.state.version}-${engine.state.tutorial!.revision}`,
    expectedVersion: engine.project(pending.chooserSeat).version, kind: "submitChoice", args: { decisionId: decision.decisionId, optionIds: ids } });
  if (!result.ok) throw new Error(result.error?.message ?? "The tutorial action was rejected.");
}
/** Stop at the next teachable boundary; never cross an unexplained player draw. */
function advanceUntil(engine: Engine, stop: () => boolean) {
  for (let guard = 0; guard < 150; guard++) {
    if (draws(engine).length > engine.state.tutorial!.explainedDraws || stop()) return;
    if (engine.state.status !== "playing") throw new Error("The training match ended before this lesson.");
    choose(engine);
  }
  throw new Error("The tutorial could not reach its next decision.");
}
function ownAction(engine: Engine) { const p = own(engine).pending; return p?.youAreChooser && p.decision?.kind === "action"; }
function cardRef(engine: Engine, definitionId: string) {
  return [...own(engine).hand, ...own(engine).cards].find(c => c.definitionId === definitionId)?.viewRef;
}

export function tutorialView(engine: Engine): TutorialView | undefined {
  const state = engine.state.tutorial;
  if (!state) return undefined;
  const history = draws(engine);
  const types = history.map(d => catalog.get(engine.state.instances[d.instanceId].definitionId)!.primaryType);
  const base = { revision: state.revision, drawnTypes: types, explainedTypes: types.slice(0, state.explainedDraws),
    hideOpponent: ["intro", "develop", "recruit"].includes(state.stage), complete: state.stage === "complete" };
  const card = drawnCard(engine, state.explainedDraws);
  if (card) {
    const definition = catalog.get(card.definitionId)!;
    return { ...base, title: `New type ${state.explainedDraws + 1}/10: ${definition.primaryType}`, body: `You drew ${definition.name}, shown first in your hand. ${explanations[definition.primaryType]} Select “Inspect card” to read its actual text. Further draws wait until you continue.`, action: "Understood · continue", cardRef: cardRef(engine, card.definitionId) };
  }
  if (state.stage === "intro") {
    const [title, body, action] = intros[state.intro]!;
    const ids = [undefined, undefined, 731, 16, 1016, undefined];
    return { ...base, title, body, action, cardRef: ids[state.intro] ? cardRef(engine, practicePrinting(ids[state.intro]!)) : undefined };
  }
  const rating = own(engine).factions.find(f => f.seatId === YOU)!.influenceRating;
  if (state.stage === "develop") {
    const build = option(engine, id => id.startsWith("build:"));
    return { ...base, title: rating < 10 ? `Build your economy · ${rating}/10 influence` : `All ten card types · ${state.explainedDraws}/10 drawn`,
      body: rating < 10 ? "Build influence: apply 3 and rotate a ready Inner Circle character to raise your rating by 1. The new point is immediately available. Building stops at rating 10. More ready Inner Circle characters and enough influence allow several builds in one turn. Try it with Sinclair, then finish the turn. The tutorial passes unused opportunities, keeps your hand and takes only the free draw. Ready restores your influence and readies your cards. Turn order: Ready → Conflict → Action → Resolution → Draw."
        : "You reached rating 10. Building can no longer raise it; conflicts and card effects can. We will finish introducing every card type, one distinct free draw per turn. Keep these cards in hand as examples. Applying influence still spends only the current turn's budget.",
      action: build && rating < 10 ? "Build influence · apply 3" : state.explainedDraws < 10 ? "Finish turn · draw next card type" : "Recruit your first character" };
  }
  if (state.stage === "recruit") return { ...base, title: "Recruit Susan Ivanova", body: "Sponsoring brings a supporting character into play. Susan costs 4 influence; an eligible Inner Circle character must sponsor her and rotate. She enters support, not the Inner Circle. The guide uses Sinclair as sponsor and keeps your other cards for later practice.", action: "Sponsor Susan Ivanova · apply 4", cardRef: cardRef(engine, practicePrinting(1437)) };
  if (state.stage === "declare") return { ...base, title: "Beyond ten: declare a conflict", body: "Now meet the Narn opponent. This teaching opponent passes so you can see the full sequence. In a real match they may oppose, play events or negotiate. At the next Conflict round, declare Affirmation of Power. A successful result gives you and Babylon 5 influence; failure costs influence. This can grow your rating beyond the building limit.", action: option(engine, id => id.startsWith("declare:") && catalog.get(engine.state.instances[id.slice(8)]?.definitionId)?.name === "Affirmation of Power") ? "Declare Affirmation of Power" : "Continue to the Conflict round" };
  if (state.stage === "support") return { ...base, title: "Support is a separate action", body: "Declaring a conflict does not commit a character. In the Action round, rotate Sinclair to support it with his Diplomacy. Opponents can commit opposition; attacks can damage participants. Read the live strength totals and the printed outcome rather than assuming every conflict is won by declaring it.", action: "Rotate Sinclair to support" };
  if (state.stage === "resolve") return { ...base, title: "Resolve the conflict", body: "Once all factions pass, conflicts resolve in order. Support must beat opposition unless the card specifies otherwise. Printed rewards and any aftermath opportunities follow. Watch your influence rating and Babylon 5's influence after this diplomatic success.", action: "Pass and resolve · see the reward" };
  if (state.stage === "victory") return { ...base, title: `From influence to victory · ${rating} influence`, body: `Your conflict raised your rating from ${state.influenceBeforeConflict} to ${rating}, beyond the building ceiling. Rating contributes base power; agendas and other cards can add conditional power. Standard victory is checked at the end of the Draw round: reach at least 20 power and lead every other player, or lead while Babylon 5 has at least 20 influence. A tie is not a standard win. Conflicts supply rewards, deny opponents, and advance your agenda; choose those that serve your plan. Revealed Major Agendas use their own victory conditions. The Shadow War prevents standard victory. Ten influence is an economic milestone, not victory.`, action: "Finish tutorial" };
  return { ...base, title: "Ready to play", body: "You have seen all ten card types, built to ten, recruited a character and won a diplomatic conflict. Continue exploring this training table with normal legal actions, or leave and choose Practice against computer for a shuffled, active opponent.", action: "Keep exploring" };
}

export function advanceTutorial(engine: Engine, revision: number): void {
  const state = engine.state.tutorial;
  if (!state || revision !== state.revision) throw new Error("This tutorial step has already changed.");
  if (drawnCard(engine, state.explainedDraws)) {
    state.explainedDraws++;
    advanceUntil(engine, () => Boolean(ownAction(engine)));
    if (state.stage === "develop" && state.explainedDraws === 10) state.stage = "recruit";
    state.revision++; return;
  }
  if (state.stage === "intro") {
    if (++state.intro === intros.length) state.stage = "develop";
  } else if (state.stage === "develop") {
    const rating = own(engine).factions.find(f => f.seatId === YOU)!.influenceRating;
    const build = option(engine, id => id.startsWith("build:"));
    if (rating < 10 && build) choose(engine, build.id);
    else if (rating >= 10 && state.explainedDraws >= 10 && ownAction(engine)) state.stage = "recruit";
    else {
      const turn = engine.state.turn;
      advanceUntil(engine, () => Boolean(ownAction(engine)) && engine.state.turn > turn);
    }
  } else if (state.stage === "recruit") {
    const susan = Object.values(engine.state.instances).find(c => c.ownerSeat === YOU && c.zone === "hand" && c.definitionId === practicePrinting(1437))!;
    const sponsor = option(engine, id => id === `sponsor:${susan.id}`);
    if (!sponsor) throw new Error("Susan has no legal sponsor yet.");
    choose(engine, sponsor.id);
    advanceUntil(engine, () => Boolean(ownAction(engine)));
    state.stage = "declare";
  } else if (state.stage === "declare") {
    const declaration = option(engine, id => id.startsWith("declare:") && catalog.get(engine.state.instances[id.slice(8)]?.definitionId)?.name === "Affirmation of Power");
    if (!declaration) {
      if (ownAction(engine)) choose(engine, "pass");
      advanceUntil(engine, () => Boolean(option(engine, id => id.startsWith("declare:") && catalog.get(engine.state.instances[id.slice(8)]?.definitionId)?.name === "Affirmation of Power")));
    } else {
      state.influenceBeforeConflict = own(engine).factions.find(f => f.seatId === YOU)!.influenceRating;
      choose(engine, declaration.id);
      state.conflictId = engine.state.conflicts.find(c => c.initiatorSeat === YOU && c.status === "initiated")?.id;
      advanceUntil(engine, () => Boolean(ownAction(engine)));
      state.stage = "support";
    }
  } else if (state.stage === "support") {
    const ambassador = engine.state.factions.find(f => f.seatId === YOU)!.ambassadorInstanceId;
    const support = option(engine, id => id.startsWith(`support:${ambassador}:`));
    if (!support) throw new Error("Sinclair has no legal support action.");
    choose(engine, support.id); state.stage = "resolve";
  } else if (state.stage === "resolve") {
    advanceUntil(engine, () => engine.state.conflicts.some(c => c.id === state.conflictId && c.status === "resolved"));
    if (engine.state.conflicts.some(c => c.id === state.conflictId && c.status === "resolved")) state.stage = "victory";
  } else if (state.stage === "victory") {
    advanceUntil(engine, () => Boolean(own(engine).pending?.youAreChooser));
    state.stage = "complete";
  }
  state.revision++;
}

/** Tutorial projections deliberately start with a solo table; no hidden opponent UI leaks. */
export function tutorialObservation(engine: Engine, seatId: string): SeatObservation {
  const observation = engine.project(seatId);
  const view = tutorialView(engine);
  if (!view) return observation;
  const guided = !view.complete;
  return { ...observation,
    // Keep the teaching card visible even in the normal 2D renderer's bounded
    // hand row. This is a presentation order only; instance/deck order is intact.
    hand: view.cardRef ? [...observation.hand.filter(c => c.viewRef === view.cardRef), ...observation.hand.filter(c => c.viewRef !== view.cardRef)] : observation.hand,
    factions: view.hideOpponent ? observation.factions.filter(f => f.seatId === seatId) : observation.factions,
    cards: view.hideOpponent ? observation.cards.filter(c => c.controllerSeat === seatId || c.uncontrolledGlobal) : observation.cards,
    opponentHandCounts: view.hideOpponent ? {} : observation.opponentHandCounts,
    legalActions: guided ? [] : observation.legalActions,
    pending: guided && observation.pending ? { ...observation.pending, youAreChooser: false, decision: null, publicPrompt: view.title } : observation.pending,
  };
}
