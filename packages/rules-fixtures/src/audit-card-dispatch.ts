import type { CardDefinition } from "@b5/rules-api";
import { protectionIds, attackRestrictionIds, probeProtection, probeAttackRestriction } from "./audit-protection-fixtures";
import { probeOutsideVote } from "./audit-outside-vote-fixtures";
import { boostExpectations, alternateExpectations, politicalAuditIds, fleetConditionExpectations, markAftermathExpectations,
  probeAuditBoost, probeAuditAlternate, probeAuditPolitics, probeAuditReadyHeal, probeAuditFleetCondition,
  probeAuditMarkAftermath, probeAuditLocationAftermath, probeAuditAuthority, probeAuditStealth, probeAuditSpinDoctors, probeAuditPicket } from "./audit-legacy-fixtures";

export const auditedFixtureIds: ReadonlySet<string> = new Set([
  ...protectionIds, ...attackRestrictionIds, "owner:1298", ...Object.keys(boostExpectations),
  ...Object.keys(alternateExpectations), ...politicalAuditIds, ...Object.keys(fleetConditionExpectations),
  ...Object.keys(markAftermathExpectations), "owner:416", "owner:1707", "owner:98", "owner:1400", "owner:1384", "owner:1092",
]);

export function probeAuditedCard(card: CardDefinition, peer?: CardDefinition): void {
  if (protectionIds.includes(card.id)) { probeProtection(card, peer); return; }
  if (attackRestrictionIds.includes(card.id)) { probeAttackRestriction(card, peer); return; }
  if (card.id === "owner:1298") { probeOutsideVote(card, peer); return; }
  if (card.id in boostExpectations) { probeAuditBoost(card, peer); return; }
  if (card.id in alternateExpectations) { probeAuditAlternate(card, peer); return; }
  if (politicalAuditIds.includes(card.id)) { probeAuditPolitics(card); return; }
  if (card.id in fleetConditionExpectations) { probeAuditFleetCondition(card, peer); return; }
  if (card.id in markAftermathExpectations) { probeAuditMarkAftermath(card, peer); return; }
  if (card.id === "owner:416") { probeAuditReadyHeal(card); return; }
  if (card.id === "owner:1707") { probeAuditLocationAftermath(card, peer); return; }
  if (card.id === "owner:98") { probeAuditAuthority(card); return; }
  if (card.id === "owner:1400") { probeAuditStealth(card, peer); return; }
  if (card.id === "owner:1384") { probeAuditSpinDoctors(card, peer); return; }
  if (card.id === "owner:1092") { probeAuditPicket(card, peer); return; }
  throw new Error(`No audited fixture for ${card.id}`);
}
