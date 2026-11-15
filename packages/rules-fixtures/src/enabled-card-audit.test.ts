import { expect, it } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { attackRestrictionIds, protectionIds, probeProtection, probeAttackRestriction } from "./audit-protection-fixtures";
import { auditChoice, auditMenu, advanceAuditTurn, probeIncomingWard, protectionSetup, finishAudit } from "./audit-protection-fixtures";
import { outsideVoteSetup, runOutsideVote } from "./audit-outside-vote-fixtures";
import { HUMAN, factionOf } from "./helpers";
import { must } from "./helpers";
import { boostExpectations, alternateExpectations, politicalAuditIds, fleetConditionExpectations,
  probeAuditBoost, probeAuditAlternate, probeAuditPolitics, probeAuditReadyHeal, probeAuditFleetCondition } from "./audit-legacy-fixtures";
import { markAftermathExpectations, probeAuditMarkAftermath, probeAuditLocationAftermath, probeAuditAuthority } from "./audit-legacy-fixtures";
import { probeAuditStealth, probeAuditSpinDoctors, probeAuditPicket } from "./audit-legacy-fixtures";

for (const doom of [false, true]) it(`Stealth Technology native sponsorship and damage with Doom=${doom}`, () => probeAuditStealth(OWNER_POOL.find(c => c.id === "owner:1400")!, undefined, doom));
it("Spin Doctors halves actual damage to a participating character", () => probeAuditSpinDoctors(OWNER_POOL.find(c => c.id === "owner:1384")!));
it("Picket Duty native placement, reveal and protected fleet attack rejection", () => probeAuditPicket(OWNER_POOL.find(c => c.id === "owner:1092")!));

for (const id of Object.keys(markAftermathExpectations)) it(`${id} native participant mark and replay`, () => probeAuditMarkAftermath(OWNER_POOL.find(c => c.id === id)!));
for (const captured of [true, false]) it(`Wrong Place and Time targets the victim faction after ${captured ? "capture" : "neutralization"}`, () => probeAuditLocationAftermath(OWNER_POOL.find(c => c.id === "owner:1707")!, undefined, captured));
for (const won of [true, false]) it(`Assume Authority native declaration and ${won ? "winning power" : "losing influence"}`, () => probeAuditAuthority(OWNER_POOL.find(c => c.id === "owner:98")!, won));

for (const id of Object.keys(boostExpectations)) it(`${id} group boost, source departure and same-engine replay`, () => probeAuditBoost(OWNER_POOL.find(c => c.id === id)!));
for (const id of Object.keys(alternateExpectations)) it(`${id} alternate participation completes a real support action`, () => probeAuditAlternate(OWNER_POOL.find(c => c.id === id)!));
for (const id of politicalAuditIds) for (const sign of id === "owner:1086" ? [1] as const : [-1, 1] as const) it(`${id} political delta ${sign} and exact payment`, () => probeAuditPolitics(OWNER_POOL.find(c => c.id === id)!, sign));
for (const id of Object.keys(fleetConditionExpectations)) it(`${id} actual fleet participation and conditional strength`, () => probeAuditFleetCondition(OWNER_POOL.find(c => c.id === id)!));
it("Du'Nar heals one normal damage, retains severe damage, and replays the Ready boundary", () => probeAuditReadyHeal(OWNER_POOL.find(c => c.id === "owner:416")!));

for (const id of protectionIds) it(`${id} native protection grant, payment, restart and attack`, () => {
  probeProtection(OWNER_POOL.find(c => c.id === id)!);
});
for (const id of attackRestrictionIds) it(`${id} native attack restriction and legal neighbor`, () => {
  probeAttackRestriction(OWNER_POOL.find(c => c.id === id)!);
});
it("Minister Verano rejects incoming attacks and loses the restriction while blanked", () => probeIncomingWard(OWNER_POOL.find(c => c.id === "owner:922")!));
for (const id of protectionIds) it(`${id} protection expires through the native turn boundary`, () => {
  const s = probeProtection(OWNER_POOL.find(c => c.id === id)!)!;
  for (const seat of s.engine.state.factions) seat.influenceRating = 10;
  advanceAuditTurn(s.engine);
  const target = s.engine.state.instances[s.target.id];
  expect(target.cannotBeAttackedUntilEot ?? false).toBe(false);
  expect(target.halfDamageWhenAttackedUntilEot ?? false).toBe(false);
});
for (const id of ["owner:278", "owner:638"]) it(`${id} protection does not halve another attack ability`, () => {
  const s = protectionSetup(OWNER_POOL.find(c => c.id === id)!, undefined, id === "owner:278" ? "intrigue" : "diplomacy");
  auditMenu(s.engine); must(auditChoice(s.engine, `play:${s.source.id}`)); finishAudit(s.engine, s.target.id);
  auditMenu(s.engine); must(auditChoice(s.engine, `attack:${s.attacker.id}:${s.target.id}:${s.conflict.id}`)); finishAudit(s.engine, s.target.id);
  expect(s.engine.state.instances[s.target.id].normalDamage).toBe(7);
});

for (const votes of [["yes", "yes"], ["yes", "no"], ["no", "no"], ["yes", "abstain"]]) {
  it(`Secrets of Success native target and restarted player vote: ${votes}`, () => {
    runOutsideVote(outsideVoteSetup(OWNER_POOL.find(c => c.name === "Secrets of Success")!), votes, true);
  });
}
it("Secrets of Success rejects an opponent's outside card without payment or movement", () => {
  const s = outsideVoteSetup(OWNER_POOL.find(c => c.name === "Secrets of Success")!);
  s.engine.state.instances[s.outsideId].ownerSeat = "seat-narn";
  for (const c of Object.values(s.engine.state.instances)) if (c.zone === "outside") c.ownerSeat = "seat-narn";
  auditMenu(s.engine);
  const before = s.engine.snapshot();
  expect(auditChoice(s.engine, `play:${s.sourceId}`).ok).toBe(false);
  expect(s.engine.state.instances[s.sourceId].zone).toBe("hand");
  expect(s.engine.state.instances[s.outsideId].zone).toBe("outside");
  expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(before.factions.find(f => f.seatId === HUMAN)!.appliedInfluence);
});
