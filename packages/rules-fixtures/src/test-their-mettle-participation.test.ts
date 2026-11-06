import { expect, it } from "vitest";
import { startAction, HUMAN, NARN, must, play } from "./helpers";
import { injectCard } from "./power-basis-card-fixtures";

// owner:1473: Diplomacy remains available whether or not the target allows Military.
for (const londo of [false, true]) for (const military of [false, true]) for (const role of ["support", "oppose"] as const) {
  it(`two-player Test Their Mettle permits ${londo ? "Londo with Growth in Chaos" : "a diplomat"} to ${role}, Military allowed=${military}`, () => {
    const engine = startAction(), catalog = engine["deps"].catalog;
    const actor = londo ? NARN : role === "support" ? HUMAN : NARN;
    if (londo) {
      engine.state.factions.find(f => f.seatId === HUMAN)!.race = "Narn";
      engine.state.factions.find(f => f.seatId === NARN)!.race = "Centauri";
    }
    const character = injectCard(engine, actor, catalog.get(londo ? "owner:820" : actor === HUMAN ? "fixture.human.diplomat" : "fixture.narn.diplomat")!, londo ? "innerCircle" : "support");
    if (londo) {
      const seat = engine.state.factions.find(f => f.seatId === actor)!;
      engine["removeInstance"](engine.state.instances[seat.ambassadorInstanceId!], "removed");
      seat.ambassadorInstanceId = character.id;
      injectCard(engine, actor, catalog.get("owner:608")!, "agenda");
      character.marks.shadow = 1;
    }
    const source = injectCard(engine, HUMAN, catalog.get("owner:1473")!, "hand");
    engine.state.phase = "conflict";
    engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
    engine.state.factions.find(f => f.seatId === HUMAN)!.conflictDeclared = false;
    engine.state.preferences[NARN] = { autoDeclineOptional: false };
    engine["promptConflict"]();
    must(play(engine, HUMAN, `declare:${source.id}`));
    if (engine.state.pending?.resume.flow === "faction-conflict-target") must(play(engine, HUMAN, `faction-target:${NARN}`));
    if (engine.state.pending?.resume.flow === "conflict") must(play(engine, NARN, "decline"));
    must(play(engine, NARN, military ? "military" : "decline"));
    const conflict = engine.state.conflicts.find(c => c.cardInstanceId === source.id)!;
    engine.state.cursor = engine["turnOrder"]().indexOf(actor);
    engine["promptAction"](false);
    const id = `${role}:${character.id}:${conflict.id}`;
    expect(engine.project(actor).legalActions.some(o => o.id === id)).toBe(true);
    must(play(engine, actor, id));
    expect(conflict.commitments).toContainEqual(expect.objectContaining({ instanceId: character.id, role, sourceAbility: "diplomacy" }));
  });
}
