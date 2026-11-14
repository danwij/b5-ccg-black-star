import { describe, expect, it } from "vitest";
import { Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, must, play, chooseAction, setup, peer, declaration, choose } from "./drakh-completion-five-fixtures";
import { additionalSetup, enterAdditional, declareAdditional } from "./additional-conflicts-five-fixtures";

function pawnConflict() {
  const s = setup("owner:1508"), target = peer(s, NARN, "Narn", {intrigue: 4, psi: 6});
  must(chooseAction(s.engine, HUMAN, `drakh-pawn-conflict:${s.subject.id}:${s.subject.entryGeneration}`));
  if (s.engine.state.pending?.resume.flow === "drakh-pawn-target") must(play(s.engine, HUMAN, target.id));
  const conflict = s.engine.state.conflicts.find(c => c.behaviorId === "conflict.secret-masters-pawn")!;
  const token = (seat = HUMAN) => s.engine.project(seat).conflicts.find(c => c.id === conflict.id)?.tokenCard;
  return {...s, target, conflict, token};
}

describe("generated conflict display cards", () => {
  it("fills Independence's location template from its enhanced location and retains it after departure and reload", () => {
    const s = setup("owner:689");
    const locations = [...s.catalog.values()].filter(card => card.primaryType === "location");
    const location = s.engine["makeInstance"](HUMAN, locations[0].id, "support");
    const otherDefinition = locations.find(card => card.name !== locations[0].name)!;
    const unrelated = s.engine["makeInstance"](HUMAN, otherDefinition.id, "support");
    s.subject.attachedTo = location.id;
    s.engine["applyOps"](HUMAN, s.subject, [{op: "generateConflict", conflictType: "military"}], []);
    const conflict = s.engine.state.conflicts.at(-1)!;
    conflict.targetLocationId = unrelated.id;
    const token = () => s.engine.project(HUMAN).conflicts.find(card => card.id === conflict.id)!.tokenCard!;
    expect(token().name).toBe(`Subjugate ${locations[0].name}`);
    s.subject.attachedTo = unrelated.id;
    expect(token().name).toBe(`Subjugate ${locations[0].name}`);
    s.engine["removeInstance"](s.subject, "discard");
    s.engine["removeInstance"](location, "removed");
    const restored = new Engine(s.engine.state.matchId, s.engine.state.manifest, [], 1, {catalog: s.catalog}, JSON.parse(JSON.stringify(s.engine.snapshot())));
    expect(restored.project(HUMAN).conflicts.find(card => card.id === conflict.id)!.tokenCard?.name).toBe(`Subjugate ${locations[0].name}`);
    expect(s.catalog.get(s.subject.definitionId)?.coverageByRuleset["published-original-v1"]).toBe("blocked");
  });

  it.each(["missing", "hidden"])("handles a %s enhanced location without leaking a name or displaying a template placeholder", mode => {
    const s = setup("owner:689");
    const definition = [...s.catalog.values()].find(card => card.primaryType === "location")!;
    if (mode === "hidden") {
      const location = s.engine["makeInstance"](HUMAN, definition.id, "support");
      location.faceDown = true;
      s.subject.attachedTo = location.id;
    }
    s.engine["applyOps"](HUMAN, s.subject, [{op: "generateConflict", conflictType: "military"}], []);
    const conflict = s.engine.state.conflicts.at(-1)!;
    const token = s.engine.project(NARN).conflicts.find(card => card.id === conflict.id)!.tokenCard!;
    expect(token.name).toBe("Subjugate the enhanced location");
    expect(token.name).not.toContain("{location name}");
  });

  it("uses the source definition's configured token name, including a custom name", () => {
    const s = pawnConflict();
    const definition = s.catalog.get(s.subject.definitionId)!;
    s.catalog.set(definition.id, {...definition, conflictTokenName: "Custom token name"});
    expect(s.token()?.name).toBe("Custom token name");
  });

  it("uses the approved original name for an implemented group source", () => {
    const s = setup("owner:890");
    s.engine["applyOps"](HUMAN, s.subject, [{op: "generateConflict", conflictType: "diplomacy"}], []);
    const conflict = s.engine.state.conflicts.at(-1)!;
    expect(s.engine.project(HUMAN).conflicts.find(c => c.id === conflict.id)?.tokenCard?.name).toBe("Media Circus");
  });
  it("describes an ordinary Secret Masters activation without creating a card instance", () => {
    const s = pawnConflict(), before = s.engine.snapshot();
    for (const seat of [HUMAN, NARN, "spectator"]) {
      const token = s.token(seat)!;
      expect(token).toMatchObject({name: "The Secret Masters", primaryType: "conflict", printedCost: null,
        conflictToken: {conflictId: s.conflict.id, type: "Intrigue and Psi", participationAbilities: ["intrigue", "psi"], oppositionAbilities: ["intrigue", "psi"]}});
      expect(token.text).toContain("Initiated by The Secret Masters.");
      expect(token.conflictToken?.sourceDefinitionId).toBe(s.subject.definitionId);
      expect(token.text).toContain("Support: Intrigue or Psi.");
      expect(token.text).toContain("place a Pawn token");
      expect(token.text).toContain(s.catalog.get(s.target.definitionId)!.name);
      const observation = s.engine.project(seat);
      expect(observation.conflicts.find(c => c.id === s.conflict.id)?.name).toBe("The Secret Masters");
      expect([...observation.cards, ...observation.hand].some(c => c.viewRef === token.viewRef)).toBe(false);
      expect(s.engine.state.instances[token.viewRef]).toBeUndefined();
    }
    expect(s.engine.snapshot()).toEqual(before);
    const restored = new Engine(s.engine.state.matchId, s.engine.state.manifest, [], 1, {catalog: s.catalog}, JSON.parse(JSON.stringify(before)));
    expect(restored.project(HUMAN).conflicts).toEqual(s.engine.project(HUMAN).conflicts);
  });

  it("survives source departure, recovers older snapshots, and disappears at resolution without discarding a token", () => {
    const s = pawnConflict(), tokenRef = s.token()!.viewRef;
    delete s.conflict.generatedSource;
    expect(s.token()!.text).toContain("The Secret Masters");
    s.conflict.generatedSource = s.engine["conflictSource"](s.subject);
    s.engine["removeInstance"](s.subject, "discard");
    expect(s.token()!.viewRef).toBe(tokenRef);
    s.conflict.strengthAdjustments = [{id: "token-win", sourceInstanceId: s.ambassador.id, role: "support", sideSeat: HUMAN, amount: 10}];
    s.engine.state.phase = "resolution";
    s.engine.state.resolutionQueue = [s.conflict.id];
    s.engine.state.cursor = 0;
    s.engine.state.pending = null;
    s.engine["resolveNextConflict"]();
    expect(s.conflict.status).toBe("resolved");
    expect(s.token()).toBeUndefined();
    expect(Object.values(s.engine.state.instances).some(c => c.id === tokenRef)).toBe(false);
  });

  it("also describes a character-generated conflict after its source leaves", () => {
    const s = additionalSetup();
    enterAdditional(s);
    const conflict = declareAdditional(s);
    const token = () => s.engine.project(HUMAN).conflicts.find(c => c.id === conflict.id)!.tokenCard;
    expect(token()).toMatchObject({name: "Quest for a Card", conflictToken: {participationAbilities: ["intrigue"]}});
    expect(token()!.text).toContain("draw");
    s.engine["removeInstance"](s.subject, "discard");
    expect(token()!.text).toContain("King Arthur");
    conflict.status = "canceled";
    expect(token()).toBeUndefined();
  });

  it("captures source provenance for the shared generated-conflict operation", () => {
    const s = setup("owner:1508");
    s.engine["applyOps"](HUMAN, s.subject, [{op: "generateConflict", conflictType: "psi"}], []);
    const conflict = s.engine.state.conflicts.at(-1)!;
    expect(conflict.generatedSource).toEqual({definitionId: s.subject.definitionId, public: true, entry: {id: s.subject.id, generation: s.subject.entryGeneration}});
    const token = s.engine.project(HUMAN).conflicts.find(c => c.id === conflict.id)!.tokenCard!;
    expect(token.conflictToken?.participationAbilities).toEqual(["psi"]);
    expect(token.text).toContain("The Secret Masters");
  });

  it("conceals unrevealed conflicts, private source identities and hidden targets", () => {
    const s = pawnConflict();
    s.conflict.faceDown = true;
    expect(s.token(NARN)).toBeUndefined();
    expect(s.token()).toBeDefined();
    s.conflict.faceDown = false;
    s.conflict.generatedSource!.public = false;
    s.target.faceDown = true;
    const token = s.token(HUMAN)!;
    expect(token.text).not.toContain("The Secret Masters");
    expect(token.conflictToken?.sourceDefinitionId).toBeUndefined();
    expect(token.text).not.toContain(s.catalog.get(s.target.definitionId)!.name);
  });

  it("does not duplicate an ordinary printed conflict card", () => {
    const s = setup("owner:1702", "hand");
    declaration(s);
    must(choose(s, HUMAN, ["intrigue", "psi"]));
    const engine = s.engine;
    const conflicts = engine.project(HUMAN).conflicts.filter(c => c.cardViewRef);
    expect(conflicts.length).toBeGreaterThan(0);
    expect(conflicts.every(c => c.tokenCard === undefined)).toBe(true);
  });
});
