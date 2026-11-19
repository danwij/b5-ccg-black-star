import {expect, it, vi} from "vitest";
import type {Engine} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import {activeAgendaPolicies, controlled, withProjectionStatCache} from "../../engine-kernel/src/stats";
import {startAction, HUMAN, NARN, factionOf} from "./helpers";
import {injectCard} from "./card-matrix/inject";

// Pre-optimization algorithm: preserve faction ordering and mutation boundaries.
function referenceReconciliation(engine: Engine): void {
    for(const seat of engine.state.factions){
      // End the read-only scope before applying this seat's rating changes.
      const {desired, retained, sponsorBonus, locations} = withProjectionStatCache(engine.state, engine["deps"].catalog, () => {
        const desired=controlled(engine.state,seat.seatId).filter(source=>engine["inPlay"](source) && engine["behavior"](source)?.character?.directInfluenceRatingBonus && !engine["hostTextBlanked"](source)).reduce((sum,source)=>sum+(engine["behavior"](source)?.character?.directInfluenceRatingBonus??0),0)+Object.values(engine.state.instances).filter(source=>engine["inPlay"](source) && !source.neutralized && engine["behavior"](source)?.enhancement?.hostControllerInfluence && !engine["hostTextBlanked"](source) && source.attachedTo && engine.state.instances[source.attachedTo]?.controllerSeat===seat.seatId && engine["inPlay"](engine.state.instances[source.attachedTo])).reduce((sum,source)=>sum+(engine["behavior"](source)?.enhancement?.hostControllerInfluence??0),0);
        const retained=Object.values(engine.state.instances).filter(source=>engine["inPlay"](source) && engine["behavior"](source)?.aftermath?.benefitSettlement==="rise" && !engine["hostTextBlanked"](source) && engine["factionEnhancementTargets"](source).includes(seat.seatId)).reduce((sum,source)=>sum+(source.aftermathInfluenceAmount??0),0);
        const sponsorBonus=Object.values(engine.state.instances).filter(c=>engine["inPlay"](c) && c.controllerSeat===seat.seatId && engine["behavior"](c)?.enhancement?.directSponsorRatingBonus && !engine["hostTextBlanked"](c)).reduce((n,c)=>n+(engine["behavior"](c)?.enhancement?.directSponsorRatingBonus??0),0);
        const locations=activeAgendaPolicies(engine.state,seat.seatId,engine["deps"].catalog).reduce((n,e)=>n+(e.directRatingPerOwnRaceLocation??0),0)*controlled(engine.state,seat.seatId).filter(c=>engine["inPlay"](c) && engine["def"](c).primaryType==="location" && engine["race"](c)===seat.race).length;
        return {desired, retained, sponsorBonus, locations};
      });
      const delta=desired+retained+sponsorBonus+locations-(seat.directRatingBonusApplied??0);
      if(delta){seat.influenceRating=Math.max(3,seat.influenceRating+delta);seat.appliedInfluence=Math.min(seat.appliedInfluence,seat.influenceRating);}
      seat.directRatingBonusApplied=desired+retained+sponsorBonus+locations;
    }
  }


function setup() {
  const engine = startAction(), catalog = engine["deps"].catalog;
  for (const seat of engine.state.factions) { seat.influenceRating = 20; seat.appliedInfluence = 0; }
  const def = (id: string) => [...catalog.values()].find(d => d.behaviorRefsByRuleset[engine.state.manifest.rulesetId] === id)!;
  const character = injectCard(engine, HUMAN, def("character.khamak"), "support");
  const host = engine.state.instances[factionOf(engine, HUMAN).ambassadorInstanceId!];
  const eye = injectCard(engine, NARN, def("enhancement.the-eye"), "support"); eye.attachedTo = host.id;
  const commerce = injectCard(engine, NARN, def("enhancement.commerce-raiding"), "support");
  const riseDef = [...catalog.values()].find(d => getBehavior(d.behaviorRefsByRuleset[engine.state.manifest.rulesetId])?.aftermath?.benefitSettlement === "rise")!;
  const rise = injectCard(engine, HUMAN, riseDef, "support"); rise.enhancedFactionSeat = HUMAN; rise.aftermathInfluenceAmount = 2;
  const agenda = injectCard(engine, HUMAN, def("agenda.defense-in-depth"), "agenda");
  const location = injectCard(engine, HUMAN, catalog.get("fixture.human.outpost")!, "support");
  return {engine, character, host, eye, commerce, rise, agenda, location};
}

