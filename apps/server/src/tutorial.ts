import { catalogMap } from "@b5/card-catalog";
import type { Engine } from "@b5/engine-kernel";
import type { CardType, MatchCommand, SeatObservation } from "@b5/rules-api";
import type { TutorialArea, TutorialView } from "@b5/protocol";
import { createPracticeEngine, practicePrinting } from "./practice-decks";

const catalog = catalogMap();
const YOU = "seat-1";
const OPENING_TYPES: CardType[] = ["character", "agenda", "event"];
export const TUTORIAL_TYPES: CardType[] = ["fleet", "group", "location", "enhancement", "contingency", "conflict", "aftermath"];
// R1 v1.3b (10 March 2000), pp. 4–8, 10–15, 15–22. These are teaching
// summaries; effective printed text and the original-profile engine govern play.
const explanations: Record<CardType, string> = {
  character: "Characters supply Diplomacy, Intrigue, Psi, Military and Leadership. Your ambassador starts in the Inner Circle. Recruit other characters into support; promotion brings them into the Inner Circle.",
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
  ["An agenda gives you a plan", explanations.agenda + " A Rising Power is your opening agenda. Leave it in your hand while we learn the table.", "Meet your event"],
  ["Events have timing", explanations.event + " Keep Not Meant to Be for an eligible opposing event; there is no need to play every card immediately.", "Learn influence"],
  ["Influence: rating versus budget", "You start at influence rating 4. Available influence is your spending budget; applying influence moves it to applied influence without reducing your rating. Ready restores that budget. Each point of rating also contributes one base power. Temporary influence helps pay costs but adds no rating or power.", "Tour your board"],
] as const;
const boardTour: Array<{ area: TutorialArea; title: string; body: string }> = [
  { area: "hand", title: "Your hand", body: "These are cards only you can see. Select one to inspect its text and available actions. Holding a card does not mean you must play it now." },
  { area: "innerCircle", title: "Ambassador and Inner Circle", body: "Sinclair starts here as your ambassador. Promoted characters join this area; ready Inner Circle characters can sponsor cards and build influence." },
  { area: "support", title: "Your support area", body: "Recruited characters, fleets, groups and locations develop your faction here. It is empty for now. Enhancements and face-down contingencies stay with their hosts." },
  { area: "agenda", title: "Your agenda area", body: "Your agenda sits beside your ambassador and sets your strategy. It is empty until you sponsor A Rising Power from your hand." },
  { area: "aftermath", title: "Lasting aftermaths", body: "This space holds aftermath cards that remain in play. Some instead attach to another card; follow their text. You will learn aftermath timing after a conflict." },
  { area: "deck", title: "Your draw deck", body: "This face-down pile holds your remaining cards. Its count shows how many are left. You must take a free draw each Draw round. If your deck is empty when you must draw, discard an Inner Circle character other than your ambassador instead. If you have no eligible character left, you lose the game. Your discard pile does not automatically reshuffle into your deck. Tutorial draws are arranged; ordinary matches shuffle." },
  { area: "discard", title: "Your discard pile", body: "Used or discarded cards go here. It starts empty. Select the pile to browse its public contents when it contains cards." },
  { area: "conflicts", title: "The shared conflict area", body: "The center holds active conflicts and their supporting and opposing participants. It is empty until someone declares a conflict. Select a conflict to inspect its details." },
  { area: "sharedInfluence", title: "Shared influence tracks", body: "Babylon 5, Vorlon and Shadow influence are shared table values, separate from your faction's spending budget and rating. The 3D view shows their tracks; on phones the shared values also appear in the top status display." },
  { area: "tensions", title: "Tension and unrest", body: "The tension table reads rows toward columns: a row shows that faction's tension toward the column. The diagonal shows unrest. In the 3D phone layout, open More to see this table." },
  { area: "opponent", title: "Your opponent's side", body: "Your opponent will appear across the table later, with their own Inner Circle, support, agenda, deck and discard. Their hand stays hidden; you see card backs and counts." },
  { area: "resources", title: "Faction resources", body: "This display shows each faction's influence and power. Available influence is your spending budget; rating contributes base power. These belong to each faction, unlike the shared influence tracks." },
  { area: "controls", title: "Turn, prompts and table controls", body: "The turn and round display tells you where you are in play. Prompts and highlighted choices tell you who must act and what they can do. Table controls include graphics, the Game menu, and chat when available. In the Game menu, leave to resume later or choose Concede game to end a solo game immediately and take a loss. Minimize this guide to look around; Continue now begins your first action." },
];

