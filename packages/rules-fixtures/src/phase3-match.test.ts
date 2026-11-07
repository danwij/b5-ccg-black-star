import {injectCard} from "./card-matrix/inject";
import { describe, expect, it } from "vitest";
import { starterDeck } from "@b5/card-catalog";
import type { FactionSetup } from "@b5/rules-api";
import {
  HUMAN,
  LEAGUE,
  NARN,
  answerUntil,
  cards,
  command,
  factionOf,
  must,
  newPhase3Engine,
  play,
} from "./helpers";

/**
 * Representative Phase-3 multiplayer politics match:
 * Human (Home Faction) / Narn / League exercise a tied council vote with League
 * tie-break, then finish by automatic power victory — no manual adjudication.
 */
describe("Phase 3 multiplayer politics exit", () => {
  it("three seats exercise League vote and finish by power victory", () => {
    const setups: FactionSetup[] = [
      { seatId: HUMAN, race: "Human", factionId: "human-faction", designations: ["home-faction"], displayName: "Human" },
      { seatId: NARN, race: "Narn", factionId: "narn-faction", designations: [], displayName: "Narn" },
      { seatId: LEAGUE, race: "Non-Aligned", factionId: "na-faction", designations: [], displayName: "League" },
    ];
    const engine = newPhase3Engine(setups);
    expect(factionOf(engine, HUMAN).homeFaction).toBe(true);

    for (const seat of [HUMAN, NARN, LEAGUE]) {
      const race = factionOf(engine, seat).race;
      must(command(engine, seat, "acknowledge"));
      must(command(engine, seat, "submitDeck", { deck: starterDeck(race) }));
    }

    choose(engine, HUMAN, "fixture.event.vote", "fixture.human.diplomat", "fixture.human.cruiser");
    choose(engine, NARN, "fixture.event.gain-one", "fixture.narn.diplomat", "fixture.narn.cruiser");
    choose(engine, LEAGUE, "fixture.event.gain-one", "fixture.na.vree", "fixture.na.cruiser", "fixture.na.vree");

    for (const seat of [HUMAN, NARN, LEAGUE]) must(command(engine, seat, "setPreference", { autoDeclineOptional: true }));
    while (engine.state.phase === "conflict" && engine.state.pending?.options.some((option) => option.id === "decline")) {
      must(play(engine, engine.state.pending.chooserSeat, "decline"));
    }

    // R1 p29: a Home Faction has no council vote without its explicit agenda exception.
    // The original fixture omitted this permission while expecting a Human ballot.
    injectCard(engine,HUMAN,engine["deps"].catalog.get("owner:1479")!,"agenda");
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.vote", "hand")[0].id}`));
    must(play(engine, HUMAN, "yes"));
    must(play(engine, NARN, "no"));
    expect(engine.state.pending?.prompt.toLowerCase()).toContain("league");
    must(play(engine, LEAGUE, "yes"));
    expect(engine.state.events.some((event) => event.summary.includes("passes"))).toBe(true);

    factionOf(engine, HUMAN).influenceRating = 21;
    factionOf(engine, NARN).influenceRating = 4;
    factionOf(engine, LEAGUE).influenceRating = 4;
    answerUntil(engine, () => engine.state.status === "finished" || engine.state.turn > 6);
    expect(engine.state.status).toBe("finished");
    expect(engine.state.winners.some((winner) => winner.seatId === HUMAN)).toBe(true);
  });
});

function choose(
  engine: ReturnType<typeof newPhase3Engine>,
  seat: string,
  thirdId: string,
  characterId: string,
  fleetId: string,
  secondaryAmbassadorId?: string,
): void {
  const race = factionOf(engine, seat).race;
  const ambassadorId =
    race === "Non-Aligned" ? "fixture.na.drazi" : `fixture.${race.toLowerCase()}.ambassador`;
  const ambassador = cards(engine.state, seat, ambassadorId)[0];
  const character = cards(engine.state, seat, characterId)[0];
  const fleet = cards(engine.state, seat, fleetId)[0];
  const third = cards(engine.state, seat, thirdId)[0];
  if (!ambassador || !character || !fleet || !third) {
    throw new Error(`Opening missing for ${seat}: ${[ambassadorId, characterId, fleetId, thirdId].join(",")}`);
  }
  const secondary = secondaryAmbassadorId
    ? cards(engine.state, seat, secondaryAmbassadorId).find((card) => card.id !== ambassador.id)
    : undefined;
  must(
    command(engine, seat, "selectOpening", {
      ambassadorId: ambassador.id,
      otherIds: [character.id, fleet.id, third.id],
      ...(secondary ? { secondaryAmbassadorId: secondary.id } : {}),
    }),
  );
}