it.each(["unchanged", "blanked", "neutralized", "transferred", "departed", "global", "floor"])("matches prior reconciliation and recipient views: %s", change => {
  const s = setup(), {engine} = s;
  if (change === "blanked") for (const card of [s.character, s.eye, s.commerce, s.rise, s.agenda]) card.suppressed = true;
  if (change === "neutralized") for (const card of [s.character, s.eye, s.commerce, s.rise, s.location]) card.neutralized = true;
  if (change === "transferred") { s.host.controllerSeat = NARN; s.location.controllerSeat = NARN; s.rise.enhancedFactionSeat = NARN; }
  if (change === "departed") { s.character.zone = "discard"; s.host.zone = "discard"; s.location.zone = "discard"; }
  if (change === "global") s.character.uncontrolledGlobal = true;
  if (change === "floor") for (const seat of engine.state.factions) { seat.influenceRating = 4; seat.appliedInfluence = 4; seat.directRatingBonusApplied = 20; }
  const before = engine.snapshot();
  referenceReconciliation(engine);
  // Independent fixture oracle: the active Defense provider sees one own Human
  // location, or zero after that location transfers/departs; no Outfoxed exists.
  if(change!=="blanked")s.agenda.omenDirectProviders=[{seat:HUMAN,generation:s.agenda.entryGeneration,raw:change==="transferred"||change==="departed"?0:1,canceled:0}];
  const expected = engine.snapshot(), views = [engine.project(HUMAN), engine.project(NARN), engine.project("spectator")];
  expect(engine.snapshot()).toEqual(expected);
  engine.restore(before); engine["reconcileDirectRating"]();
  expect(engine.snapshot()).toEqual(expected);
  expect([engine.project(HUMAN), engine.project(NARN), engine.project("spectator")]).toEqual(views);
  expect(engine.snapshot()).toEqual(expected);
  engine["reconcileDirectRating"](); expect(engine.snapshot()).toEqual(expected);
  if (change === "unchanged") {
    expect(factionOf(engine, HUMAN).directRatingBonusApplied).toBe(5);
    expect(factionOf(engine, NARN).directRatingBonusApplied).toBe(1);
  }
});

it("does not calculate location races when no location rating bonus applies", () => {
  const engine = startAction();
  injectCard(engine, HUMAN, engine["deps"].catalog.get("fixture.human.outpost")!, "support");
  const race = vi.spyOn(engine as any, "race");
  try { engine["reconcileDirectRating"](); expect(race).not.toHaveBeenCalled(); }
  finally { race.mockRestore(); }
});

it("keeps provider order and refreshes controller and entry generation between reads", () => {
  const { engine, agenda } = setup();
  const definition = engine["deps"].catalog.get(agenda.definitionId)!;
  const foreign = injectCard(engine, NARN, definition, "agenda");
  const second = injectCard(engine, HUMAN, definition, "agenda");
  const sources = (seat?: string) => engine["omenDirectValues"](seat).map(({ source }) => source.id);
  expect(sources()).toEqual([agenda.id, foreign.id, second.id]);
  expect(sources(HUMAN)).toEqual([agenda.id, second.id]);
  expect(sources(NARN)).toEqual([foreign.id]);
  engine["omenPrimeDirectProviders"]();
  agenda.faceDown = true;
  second.controllerSeat = NARN;
  second.entryGeneration++;
  expect(sources(HUMAN)).toEqual([]);
  expect(sources(NARN)).toEqual([foreign.id, second.id]);
  engine["reconcileDirectRating"]();
  expect(second.omenDirectProviders?.map(({ seat, generation }) => [seat, generation]))
    .toEqual([[HUMAN, second.entryGeneration - 1], [NARN, second.entryGeneration]]);
  foreign.suppressed = true;
  expect(sources()).toEqual([second.id]);
});
