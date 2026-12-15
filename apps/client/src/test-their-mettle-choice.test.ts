import { expect, it } from "vitest";
import { createPracticeEngine } from "../../../tools/server-data/practice-decks";
import { injectCard } from "../../../packages/rules-fixtures/src/power-basis-card-fixtures";
import { must, play } from "../../../packages/rules-fixtures/src/helpers";
import { legalCardActions } from "./card-actions";
import { optionViewRef } from "./choice-targeting";
import { MatchSession } from "./match-session";

for (const military of [false, true]) for (const role of ["support", "oppose"] as const) {
  it(`Londo in Growth in Chaos can ${role} Narn Diplomacy's Test Their Mettle through the client, Military=${military}`, async () => {
    const { engine } = createPracticeEngine("centauri-shadows", "narn-home-peace");
    const centauri = engine.state.factions[0], narn = engine.state.factions[1];
    const catalog = engine["deps"].catalog;
    const londo = engine.state.instances[centauri.ambassadorInstanceId!];
    expect(londo.definitionId).toBe("owner:820");
    injectCard(engine, centauri.seatId, catalog.get("owner:608")!, "agenda");
    londo.marks.shadow = 1;
    const source = injectCard(engine, narn.seatId, catalog.get("owner:1473")!, "hand");
    engine.state.preferences[centauri.seatId] = { autoDeclineOptional: false };
    engine.state.phase = "conflict";
    for (const faction of engine.state.factions) faction.conflictDeclared = false;
    engine.state.cursor = engine["turnOrder"]().indexOf(narn.seatId);
    engine["promptConflict"]();
    expect(engine.state.pending?.chooserSeat).toBe(narn.seatId);
    expect(engine.state.pending?.options.map(o => o.id)).toContain(`declare:${source.id}`);
    must(play(engine, narn.seatId, `declare:${source.id}`));
    while (engine.state.pending?.resume.flow === "declare") must(play(engine, engine.state.pending.chooserSeat, "decline"));
    expect(engine.state.pending?.resume.flow).toBe("conflict-declaration-tension");
    must(play(engine, centauri.seatId, military ? "military" : "decline"));
    const conflict = engine.state.conflicts.find(c => c.cardInstanceId === source.id)!;
    engine.state.cursor = engine["turnOrder"]().indexOf(centauri.seatId);
    engine["promptAction"](false);
    const observation = engine.project(centauri.seatId);
    const id = `${role}:${londo.id}:${conflict.id}`;
    const action = legalCardActions(observation, londo.id).find(action => action.id === id);
    expect(action?.label).toContain("Test Their Mettle");
    expect(optionViewRef(id)).toBe(londo.id);
    const session = new MatchSession();
    session.lobby = { matchId: engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = observation;
    session["send"] = message => {
      if (message.type !== "submitCommand") throw new Error("Expected command");
      must(engine.apply(centauri.seatId, message.command));
      session.observation = engine.project(centauri.seatId);
    };
    await session.chooseLegalAction(id);
    expect(conflict.commitments).toContainEqual(expect.objectContaining({ instanceId: londo.id, role, sourceAbility: "diplomacy" }));
  });
}