export function createTutorialEngine(displayName = "Player") {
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
  engine.state.deckOrder[YOU] = [...chosen, ...order.filter(id => !used.has(id))];
  engine.state.tutorial = { revision: 0, stage: "intro", intro: 0, explainedDraws: 0 };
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
function chooseComputer(engine: Engine) {
  const pending = engine.state.pending;
  if (!pending || pending.chooserSeat === YOU) throw new Error("The player must make their own tutorial choices.");
  const decision = engine.project(pending.chooserSeat).pending!.decision!;
  const fallback = decision.options.find(o => ["pass", "decline", "none", "abstain"].includes(o.id));
  const ids = fallback ? [fallback.id] : decision.options.slice(0, decision.min).map(o => o.id);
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
  const openingTypes = state.stage === "intro" ? OPENING_TYPES.slice(0, Math.max(0, Math.min(3, state.intro - 1))) : OPENING_TYPES;
  const base = { revision: state.revision, drawnTypes: types, explainedTypes: [...openingTypes, ...types.slice(0, state.explainedDraws)],
    hideOpponent: ["intro", "sponsor-agenda", "sponsor-fleet", "develop", "recruit", "promote"].includes(state.stage), complete: state.stage === "complete" };
  const card = drawnCard(engine, state.explainedDraws);
  if (card) {
    const definition = catalog.get(card.definitionId)!;
    return { ...base, title: `New type ${base.explainedTypes.length + 1}/10: ${definition.primaryType}`, body: `You drew ${definition.name}, shown first in your hand. ${explanations[definition.primaryType]} Select “Inspect card” to read its actual text. Further draws wait until you continue.`, action: "Understood · continue", cardRef: cardRef(engine, card.definitionId) };
  }
  if (state.stage === "intro") {
    const tour = boardTour[state.intro - intros.length];
    if (tour) return { ...base, ...tour, action: state.intro === intros.length + boardTour.length - 1 ? "Continue to your first action" : "Next board area" };
    const [title, body, action] = intros[state.intro]!;
    const ids = [undefined, undefined, 731, 16, 1016, undefined];
    return { ...base, title, body, action, cardRef: ids[state.intro] ? cardRef(engine, practicePrinting(ids[state.intro]!)) : undefined };
  }
  const rating = own(engine).factions.find(f => f.seatId === YOU)!.influenceRating;
  if (state.stage === "sponsor-agenda") return { ...base, title: "Play your agenda: A Rising Power", body: "Start by putting a useful card into play. Sponsoring A Rising Power costs 0 influence, but Sinclair must rotate as its Inner Circle sponsor. A zero influence cost does not make an action free of other costs. The agenda goes beside your ambassador and stays in play. Its text provides a plan for later diplomatic conflicts; you do not need to start a conflict now.", action: "Sponsor A Rising Power · apply 0", cardRef: cardRef(engine, practicePrinting(16)) };
  if (state.stage === "sponsor-fleet") {
    const fleet = trainingCard(engine, "Picket Fleet");
    return { ...base, title: "Sponsor a fleet for defense", body: "Now put the fleet you drew into play. Picket Fleet costs 3 influence, and Sinclair rotates to sponsor it. Your influence rating stays at 4 while your available budget falls to 1. The fleet enters your support area. Its printed restriction allows participation only in conflicts targeting you, so it is a defensive investment. Developing cards gives you useful options as your economy grows.", action: "Sponsor Picket Fleet · apply 3", cardRef: cardRef(engine, fleet.definitionId) };
  }
  if (state.stage === "develop") {
    const build = option(engine, id => id.startsWith("build:"));
    const secondBuilder = susan(engine).zone === "innerCircle";
    const builder = build && catalog.get(engine.state.instances[build.id.slice(6)].definitionId)!.name;
    const building = "Each build applies 3 influence and rotates one ready Inner Circle character. Your rating rises by 1 and that new point is immediately available. Building stops at rating 10.";
    const strategy = !build ? "You have used this turn's building opportunities. Finish the turn to restore your budget and ready both Inner Circle members. Next turn, each can rotate for a separate build."
      : rating === 8 ? "You now have 8 influence and two ready Inner Circle members. Build twice this turn, once with Sinclair and once with Susan. Even if a player with only their ambassador is at 9, both can reach 10 this turn, while you also have the extra Inner Circle member. That is the tempo benefit of investing in development early."
      : `Susan is now in the Inner Circle, so building is no longer limited to Sinclair's one rotation. ${rating === 7 || rating === 9 ? "Sinclair has built; Susan can still build in this same Action round." : "Use Sinclair and Susan for separate builds this turn, paying 3 each time."}`;
    return { ...base, title: rating < 10 ? `${secondBuilder ? "Two Inner Circle builders" : "Build your economy"} · ${rating}/10 influence` : `Card types · ${base.explainedTypes.length}/10 explained`,
      body: rating < 10 ? (secondBuilder ? `${strategy} ${building}` : `You have put an agenda and a fleet into play. Now build influence with Sinclair. ${building} Reaching 10 influence is often the best first goal before pursuing conflicts: a larger budget makes your faction more capable each turn. You can still sponsor useful cards along the way. This is a strategic guideline; the right card or opportunity can justify an earlier conflict. Ready restores your budget and readies cards. Turn order: Ready → Conflict → Action → Resolution → Draw.`)
        : "You reached rating 10 with Susan already in the Inner Circle. Building can no longer raise your rating; conflicts and card effects can. We will finish the remaining new card types. Character, agenda and event were covered by your opening cards, so no extra draws are needed to teach them again.",
      action: build && rating < 10 ? `Build with ${builder === "Susan Ivanova" ? "Susan" : "Sinclair"} · apply 3` : state.explainedDraws < TUTORIAL_TYPES.length ? "Finish turn · draw next card type" : "Continue to conflicts" };
  }
  if (state.stage === "recruit") return { ...base, title: "Invest early: recruit Susan", body: "You have reached 6 influence. Instead of building every turn until 10, invest in another character now. Sponsoring Susan costs 4 influence and rotates Sinclair. She enters support; she cannot build influence there. Next we will promote her into the Inner Circle. Spending on development slows your rating briefly but creates more useful actions on later turns.", action: "Sponsor Susan Ivanova · apply 4", cardRef: cardRef(engine, practicePrinting(1437)) };
  if (state.stage === "promote") {
    const promote = option(engine, id => id === `promote:${susan(engine).id}`);
    return { ...base, title: "Promote Susan to the Inner Circle", body: promote
      ? "Promotion is separate from recruitment. Apply Susan's printed cost of 4 plus 1 for Sinclair, the existing Inner Circle member: 5 influence. Sinclair rotates to promote her. Susan stays ready, but your remaining 1 influence cannot pay for a build. After Ready restores your budget and readies Sinclair, both characters can build."
      : "Susan is in support. Her promotion costs 5: her printed 4 plus 1 for the current Inner Circle member. You spent 4 on recruitment and have only 2 influence available, so finish the turn first. Ready restores your budget and readies Sinclair, who can then rotate to promote her.",
      action: promote ? "Promote Susan · apply 5" : "Finish turn · restore influence", cardRef: cardRef(engine, practicePrinting(1437)) };
  }
  if (state.stage === "declare") return { ...base, title: "Beyond ten: declare a conflict", body: "You developed an agenda, a fleet and a second Inner Circle member while working toward 10 influence. That is often a strong first goal before pursuing conflicts, rather than a rule requiring you to wait. Now meet the Narn teaching opponent, who passes for this example. In real play they may oppose, play events or negotiate. Declare Affirmation of Power in the Conflict round. Success gives you and Babylon 5 influence; failure costs influence. Conflicts can grow your rating beyond the building limit.", action: option(engine, id => id.startsWith("declare:") && catalog.get(engine.state.instances[id.slice(8)]?.definitionId)?.name === "Affirmation of Power") ? "Declare Affirmation of Power" : "Continue to the Conflict round" };
  if (state.stage === "support") return { ...base, title: "Support is a separate action", body: "Declaring a conflict does not commit a character. In the Action round, rotate Sinclair to support it with his Diplomacy. Opponents can commit opposition; attacks can damage participants. Read the live strength totals and the printed outcome rather than assuming every conflict is won by declaring it.", action: "Rotate Sinclair to support" };
  if (state.stage === "resolve") return { ...base, title: "Resolve the conflict", body: "Once all factions pass, conflicts resolve in order. Support must beat opposition unless the card specifies otherwise. Printed rewards and any aftermath opportunities follow. Watch your influence rating and Babylon 5's influence after this diplomatic success.", action: "Pass and resolve · see the reward" };
  if (state.stage === "victory") return { ...base, title: `From influence to victory · ${rating} influence`, body: `Your conflict raised your rating from ${state.influenceBeforeConflict} to ${rating}, beyond the building ceiling. Rating contributes base power; agendas and other cards can add conditional power. Standard victory is checked at the end of the Draw round: reach at least 20 power and lead every other player, or lead while Babylon 5 has at least 20 influence. A tie is not a standard win. Conflicts supply rewards, deny opponents, and advance your agenda; choose those that serve your plan. Revealed Major Agendas use their own victory conditions. The Shadow War prevents standard victory. Ten influence is an economic milestone, not victory.`, action: "Finish tutorial" };
  return { ...base, title: "Ready to play", body: "You have seen all ten card types, sponsored an agenda and a fleet, recruited and promoted Susan, built twice in one turn and won a diplomatic conflict. Continue exploring this training table with normal legal actions, or leave and choose Practice against computer for a shuffled, active opponent.", action: "Keep exploring" };
}

interface TutorialChoice {
  ids: string[];
  cardRef?: string;
  instruction: string;
  title?: string;
  body?: string;
}

function readingLesson(engine: Engine): boolean {
  const stage = engine.state.tutorial!.stage;
  return stage === "intro" || stage === "victory" || stage === "complete" || Boolean(drawnCard(engine, engine.state.tutorial!.explainedDraws));
}

/** One permitted player intent, derived from the current authoritative decision. */
function tutorialChoice(engine: Engine): TutorialChoice | undefined {
  if (!engine.state.tutorial || readingLesson(engine)) return;
  const observation = own(engine), decision = observation.pending?.decision;
  if (!observation.pending?.youAreChooser || !decision) return;
  const stage = engine.state.tutorial.stage;
  const find = (predicate: (id: string) => boolean) => decision.options.find(o => predicate(o.id));
  let action: typeof decision.options[number] | undefined;
  if (decision.kind === "action") {
    if (stage === "sponsor-agenda") action = find(id => id === `sponsor:${trainingCard(engine, "A Rising Power").id}`);
    if (stage === "sponsor-fleet") action = find(id => id === `sponsor:${trainingCard(engine, "Picket Fleet").id}`);
    if (stage === "develop") action = find(id => id.startsWith("build:"));
    if (stage === "recruit") action = find(id => id === `sponsor:${susan(engine).id}`);
    if (stage === "promote") action = find(id => id === `promote:${susan(engine).id}`);
    if (stage === "support") action = find(id => id.startsWith(`support:${engine.state.factions[0].ambassadorInstanceId}:`));
  }
  if (decision.kind === "declare" && stage === "declare") action = find(id => id.startsWith("declare:") &&
    catalog.get(engine.state.instances[id.slice(8)]?.definitionId)?.name === "Affirmation of Power");
  if (action) {
    const ref = action.id.split(":")[1];
    const card = engine.state.instances[ref], name = catalog.get(card.definitionId)!.name;
    const label = action.label.split(". ")[0].replace(/\.$/, "");
    return { ids: [action.id], cardRef: ref, instruction: `Click the highlighted ${name} card, then choose “${label}” in its card actions to progress.` };
  }
  if (decision.kind === "sponsor-pick") {
    const sponsor = find(id => id === engine.state.factions[0].ambassadorInstanceId) ?? decision.options[0];
    if (sponsor) return { ids: [sponsor.id], cardRef: sponsor.id, title: "Choose the sponsor", body: "The card action is waiting for its sponsor. Complete this choice on the table to pay the cost and rotate that Inner Circle character.", instruction: `Click the highlighted ${catalog.get(engine.state.instances[sponsor.id]?.definitionId)?.name ?? sponsor.label} to complete sponsorship.` };
  }
  const safe = find(id => ["pass", "decline", "none", "abstain", "done"].includes(id)) ?? (decision.min > 0 ? decision.options[0] : undefined);
  if (!safe && decision.min > 0) throw new Error("The tutorial has no permitted player choice at this decision.");
  const label = safe?.label ?? "Confirm 0 selections";
  const instruction = `Choose “${label}” using the normal table controls to progress. Minimize the guide if it covers a control.`;
  if (decision.kind === "declare") return { ids: [safe!.id], instruction, title: "Decline a conflict for now", body: "This is the Conflict round. For now, keep developing your faction toward ten influence. Decline this opportunity yourself; later you will declare a conflict from its card." };
  if (decision.kind === "action" && stage === "declare") return { ids: [safe!.id], instruction,
    title: "Ten influence: meet your opponent",
    body: "The Narn teaching opponent has arrived. You have reached the building limit of 10 influence; the tutorial continues with a conflict that can take you beyond it. Your builders are rotated, and conflicts are declared in the next Conflict round. Choose Pass now, keep your hand, then decline extra purchases. Next turn, open Affirmation of Power to declare it." };
  if (decision.kind === "action") return { ids: [safe!.id], instruction, title: stage === "resolve" ? "Pass to resolve the conflict" : "Finish your actions", body: stage === "resolve" ? "Sinclair has committed his support. Choose Pass to let the conflict proceed toward resolution once all factions pass." : "The lesson's next card action needs a new turn or restored resources. Choose Pass yourself. Ready will restore applied influence and ready eligible cards." };
  if (decision.kind === "response") return { ids: safe ? [safe.id] : [], instruction, title: "Finish the reaction opportunity", body: `After an action, the rules may offer a reaction opportunity. For this lesson, choose “${label}” so the action can finish. Other card responses are disabled while you learn this sequence.` };
  if (decision.kind === "discard") return { ids: safe ? [safe.id] : [], instruction, title: "Keep your hand", body: "In the Draw round you may discard cards before drawing. Keep all your cards for the lesson by choosing the indicated option. Your free draw follows this choice." };
  if (decision.kind === "buy") return { ids: safe ? [safe.id] : [], instruction, title: "Take only the free draw", body: "After the free draw you may buy extra cards for 3 influence each. For this lesson, decline extra purchases so the remaining new types arrive one at a time." };
  return { ids: safe ? [safe.id] : [], instruction, title: "Complete the turn's choice", body: `The table is asking: ${decision.prompt} For this lesson, keep your hand and take only the free draw; use the indicated control to continue.` };
}

/** Advance only computer decisions; player choices, including passes, always stop here. */
export function settleTutorial(engine: Engine): void {
  const state = engine.state.tutorial;
  if (!state) return;
  for (let guard = 0; guard < 150; guard++) {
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
    if (state.stage === "resolve" && taught?.status === "resolved") state.stage = "victory";
    if ((state.stage !== "complete" && readingLesson(engine)) || !engine.state.pending || engine.state.pending.chooserSeat === YOU) return;
    chooseComputer(engine);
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
  if (drawnCard(engine, state.explainedDraws)) state.explainedDraws++;
  else if (state.stage === "intro") {
    if (++state.intro === intros.length + boardTour.length) state.stage = "sponsor-agenda";
  } else if (state.stage === "victory") state.stage = "complete";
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
  if (result.ok) { engine.state.tutorial!.revision++; settleTutorial(engine); }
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
