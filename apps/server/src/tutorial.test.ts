import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { createTutorialEngine, advanceTutorial, tutorialObservation, tutorialView, TUTORIAL_TYPES } from "./tutorial";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";

const catalog = catalogMap();

describe("guided original-rules tutorial", () => {
  it("preserves the normal opening, uses sixty real cards and projects an initially solo table", () => {
    const { engine } = createTutorialEngine();
    const raw = engine.project("seat-1"), visible = tutorialObservation(engine, "seat-1");
    expect(raw.hand.map(c => c.name).sort()).toEqual(["A Rising Power", "Not Meant to Be", "Susan Ivanova"]);
    expect(raw.factions[0].influenceRating).toBe(4);
    expect(raw.cards.find(c => c.viewRef === raw.factions[0].ambassadorViewRef)?.name).toBe("Jeffrey Sinclair");
    const cards = Object.values(engine.state.instances).filter(c => c.ownerSeat === "seat-1");
    expect(cards).toHaveLength(60);
    expect(cards.every(c => !c.definitionId.startsWith("fixture.") && catalog.get(c.definitionId)?.coverageByRuleset["published-original-v1"] === "enabled")).toBe(true);
    expect(visible.factions.map(f => f.seatId)).toEqual(["seat-1"]);
    expect(visible.cards.every(c => c.controllerSeat === "seat-1" || c.uncontrolledGlobal)).toBe(true);
    expect(visible.opponentHandCounts).toEqual({});
    expect(visible.legalActions).toEqual([]);
  });

  it("teaches all ten distinct free draws before proceeding and wins a real conflict beyond the build ceiling", () => {
    const { engine } = createTutorialEngine();
    let builds = 0, sawCompleteHand = false;
    for (let guard = 0; guard < 65; guard++) {
      const state = engine.state.tutorial!, view = tutorialView(engine)!;
      if (view.complete) break;
      const before = engine.project("seat-1").factions[0];
      if (state.stage === "develop" && view.action === "Build influence · apply 3") builds++;
      const count = (engine.state.drawHistory ?? []).filter(d => d.seatId === "seat-1").length;
      if (view.title.startsWith("New type")) {
        expect(count).toBe(state.explainedDraws + 1);
        expect(view.cardRef).toBeTruthy();
        expect(view.hideOpponent).toBe(true);
        expect(tutorialObservation(engine, "seat-1").hand[0].viewRef).toBe(view.cardRef);
      }
      if (state.stage === "recruit") {
        const hand = engine.project("seat-1").hand;
        expect(new Set(hand.map(c => c.primaryType)).size).toBe(10);
        expect(hand).toHaveLength(13);
        expect(engine.project("seat-1").legalActions.some(a => a.id.startsWith("build"))).toBe(false);
        sawCompleteHand = true;
      }
      advanceTutorial(engine, view.revision);
      const after = engine.project("seat-1").factions[0];
      if (after.influenceRating > before.influenceRating && before.influenceRating < 10) {
        expect(after.influenceRating).toBe(before.influenceRating + 1);
        expect(after.availableInfluence).toBe(before.availableInfluence - 2);
        expect(engine.state.instances[engine.state.factions[0].ambassadorInstanceId!].rotated).toBe(true);
      }
    }
    const state = engine.state.tutorial!;
    expect(state.stage).toBe("complete");
    expect(builds).toBe(6);
    expect(sawCompleteHand).toBe(true);
    const firstDraws = (engine.state.drawHistory ?? []).filter(d => d.seatId === "seat-1").slice(0, 10);
    expect(firstDraws.map(d => catalog.get(engine.state.instances[d.instanceId].definitionId)!.primaryType)).toEqual(TUTORIAL_TYPES);
    expect(firstDraws.every(d => d.kind === "free")).toBe(true);
    expect(tutorialView(engine)!.explainedTypes).toHaveLength(10);
    const conflict = engine.state.conflicts.find(c => c.id === state.conflictId)!;
    expect(conflict).toMatchObject({ status: "resolved", won: true });
    expect(conflict.support).toBeGreaterThan(conflict.opposition);
    expect(state.influenceBeforeConflict).toBe(10);
    expect(engine.project("seat-1").factions[0].influenceRating).toBe(11);
    expect(engine.project("seat-1").globals.babylon5Influence).toBe(5);
    expect(engine.project("seat-1").cards.some(c => c.name === "Susan Ivanova" && c.zone === "support")).toBe(true);
    expect(tutorialView(engine)!.body).toContain("all ten card types");
    expect(tutorialObservation(engine, "seat-1").factions).toHaveLength(2);
    expect(tutorialObservation(engine, "seat-1").legalActions.length).toBeGreaterThan(0);
  });

  it("rejects stale lesson input, prevents command bypass and restores progress after a cold reconnect", async () => {
    const store = new MemoryMatchStore();
    let gateway = new GameGateway(store);
    const { token } = gateway.openSession("Learner");
    const created = await gateway.handle(token, { type: "createTutorial", displayName: "Learner" });
    expect(created.direct.filter(m => m.type === "error")).toEqual([]);
    let engine = gateway.engineForSeat(token)!;
    const matchId = engine.state.matchId;
    for (let i = 0; i < 9; i++) {
      const revision = engine.state.tutorial!.revision;
      const result = await gateway.handle(token, { type: "advanceTutorial", matchId, revision });
      expect(result.direct.filter(m => m.type === "error")).toEqual([]);
    }
    const checkpoint = engine.snapshot();
    const rejected = await gateway.handle(token, { type: "advanceTutorial", matchId, revision: 0 });
    expect(rejected.direct).toContainEqual(expect.objectContaining({ type: "error", code: "tutorial" }));
    expect(engine.snapshot()).toEqual(checkpoint);
    const bypass = await gateway.handle(token, { type: "submitCommand", command: { matchId, commandId: "bypass", expectedVersion: engine.state.version,
      kind: "submitChoice", args: { decisionId: engine.state.pending?.decisionId, optionIds: ["pass"] } } });
    expect(bypass.direct).toContainEqual(expect.objectContaining({ type: "error", code: "tutorial" }));
    expect(engine.snapshot()).toEqual(checkpoint);
    gateway = new GameGateway(store); gateway.ensureSession(token, "Learner");
    const resumed = await gateway.handle(token, { type: "requestSnapshot", matchId });
    engine = gateway.engineForSeat(token)!;
    expect(engine.state.tutorial).toEqual(checkpoint.tutorial);
    const projection = resumed.projections[0].message;
    expect(projection.type === "projection" && projection.tutorial?.hideOpponent).toBe(true);
    expect(engine.state.deckOrder).toEqual(checkpoint.deckOrder);
    for (let guard = 0; guard < 65 && engine.state.tutorial!.stage !== "complete"; guard++) {
      const result = await gateway.handle(token, { type: "advanceTutorial", matchId, revision: engine.state.tutorial!.revision });
      expect(result.direct.filter(m => m.type === "error")).toEqual([]);
    }
    expect(engine.state.tutorial!.stage).toBe("complete");
  });
});
