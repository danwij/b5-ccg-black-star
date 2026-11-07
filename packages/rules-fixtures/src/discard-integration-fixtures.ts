import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, startAction, must, play, factionOf } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";

export function discardCleanupSetup(twoOwners = false, attachment = false) {
  const engine = startAction(), catalog = catalogMap();
  const human = [0, 1].map(() => injectCard(engine, HUMAN, catalog.get("fixture.human.diplomat")!, "support"));
  const narn = twoOwners ? [0, 1].map(() => injectCard(engine, NARN, catalog.get("fixture.narn.diplomat") ?? catalog.get("fixture.human.diplomat")!, "support")) : [];
  for (const card of [...human, ...narn]) card.neutralized = true;
  const attached = attachment ? injectCard(engine, NARN, catalog.get("owner:94")!, "support") : undefined;
  if (attached) attached.attachedTo = human[0].id;
  // Original ownership, rather than the current controller, determines the discard pile.
  if (twoOwners) narn[0].controllerSeat = HUMAN;
  factionOf(engine, HUMAN).influenceRating = 10;
  factionOf(engine, NARN).influenceRating = 10;
  return { engine, human, narn, attached };
}

export function reachDiscardCleanup(s: ReturnType<typeof discardCleanupSetup>) {
  must(chooseAction(s.engine, HUMAN, "pass"));
  must(chooseAction(s.engine, NARN, "pass"));
}

/** Explicit fixture policy: choose the remaining options in reverse order, through commands. */
export function finishDiscardChoices(engine: ReturnType<typeof startAction>) {
  let guard = 0;
  while (engine.state.pending?.resume.flow === "discard-command-order") {
    if (++guard > 100) throw new Error("Discard ordering did not settle.");
    const pending = engine.state.pending;
    must(play(engine, pending.chooserSeat, pending.options[pending.options.length - 1].id));
  }
}

export function discardEventSetup() {
  const engine = startAction(), definition = [...catalogMap().values()].find(card =>
    card.behaviorRefsByRuleset["published-original-v1"] === "event.who-do-you-serve")!;
  factionOf(engine, HUMAN).influenceRating = 50;
  engine.state.shadowInfluence = 1; engine.state.vorlonInfluence = 2; engine.state.shadowWar = true;
  const event = injectCard(engine, HUMAN, definition, "hand");
  const top = engine.state.deckOrder[HUMAN].slice(0, 3);
  must(chooseAction(engine, HUMAN, `play:${event.id}`));
  return { engine, event, top };
}

export { HUMAN, NARN, must, play };
