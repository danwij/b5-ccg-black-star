import { catalogMap } from "@b5/card-catalog";
import { describe, expect, it } from "vitest";
import { createComputerSmokeMatch, playablePrinting, runComputerSmoke } from "./computer-player-smoke";

describe("curated computer-player smoke setup", () => {
  it.each([false, true])("opens Drakh as Centauri without pre-conversion, reversed=%s", reverseSeats => {
    const engine = createComputerSmokeMatch(227, {opponentDeckId:"drakh-pawns", reverseSeats});
    const seat = engine.state.factions.find(f => f.seatId === "narn")!;
    expect(seat.race).toBe("Centauri");
    expect(seat.drakh).toBeFalsy();
    expect(seat.designations).not.toContain("drakh");
    expect(engine.state.instances[seat.ambassadorInstanceId!].definitionId).toBe("owner:820");
    expect(engine.project("narn").hand.some(card => card.definitionId === "owner:286")).toBe(true);
    expect(Object.values(engine.state.instances).filter(card => card.ownerSeat === "narn")).toHaveLength(60);
  });

  it.each([false, true])("uses the starting Neroon printing for Minbari Home, reversed=%s", reverseSeats => {
    const engine = createComputerSmokeMatch(109, { opponentDeckId: "minbari-home-warriors", reverseSeats });
    const faction = engine.state.factions.find(f => f.seatId === "narn")!;
    expect(engine.state.instances[faction.ambassadorInstanceId!].definitionId).toBe("owner:982");
    expect(faction.homeFaction).toBe(true);
    expect(faction.race).toBe("Minbari");
    expect(Object.values(engine.state.instances).filter(card => card.ownerSeat === "narn")).toHaveLength(60);
    const catalog = catalogMap();
    expect(catalog.get("owner:982")!.startingAmbassador).toBe(true);
    for (const id of ["owner:983", "owner:67", "owner:1344"]) expect(catalog.get(id)!.startingAmbassador).toBe(false);
    expect(catalog.get("owner:983")!.printedCost).toBe(8);
    expect(catalog.get("owner:67")!.behaviorRefsByRuleset["published-original-v1"]).toBe("character.alyt-neroon");
    expect(catalog.get("owner:1344")!.behaviorRefsByRuleset["published-original-v1"]).toBe("character.shai-alyt-neroon");
  });

  it.each([false,true])("uses only the starting Lord Refa printing for Centauri Home, reversed=%s",reverseSeats=>{
    const engine=createComputerSmokeMatch(83,{opponentDeckId:"centauri-home-intrigue",reverseSeats});
    const faction=engine.state.factions.find(f=>f.seatId==="narn")!;
    expect(engine.state.instances[faction.ambassadorInstanceId!].definitionId).toBe("owner:826");
    expect(faction.homeFaction).toBe(true);
    const catalog=catalogMap();
    expect(catalog.get("owner:826")!.startingAmbassador).toBe(true);
    for(const id of ["owner:827","owner:1134","owner:450"])expect(catalog.get(id)!.startingAmbassador).toBe(false);
    expect(catalog.get("owner:827")!.printedCost).toBe(8);
    expect(catalog.get("owner:1134")!.behaviorRefsByRuleset["published-original-v1"]).toBe("character.prime-minister-refa");
    expect(catalog.get("owner:450")!.behaviorRefsByRuleset["published-original-v1"]).toBe("character.emperor-refa");
  });

  it.each([false, true])("loads the complete Minbari fleet deck with reversed seats=%s", reverseSeats => {
    const engine = createComputerSmokeMatch(43, { opponentDeckId: "minbari-fleets", reverseSeats });
    expect(engine.state.configFrozen).toBe(true);
    expect(engine.state.factions.find(faction => faction.seatId === "narn")?.race).toBe("Minbari");
    expect(Object.values(engine.state.instances).filter(card => card.ownerSeat === "narn")).toHaveLength(60);
    expect(engine.state.factions.map(faction => faction.seatId)).toEqual(reverseSeats ? ["narn", "human"] : ["human", "narn"]);
    expect(engine.project("narn").pending).not.toBeNull();
  });

  it.each([false, true])("loads the Coalition secondary ambassador into its private opening hand, reversed=%s", reverseSeats => {
    const engine = createComputerSmokeMatch(59, { opponentDeckId: "non-aligned-coalition", reverseSeats });
    const view = engine.project("narn");
    expect(engine.state.configFrozen).toBe(true);
    expect(Object.values(engine.state.instances).filter(card => card.ownerSeat === "narn")).toHaveLength(60);
    expect(view.hand.map(card => card.definitionId)).toEqual(expect.arrayContaining([playablePrinting("owner:796"), playablePrinting("owner:496"), playablePrinting("owner:557"), playablePrinting("owner:1016")]));
    expect(view.hand).toHaveLength(4);
    const ambassador = Object.values(engine.state.instances).find(card => card.ownerSeat === "narn" && card.definitionId === playablePrinting("owner:746"));
    expect(ambassador?.zone).toBe("innerCircle");
    const rivalView = engine.project("human");
    expect([...rivalView.hand, ...rivalView.cards].some(card => card.definitionId === playablePrinting("owner:796"))).toBe(false);
    expect(engine.state.factions.map(faction => faction.seatId)).toEqual(reverseSeats ? ["narn", "human"] : ["human", "narn"]);
  });

  it("loads Narn Home Peace with its Home Faction designation", () => {
    const engine = createComputerSmokeMatch(61, { opponentDeckId: "narn-home-peace" });
    expect(engine.state.configFrozen).toBe(true);
    expect(engine.state.factions.find(faction => faction.seatId === "narn")?.homeFaction).toBe(true);
    expect(Object.values(engine.state.instances).find(card => card.ownerSeat === "narn" && card.definitionId === playablePrinting("owner:959"))?.zone).toBe("innerCircle");
  });

  it("rejects unknown policies before starting a match", async () => {
    await expect(runComputerSmoke(7, 24, "heuristic", "typo")).rejects.toThrow("Policy must be");
    await expect(runComputerSmoke(7, 24, "typo", "heuristic")).rejects.toThrow("Policy must be");
  });

  it("loads all 60 Human cards and their prescribed opening through normal commands", () => {
    const engine = createComputerSmokeMatch();
    const view = engine.project("human");
    expect(engine.state.configFrozen).toBe(true);
    expect(Object.values(engine.state.instances).filter(card => card.ownerSeat === "human")).toHaveLength(60);
    expect(view.hand.map(card => card.definitionId)).toEqual(expect.arrayContaining(["owner:1437", "owner:16", "published.not-meant-to-be"]));
    expect(playablePrinting("owner:1016")).toBe("published.not-meant-to-be");
    expect(() => playablePrinting("missing-printing")).toThrow("Unsupported");
  });

  it("does not offer reversal when no event can be reversed", () => {
    const engine = createComputerSmokeMatch();
    const reversal = engine.project("human").hand.find(card => card.definitionId === "published.not-meant-to-be")!;
    expect(engine["actionOptions"]("human").map(option => option.id)).not.toContain(`play:${reversal.viewRef}`);
  });

  it("reports bounded progress instead of claiming a completed match", async () => {
    const result = await runComputerSmoke(7, 30);
    expect(result.reason).toBe("decision-limit");
    expect(result.decisions).toBe(30);
    expect(result.turn).toBeGreaterThan(1);
    expect(result.decisionKinds).toHaveProperty("discard");
  });

  it("offers Alliance only when its faction-target requirements can be met", () => {
    const engine = createComputerSmokeMatch();
    const alliance = Object.values(engine.state.instances).find(card => card.ownerSeat === "human" && card.definitionId === "owner:64")!;
    alliance.zone = "hand";
    engine.state.phase = "conflict";
    engine.state.factions.find(faction => faction.seatId === "human")!.conflictDeclared = false;
    engine.state.cursor = engine["turnOrder"]().indexOf("human");
    for (const key of Object.keys(engine.state.tensions)) engine.state.tensions[key] = 2;
    engine["promptConflict"]();
    expect(engine.project("human").pending?.decision?.options.map(option => option.id)).not.toContain(`declare:${alliance.id}`);
    for (const key of Object.keys(engine.state.tensions)) engine.state.tensions[key] = 1;
    engine["promptConflict"]();
    expect(engine.project("human").pending?.decision?.options.map(option => option.id)).toContain(`declare:${alliance.id}`);
  });
});
