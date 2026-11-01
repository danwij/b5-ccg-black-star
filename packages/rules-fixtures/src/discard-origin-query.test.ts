import {describe, expect, it} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import {startAction, HUMAN} from "./helpers";

describe("discard origin lookup scope", () => {
  it("keeps pre-batch race facts while recalculating after operation mutations", () => {
    const engine = startAction(), state = engine.state, catalog = engine["deps"].catalog;
    const host = state.instances[state.factions.find(f => f.seatId === HUMAN)!.ambassadorInstanceId!];
    host.loyaltyRace = "Narn";
    const originalRace = engine["race"](host);
    const responseDef = [...catalog.values()].find(d => {
      const kind = getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId])?.discardResponse?.kind;
      return kind && kind !== "salvage";
    })!;
    const raceDef = [...catalog.values()].find(d => {
      const race = getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.hostRace;
      return race && race !== originalRace;
    })!;
    expect(responseDef).toBeDefined(); expect(raceDef).toBeDefined();
    const response = {...structuredClone(host), id: "origin-response", definitionId: responseDef.id, zone: "support" as const, faceDown: false};
    const attachment = {...structuredClone(host), id: "origin-race", definitionId: raceDef.id, zone: "support" as const, attachedTo: host.id, neutralized: true};
    state.instances[response.id] = response; state.instances[attachment.id] = attachment;
    engine["withDiscardBatch"](() => {
      expect(engine["discardOrigins"]!.get(host.id)?.race).toBe(originalRace);
      attachment.neutralized = false;
      expect(engine["race"](host)).toBe(getBehavior(raceDef.behaviorRefsByRuleset[state.manifest.rulesetId])!.enhancement!.hostRace);
      expect(engine["discardOrigins"]!.get(host.id)?.race).toBe(originalRace);
    });
    expect(engine["discardOrigins"]).toBeUndefined();
    expect(engine["discardBatch"]).toBeUndefined();
  });
});
