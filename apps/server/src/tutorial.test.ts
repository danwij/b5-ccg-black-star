import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { createTutorialEngine, advanceTutorial, applyTutorialCommand, tutorialObservation, tutorialView, TUTORIAL_TYPES } from "./tutorial";
import { legalCardActions } from "../../client/src/card-actions";
import type { Engine } from "@b5/engine-kernel";
import { GameGateway } from "./gateway";
import { MemoryMatchStore } from "./store";

const catalog = catalogMap();

function nextMessage(engine: Engine) {
  const view = tutorialView(engine)!;
  if (!view.waitingForAction) return { type: "advanceTutorial" as const, matchId: engine.state.matchId, revision: view.revision };
  const observation = tutorialObservation(engine, "seat-1"), decision = observation.pending!.decision!;
  return { type: "submitCommand" as const, command: { matchId: engine.state.matchId, commandId: `player-${engine.state.version}-${view.revision}`,
    expectedVersion: observation.version, kind: "submitChoice", args: { decisionId: decision.decisionId, optionIds: decision.options.map(o => o.id) } } };
}

describe("guided original-rules tutorial", () => {
  it("finishes a saved curriculum 2 tutorial with its original readings and one-point reward", () => {
    const { engine } = createTutorialEngine();
    engine.state.tutorial!.curriculum = 2;
    const readings: string[] = [];
    let finished = false;
    for (let guard = 0; guard < 160; guard++) {
      const view = tutorialView(engine)!;
      expect(view.body.split(/\s+/).length, view.title).toBeLessThanOrEqual(45);
      if (!view.waitingForAction) readings.push(view.title);
      if (view.complete) { finished = true; break; }
      const message = nextMessage(engine);
      if (message.type === "advanceTutorial") advanceTutorial(engine, view.revision);
      else expect(applyTutorialCommand(engine, "seat-1", message.command).ok).toBe(true);
    }
    expect(finished).toBe(true);
    expect(readings).toEqual(expect.arrayContaining([
      "Rotation spends a card's action", "Rating and spending are separate", "Your fleet is in support",
      "Grow toward ten influence", "Meet the Narn opponent", "Check the conflict strength",
      "Your conflict reward", "Influence contributes to power", "Standard victory", "Special victory conditions",
    ]));
    expect(readings.filter(title => title === "Your fleet is in support")).toHaveLength(1);
    expect(engine.project("seat-1").factions[0].influenceRating).toBe(11);
  });

  it("resumes legacy opening indices without skipping remaining board areas", () => {
    const { engine } = createTutorialEngine();
    delete engine.state.tutorial!.curriculum;
    engine.state.tutorial!.intro = 6;
    const areas: string[] = [];
    while (engine.state.tutorial!.stage === "intro") {
      const view = tutorialView(engine)!;
      areas.push(view.area!);
      advanceTutorial(engine, view.revision);
    }
    expect(areas).toEqual(["hand", "innerCircle", "support", "agenda", "aftermath", "deck", "discard", "conflicts", "sharedInfluence", "tensions", "opponent", "resources", "controls"]);
    expect(tutorialView(engine)!.waitingForAction).toBe(true);
  });

  it("reaches the first card action after three focused readings without revealing the opponent", () => {
    const { engine } = createTutorialEngine();
    const version = engine.state.version, opening = engine.project("seat-1").hand;
    const areas: string[] = [];
    for (let guard = 0; guard < 30 && engine.state.tutorial!.stage === "intro"; guard++) {
      const view = tutorialView(engine)!;
      if (view.area) areas.push(view.area);
      expect(view.waitingForAction).toBeFalsy();
      expect(tutorialObservation(engine, "seat-1").factions.map(f => f.seatId)).toEqual(["seat-1"]);
      expect(tutorialObservation(engine, "seat-1").legalActions).toEqual([]);
      advanceTutorial(engine, view.revision);
      expect(engine.state.version).toBe(version);
      expect(engine.project("seat-1").hand).toEqual(opening);
    }
    expect(areas).toEqual(["hand", "innerCircle", "hand"]);
    expect(engine.state.tutorial!.stage).toBe("sponsor-agenda");
    expect(tutorialView(engine)!.area).toBeUndefined();
    expect(tutorialView(engine)!.waitingForAction).toBe(true);
  });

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
    expect(visible.initiative).toEqual(["seat-1"]);
    expect(visible.cards.every(c => c.controllerSeat === "seat-1" || c.uncontrolledGlobal)).toBe(true);
    expect(visible.opponentHandCounts).toEqual({});
    expect(visible.legalActions).toEqual([]);
  });

  it("waits for the required card action and rejects other legal actions without changing the match", async () => {
    const store = new MemoryMatchStore(), gateway = new GameGateway(store), { token } = gateway.openSession("Learner");
    await gateway.handle(token, { type: "createTutorial", displayName: "Learner" });
    const engine = gateway.engineForSeat(token)!;
    const version = engine.state.version;
    while (engine.state.tutorial!.stage === "intro") await gateway.handle(token, nextMessage(engine));
    // Reading the introduction neither plays cards nor spends/rotates anything.
    expect(engine.state.version).toBe(version);
    const projected = tutorialObservation(engine, "seat-1"), view = tutorialView(engine)!;
    expect(view.waitingForAction).toBe(true);
    const card = projected.hand.find(c => c.name === "A Rising Power")!;
    expect(view.cardRef).toBe(card.viewRef);
    expect(legalCardActions(projected, card.viewRef).map(a => a.id)).toEqual([`sponsor:${card.viewRef}`]);
    const other = projected.hand.find(c => c.name === "Susan Ivanova")!;
    expect(legalCardActions(projected, other.viewRef)).toEqual([]);
    const snapshot = engine.snapshot();
    const skipped = await gateway.handle(token, { type: "advanceTutorial", matchId: engine.state.matchId, revision: view.revision });
    expect(skipped.direct).toContainEqual(expect.objectContaining({ type: "error", code: "tutorial" }));
    expect(engine.snapshot()).toEqual(snapshot);
    const message = nextMessage(engine);
    if (message.type !== "submitCommand") throw new Error("The player must submit the card action.");
    for (const wrong of [`sponsor:${other.viewRef}`, "pass", "build"]) {
      const rejected = await gateway.handle(token, { type: "submitCommand", command: { ...message.command, commandId: wrong,
        args: { ...message.command.args, optionIds: [wrong] } } });
      expect(rejected.direct).toContainEqual(expect.objectContaining({ type: "commandResult", ok: false }));
      expect(engine.snapshot()).toEqual(snapshot);
    }
    const accepted = await gateway.handle(token, message);
    expect(accepted.direct).toContainEqual(expect.objectContaining({ type: "commandResult", ok: true }));
    expect(engine.project("seat-1").cards.find(c => c.name === "A Rising Power")?.zone).toBe("agenda");
    // The next human reaction/turn choice remains pending; no second player action was automated.
    expect(engine.state.pending?.chooserSeat).toBe("seat-1");
    expect(tutorialView(engine)!.title).toBe("Rotation spends a card's action");
    expect(tutorialView(engine)!.waitingForAction).toBeFalsy();
  });

  it("preserves the curriculum 3 finish after the first conflict, aftermath and extra draw", () => {
    const { engine } = createTutorialEngine();
    engine.state.tutorial!.curriculum = 3;
    const builds: Array<{ turn: number; rating: number; builder: string }> = [];
    const sponsored: string[] = [];
    const finale: string[] = [];
    let sawAllTypes = false, recruited = false, promoted = false;
    for (let guard = 0; guard < 160; guard++) {
      const state = engine.state.tutorial!, view = tutorialView(engine)!;
      expect(view.body.split(/\s+/).length, view.title).toBeLessThanOrEqual(45);
      expect([view.turn, view.phase]).toEqual([engine.state.turn, engine.state.phase]);
      if (view.complete) break;
      const before = engine.project("seat-1").factions[0];
      const beforeTurn = engine.state.turn;
      const message = nextMessage(engine);
      const action = message.type === "submitCommand" ? message.command.args.optionIds[0] : undefined;
      if (state.stage === "resolve" && action) finale.push(view.title);
      if (action === "free-draw:2") {
        const ambassador = engine.state.factions[0].ambassadorInstanceId;
        expect(engine.project("seat-1").cards.find(c => c.name === "Diplomatic Advantage")?.attachedTo).toBe(ambassador);
      }
      const isAgenda = state.stage === "sponsor-agenda" && action?.startsWith("sponsor:");
      const isFleet = state.stage === "sponsor-fleet" && action?.startsWith("sponsor:");
      if (action?.startsWith("build:")) {
        expect(sponsored).toEqual(["A Rising Power", "Picket Fleet"]);
        const builder = engine.project("seat-1").legalActions.find(a => a.id.startsWith("build:"))!.id.slice(6);
        builds.push({ turn: beforeTurn, rating: before.influenceRating, builder: catalog.get(engine.state.instances[builder].definitionId)!.name });
        if (before.influenceRating === 8) {
          const ready = engine.project("seat-1").cards.filter(c => c.controllerSeat === "seat-1" && c.zone === "innerCircle" && !c.rotated);
          expect(ready).toHaveLength(2);
          expect(before.availableInfluence).toBe(8);
        }
      }
      const count = (engine.state.drawHistory ?? []).filter(d => d.seatId === "seat-1").length;
      if (view.title.startsWith("New type")) {
        expect(count).toBe(state.explainedDraws + 1);
        expect(view.cardRef).toBeTruthy();
        expect(view.hideOpponent).toBe(true);
        expect(tutorialObservation(engine, "seat-1").hand[0].viewRef).toBe(view.cardRef);
      }
      if (state.stage === "recruit" && action?.startsWith("sponsor:")) {
        expect(before.influenceRating).toBe(6);
        expect(before.availableInfluence).toBe(6);
        recruited = true;
      }
      const isPromotion = action?.startsWith("promote:");
      if (state.stage === "declare" && view.waitingForAction) {
        if (action === "pass") {
          expect(view.title).toBe("Ten influence: finish your actions");
          expect(view.body).toContain("Next turn");
          expect(view.instruction).toContain("Pass");
          expect(tutorialObservation(engine, "seat-1").factions).toHaveLength(2);
        }
        const observation = engine.project("seat-1");
        expect(new Set([...observation.hand, ...observation.cards.filter(c => c.controllerSeat === "seat-1")].map(c => c.primaryType)).size).toBe(10);
        if (!sawAllTypes) expect(observation.hand).toHaveLength(7);
        expect(before.influenceRating).toBe(10);
        expect(observation.legalActions.some(a => a.id.startsWith("build"))).toBe(false);
        sawAllTypes = true;
      }
      if (message.type === "advanceTutorial") advanceTutorial(engine, view.revision);
      else {
        const observation = tutorialObservation(engine, "seat-1");
        if (view.cardRef) {
          expect(legalCardActions(observation, view.cardRef).map(a => a.id)).toEqual([action]);
          expect(view.instruction).toContain("Click");
        }
        expect(applyTutorialCommand(engine, "seat-1", message.command).ok).toBe(true);
      }
      const after = engine.project("seat-1").factions[0];
      if (isAgenda || isFleet) {
        const name = isAgenda ? "A Rising Power" : "Picket Fleet";
        expect(after.influenceRating).toBe(4);
        expect(after.availableInfluence).toBe(before.availableInfluence - (isAgenda ? 0 : 3));
        expect(engine.state.instances[engine.state.factions[0].ambassadorInstanceId!].rotated).toBe(true);
        expect(engine.project("seat-1").cards.find(c => c.name === name)).toMatchObject({ zone: isAgenda ? "agenda" : "support" });
        sponsored.push(name);
      }
      if (after.influenceRating > before.influenceRating && before.influenceRating < 10) {
        expect(after.influenceRating).toBe(before.influenceRating + 1);
        if (engine.state.turn === beforeTurn) expect(after.availableInfluence).toBe(before.availableInfluence - 2);
      }
      if (isPromotion) {
        expect(after.influenceRating).toBe(6);
        expect(after.availableInfluence).toBe(1);
        expect(engine.project("seat-1").cards.find(c => c.name === "Susan Ivanova")).toMatchObject({ zone: "innerCircle", rotated: false });
        expect(engine.state.instances[engine.state.factions[0].ambassadorInstanceId!].rotated).toBe(true);
        promoted = true;
      }
    }
    const state = engine.state.tutorial!;
    expect(state.stage).toBe("complete");
    expect(builds.map(b => b.rating)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(builds.map(b => b.turn)).toEqual([3, 4, 7, 7, 8, 8]);
    expect(builds.slice(-2).map(b => b.builder)).toEqual(["Jeffrey Sinclair", "Susan Ivanova"]);
    expect(sawAllTypes && recruited && promoted).toBe(true);
    const firstDraws = (engine.state.drawHistory ?? []).filter(d => d.seatId === "seat-1").slice(0, TUTORIAL_TYPES.length);
    expect(firstDraws.map(d => catalog.get(engine.state.instances[d.instanceId].definitionId)!.primaryType)).toEqual(TUTORIAL_TYPES);
    expect(firstDraws.every(d => d.kind === "free")).toBe(true);
    expect(firstDraws).toHaveLength(7);
    expect(TUTORIAL_TYPES.some(type => ["character", "agenda", "event"].includes(type))).toBe(false);
    expect(tutorialView(engine)!.explainedTypes).toHaveLength(10);
    const conflict = engine.state.conflicts.find(c => c.id === state.conflictId)!;
    expect(conflict).toMatchObject({ status: "resolved", won: true });
    expect(conflict.support - conflict.opposition).toBe(10);
    expect(finale).toEqual(["Add Susan's Diplomacy", "Use your agenda for 5 more support", "Pass to resolve the conflict",
      "Play your first aftermath", "Keep your hand", "Use your extra free draw"]);
    expect(engine.state.drawHistory?.filter(d => d.seatId === "seat-1" && d.turn === 9 && d.kind === "free")).toHaveLength(2);
    expect(state.influenceBeforeConflict).toBe(10);
    expect(engine.project("seat-1").factions[0].influenceRating).toBe(12);
    expect(engine.project("seat-1").globals.babylon5Influence).toBe(6);
    expect(engine.project("seat-1").cards.some(c => c.name === "Susan Ivanova" && c.zone === "innerCircle")).toBe(true);
    expect(tutorialView(engine)!.body).toContain("all ten card types");
    expect(tutorialObservation(engine, "seat-1").factions).toHaveLength(2);
    expect(tutorialObservation(engine, "seat-1").initiative).toEqual(engine.project("seat-1").initiative);
    expect(tutorialObservation(engine, "seat-1").legalActions.length).toBeGreaterThan(0);
  });

  it("lets the learner attack an opposing participant, inspect both results and resolve the conflict", () => {
    const { engine } = createTutorialEngine();
    const results: string[] = [];
    let attacks = 0;
    for (let step = 0; step < 160; step++) {
      const view = tutorialView(engine)!;
      if (view.complete) break;
      const message = nextMessage(engine);
      if (engine.state.tutorial!.stage === "combat") {
        const observation = tutorialObservation(engine, "seat-1");
        const sinclair = observation.cards.find(c => c.name === "Jeffrey Sinclair")!;
        const aide = observation.cards.find(c => c.name === "Narn Aide" && c.zone === "support");
        if (message.type === "submitCommand" && message.command.args.optionIds[0]?.startsWith("attack:")) {
          const conflict = observation.conflicts.find(c => c.status === "initiated")!;
          expect(conflict.currentStrength).toMatchObject({support: 1, opposition: 2});
          expect(aide).toMatchObject({rotated: true, neutralized: false, abilities: {diplomacy: 2}});
          expect(view.cardRef).toBe(sinclair.viewRef);
          expect(legalCardActions(observation, sinclair.viewRef).map(a => a.id)).toEqual([`attack:${sinclair.viewRef}:${aide!.viewRef}:${conflict.id}`]);
          expect(() => advanceTutorial(engine, view.revision)).toThrow(/perform/i);
          const wrong = { ...message.command, args: {...message.command.args, optionIds: ["pass"]} };
          const beforeAttack = engine.snapshot();
          expect(applyTutorialCommand(engine, "seat-1", wrong).ok).toBe(false);
          expect(engine.snapshot()).toEqual(beforeAttack);
          attacks++;
        }
        if (!view.waitingForAction && view.cardRef) { // the part's opening reading has no card
          const focused = observation.cards.find(c => c.viewRef === view.cardRef);
          results.push(view.title);
          if (results.length === 1) expect(focused).toMatchObject({name: "Jeffrey Sinclair", normalDamage: 2, neutralized: false, abilities: {diplomacy: 2, leadership: 1}});
          else expect(focused).toMatchObject({name: "Narn Aide", normalDamage: 0, severeDamage: 2, neutralized: true, abilities: {diplomacy: 0}});
          expect(observation.conflicts.find(c => c.status === "initiated")?.currentStrength).toMatchObject({support: 1, opposition: 0});
          engine.restore(JSON.parse(JSON.stringify(engine.snapshot())));
          expect(tutorialView(engine)).toEqual(view);
        }
      }
      if (message.type === "advanceTutorial") advanceTutorial(engine, view.revision);
      else expect(applyTutorialCommand(engine, "seat-1", message.command).ok).toBe(true);
    }
    expect(attacks).toBe(1);
    expect(results).toEqual(["Inspect Sinclair's damage", "Inspect the neutralized Aide"]);
    expect(engine.state.conflicts.filter(c => c.status === "resolved" && c.won)).toHaveLength(2);
    expect(tutorialView(engine)!.complete).toBe(true);
  });

  it("rejects stale lesson input, prevents command bypass and restores progress after a cold reconnect", async () => {
    const store = new MemoryMatchStore();
    let gateway = new GameGateway(store);
    const { token } = gateway.openSession("Learner");
    const created = await gateway.handle(token, { type: "createTutorial", displayName: "Learner" });
    expect(created.direct.filter(m => m.type === "error")).toEqual([]);
    let engine = gateway.engineForSeat(token)!;
    const matchId = engine.state.matchId;
    for (let guard = 0; guard < 30 && engine.state.tutorial!.stage !== "sponsor-fleet"; guard++) {
      const result = await gateway.handle(token, nextMessage(engine));
      expect(result.direct.filter(m => m.type === "error")).toEqual([]);
    }
    // Save in the middle of the new contextual sequence, not at its first page.
    await gateway.handle(token, nextMessage(engine));
    await gateway.handle(token, nextMessage(engine));
    expect(engine.state.tutorial!.readLessons).toEqual(["rotation", "spending"]);
    const checkpoint = engine.snapshot();
    expect(checkpoint.tutorial!.stage).toBe("sponsor-fleet");
    const rejected = await gateway.handle(token, { type: "advanceTutorial", matchId, revision: 0 });
    expect(rejected.direct).toContainEqual(expect.objectContaining({ type: "error", code: "tutorial" }));
    expect(engine.snapshot()).toEqual(checkpoint);
    const bypass = await gateway.handle(token, { type: "submitCommand", command: { matchId, commandId: "bypass", expectedVersion: engine.state.version,
      kind: "submitChoice", args: { decisionId: engine.state.pending?.decisionId, optionIds: ["pass"] } } });
    expect(bypass.direct).toContainEqual(expect.objectContaining({ type: "commandResult", ok: false }));
    expect(engine.snapshot()).toEqual(checkpoint);
    gateway = new GameGateway(store); gateway.ensureSession(token, "Learner");
    const resumed = await gateway.handle(token, { type: "requestSnapshot", matchId });
    engine = gateway.engineForSeat(token)!;
    expect(engine.state.tutorial).toEqual(checkpoint.tutorial);
    const projection = resumed.projections[0].message;
    expect(projection.type === "projection" && projection.tutorial?.hideOpponent).toBe(true);
    expect(engine.state.deckOrder).toEqual(checkpoint.deckOrder);
    for (let guard = 0; guard < 160 && engine.state.tutorial!.stage !== "complete"; guard++) {
      const result = await gateway.handle(token, nextMessage(engine));
      expect(result.direct.filter(m => m.type === "error" || m.type === "commandResult" && !m.ok)).toEqual([]);
    }
    expect(engine.state.tutorial!.stage).toBe("complete");
  });
});

