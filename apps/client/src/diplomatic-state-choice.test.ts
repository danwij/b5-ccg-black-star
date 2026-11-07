import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, NARN, must } from "../../../packages/rules-fixtures/src/helpers";
import { declareDiplomatic, diplomaticTable, scoreDiplomatic } from "../../../packages/rules-fixtures/src/diplomatic-states-fixtures";
import { injectCard } from "../../../packages/rules-fixtures/src/card-matrix/inject";
import type { CardDefinition } from "@b5/rules-api";

describe("Officer Exchange client choice", () => {
  it("submits the fleet controller's permission from the match session", async () => {
    const table = diplomaticTable("owner:1034");
    const base = table.engine["deps"].catalog.get("owner:735");
    const fleetBase = table.engine["deps"].catalog.get("owner:1189");
    if (!base || !fleetBase) throw new Error("Missing leadership fixtures.");
    const leaderId = "fixture-client-leader";
    const fleetId = "fixture-client-fleet";
    const leaderDef: CardDefinition = { ...base, id: leaderId, printingIds: [leaderId], name: "Exchange Leader", primaryType: "character", printedRace: "Human", printedAbilities: { leadership: 3 }, printedMarks: {}, identityKey: leaderId, identityClass: "multiple", boldTraits: [], behaviorRefsByRuleset: {}, coverageByRuleset: { "published-original-v1": "enabled" } };
    const fleetDef: CardDefinition = { ...fleetBase, id: fleetId, printingIds: [fleetId], name: "Exchange Fleet", primaryType: "fleet", printedRace: "Narn", printedAbilities: { military: 3 }, printedMarks: {}, identityKey: fleetId, identityClass: "multiple", boldTraits: [], behaviorRefsByRuleset: {}, coverageByRuleset: { "published-original-v1": "enabled" } };
    table.engine["deps"].catalog.set(leaderId, leaderDef);
    table.engine["deps"].catalog.set(fleetId, fleetDef);
    const leader = injectCard(table.engine, HUMAN, leaderDef, "support");
    const fleet = injectCard(table.engine, NARN, fleetDef, "support");
    leader.faceDown = false;
    fleet.faceDown = false;
    declareDiplomatic(table);
    scoreDiplomatic(table.engine, table.card.id);
    table.engine.state.phase = "action";
    table.engine.state.pending = null;
    table.engine.state.cursor = table.engine["turnOrder"]().indexOf(HUMAN);
    table.engine["promptAction"](false);
    const session = new MatchSession();
    session.lobby = { matchId: table.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = table.engine.project(HUMAN);
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      const seat = table.engine.state.pending?.chooserSeat ?? HUMAN;
      must(table.engine.apply(seat, message.command));
      session.observation = table.engine.project(table.engine.state.pending?.chooserSeat ?? seat);
    };
    await session.chooseLegalAction(`lead:${leader.id}:${fleet.id}`);
    expect(session.observation?.pending?.chooserSeat).toBe(NARN);
    await session.chooseLegalAction("decline");
    expect(table.engine.state.instances[leader.id].rotated).toBe(false);
    expect(table.engine.state.instances[leader.id].leaderOf ?? null).toBeNull();
  });
});
