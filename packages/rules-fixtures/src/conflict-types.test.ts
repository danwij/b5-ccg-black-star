import { describe, expect, it } from "vitest";
import { CATALOG } from "@b5/card-catalog";
import { getBehavior, type Behavior } from "@b5/card-behaviors";

const printedTypes: Record<string, string> = {
  diplomatic: "diplomacy", diplomacy: "diplomacy", intrigue: "intrigue",
  military: "military", psi: "psi", leadership: "leadership",
};

// These printings have no fixed ability subtype. Their card text defines participation.
const specialTypes = new Map<string, Partial<NonNullable<Behavior["conflict"]>>>([
  ["owner:784",{conflictType:"untyped",chooseAlternateParticipation:true,allowAlternateParticipation:["military","psi"],allowAlternateOpposition:["military","psi"]}], // R2:p61:e6-e9: one composite, never two separate conflicts.
  ["owner:458", {conflictType:"untyped",chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy","intrigue","leadership","military","psi"]}], // Errand of Mercy: printed any ability.
  ["owner:1366", {conflictType:"intrigue",dualConflictType:"psi",multiSide:false}], // Sleeper Personality: printed distinct Intrigue and Psi; R2:p21:e11.
  ["owner:1487", {conflictType:"diplomacy",dualConflictType:"military",multiSide:true,chooseSupportedSide:true}], // The Great Machine: two printed types, any supported faction.
  ["owner:1530", {conflictType:"untyped",chooseAlternateParticipation:true,allowAlternateParticipation:["intrigue","military"],allowAlternateOpposition:["intrigue","military"],initiationCost:10}], // Thirdspace: one composite ability conflict, not two distinct conflicts.
  ["owner:1572", {conflictType:"untyped",chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy","intrigue","military"]}], // Tyranny Enthroned: printed three permitted abilities.

  ["owner:255",{conflictType:"untyped",chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy","intrigue","leadership","psi","military"]}], // Compensation explicitly permits any ability.
  ["owner:538", {conflictType:"untyped",conditionConflict:"force-back"}], // Force Them Back explicitly chooses Diplomacy or Military when declared.
  ["owner:476", {conflictType:"untyped",chooseAlternateParticipation:true,allowAlternateParticipation:["intrigue"]}], // Expelled: supplied type has no fixed ability; its text permits Intrigue.
  ["owner:289", {conflictType:"untyped",chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy","intrigue","psi","leadership","military"],initiationCost:10}], // Coup de Grace: all abilities; R2:p26:e10 forbids ability-specific aftermaths.
  ["owner:341", {conflictType:"untyped",chooseAlternateParticipation:true}], // Delay the War: any ability.
  ["owner:507", {conflictType:"untyped",chooseAlternateParticipation:true,participantResolutionCap:5}], // Final Destiny: capped participation.
  ["owner:1079", { conflictType:"untyped",chooseAlternateParticipation:true,targetConversion:"revenge" }], // Penultimate Revenge: both seats choose an ability.
  ["owner:1683", { conflictType:"untyped",chooseAlternateParticipation:true,allowAlternateParticipation:["diplomacy","intrigue","psi","leadership","military"],multiSide:true }], // Wheel of Fire: any ability.
  ["owner:108", { conflictType: "untyped", chooseAlternateParticipation: true }], // Attack the Shadows: any ability.
  ["owner:617", { conflictType: "untyped", chooseAlternateParticipation: true, allowAlternateParticipation: ["diplomacy", "intrigue"], multiSide: true, chooseSupportedSide: true }], // Handy Dandy Micro Helper: printed Diplomacy or Intrigue.
  ["owner:1182", { targetHighestBaseAbility: true }], // Question Authority: target controller selects highest base type.
  ["owner:1242", { conflictType: "untyped", chooseAlternateParticipation: true }], // Resist the Vorlons: any ability.
  ["owner:1679", { conflictType: "special", singleHighestParticipation: true }], // Well of Forever: single highest ability.
  ["owner:1702", { conflictType: "untyped", chooseParticipationAbilities: true }], // Work of the Wicked: choose 1–5 abilities.
]);

// Exact imported subtype faces: the Thirdspace composite label must not silently become an unknown type.
const reviewedDeclarationSubtypes = new Map<string,string[]>([
  ["owner:784",["Military and Psi"]],
  ["owner:458",[]], ["owner:1191",["Military"]], ["owner:1366",[]],
  ["owner:1487",[]], ["owner:1530",["Intrigue and Military"]], ["owner:1572",[]],
]);
const reviewedDualTypes = new Map<string,{first:string;second:string;multiSide:boolean;chooseSide?:true}>([
  ["owner:1191",{first:"military",second:"intrigue",multiSide:false}],
  ["owner:1366",{first:"intrigue",second:"psi",multiSide:false}],
  ["owner:1487",{first:"diplomacy",second:"military",multiSide:true,chooseSide:true}],
]);

const enabled = CATALOG.filter(card => card.primaryType === "conflict" && !card.id.startsWith("fixture."))
  .flatMap(card => Object.entries(card.coverageByRuleset)
    .filter(([, coverage]) => coverage === "enabled").map(([ruleset]) => ({ card, ruleset, name: card.name, id: card.id })));

describe("published conflict type consistency (R1 p18; specification §7.1/C17)", () => {
  it.each(enabled)("$name ($id) follows its printed type or explicit special declaration", ({ card, ruleset }) => {
    const conflict = getBehavior(card.behaviorRefsByRuleset[ruleset])?.conflict;
    expect(conflict, "An enabled conflict must have an executable conflict behavior.").toBeDefined();
    const printed = card.subtypes.map(subtype => printedTypes[subtype.toLowerCase()]).filter(Boolean);
    if(reviewedDeclarationSubtypes.has(card.id))expect(card.subtypes).toEqual(reviewedDeclarationSubtypes.get(card.id));
    const dual=reviewedDualTypes.get(card.id);
    if(dual){
      expect(conflict!.conflictType).toBe(dual.first);
      expect(conflict!.dualConflictType).toBe(dual.second);
      expect(conflict!.multiSide).toBe(dual.multiSide);
      expect(conflict!.chooseSupportedSide).toBe(dual.chooseSide);
      expect(conflict!.chooseAlternateParticipation).toBeUndefined();
    }

    if (specialTypes.has(card.id)) {
      expect(printed).toEqual([]);
      expect(conflict).toMatchObject(specialTypes.get(card.id)!);
    } else {
      expect(printed, "Review untyped or ambiguous printings explicitly rather than inferring from participation abilities.").toHaveLength(1);
      expect(conflict!.conflictType).toBe(printed[0]);
    }
  });
});