describe("tutorial parts", () => {
  it("pauses with one reading at each part boundary when played straight through", () => {
    const { engine } = createTutorialEngine();
    const parts: number[] = [], boundaries: string[] = [];
    for (let step = 0; step < 200; step++) {
      const view = tutorialView(engine)!;
      if (view.complete) break;
      if (parts.at(-1) !== view.part) {
        parts.push(view.part!);
        if (view.part! > 1) { expect(view.waitingForAction).toBeFalsy(); boundaries.push(view.title); }
      }
      const message = nextMessage(engine);
      if (message.type === "advanceTutorial") advanceTutorial(engine, view.revision);
      else expect(applyTutorialCommand(engine, "seat-1", message.command).ok).toBe(true);
    }
    expect(parts).toEqual([1, 2, 3, 4]);
    expect(boundaries).toEqual(["Part 2 of 4: Growing your faction", "Part 3 of 4: Your first conflict", "Part 4 of 4: Combat"]);
  });

  it.each([[2, "develop", 4, 2], [3, "declare", 10, 8], [4, "combat", 12, 9]] as const)(
    "starts part %s at the %s stage with the earlier parts already played", (part, stage, rating, turn) => {
      const { engine } = createTutorialEngine("Player", part);
      const view = tutorialView(engine)!;
      expect(engine.state.tutorial!.stage).toBe(stage);
      expect(view).toMatchObject({ part, title: expect.stringContaining(`Part ${part} of 4`), action: "Continue" });
      expect(view.waitingForAction).toBeFalsy();
      expect(engine.state.turn).toBe(turn);
      expect(engine.project("seat-1").factions[0].influenceRating).toBe(rating);
      // The part is playable from here: the next step after its opening reading is accepted.
      advanceTutorial(engine, view.revision);
      const next = nextMessage(engine);
      if (next.type === "advanceTutorial") advanceTutorial(engine, next.revision);
      else expect(applyTutorialCommand(engine, "seat-1", next.command).ok).toBe(true);
    });

  it("clamps a missing or out-of-range part", () => {
    expect(createTutorialEngine("Player", 0).engine.state.tutorial).toMatchObject({ stage: "intro", intro: 0 });
    expect(createTutorialEngine("Player", 9).engine.state.tutorial!.stage).toBe("combat");
  });
});

describe("tutorial routine steps", () => {
  const walk = (engine: Engine) => {
    const titles: string[] = [];
    for (let step = 0; step < 200; step++) {
      const view = tutorialView(engine)!;
      if (view.complete) break;
      titles.push(view.title);
      const message = nextMessage(engine);
      if (message.type === "advanceTutorial") advanceTutorial(engine, view.revision);
      else expect(applyTutorialCommand(engine, "seat-1", message.command).ok).toBe(true);
    }
    return titles;
  };

  it("asks for each routine choice once, then repeats it and explains why exactly once", () => {
    const { engine } = createTutorialEngine();
    const titles = walk(engine);
    for (const routine of ["Finish the reaction opportunity", "Keep your hand", "Take only the free draw"])
      expect(titles.filter(title => title === routine), routine).toHaveLength(routine === "Keep your hand" ? 2 : 1); // plus the aftermath-draw variant
    expect(titles.filter(title => title === "Routine steps are now automatic")).toHaveLength(1);
    // The notice follows the first repeated step: the turn-two reaction after sponsoring the fleet.
    expect(titles.indexOf("Routine steps are now automatic")).toBeGreaterThan(titles.indexOf("Sponsor Picket Fleet"));
    // Skipped draws still happened: the learner ends with both conflicts won, as before.
    expect(engine.state.conflicts.filter(c => c.status === "resolved" && c.won)).toHaveLength(2);
    expect(engine.state.turn).toBe(10);
  });

  it("shows the notice to a learner who starts at a later part", () => {
    const titles = walk(createTutorialEngine("Player", 3).engine);
    expect(titles[0]).toBe("Part 3 of 4: Your first conflict");
    expect(titles.filter(title => title === "Routine steps are now automatic")).toHaveLength(1);
    expect(titles).not.toContain("Take only the free draw");
  });

  it("keeps asking on a tutorial saved before routine steps were automatic", () => {
    const { engine } = createTutorialEngine();
    engine.state.tutorial!.curriculum = 4;
    const titles = walk(engine);
    expect(titles.filter(title => title === "Keep your hand").length).toBeGreaterThan(5);
    expect(titles).not.toContain("Routine steps are now automatic");
  });
});
