import {describe,expect,it} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {getBehavior} from "@b5/card-behaviors";
import {HUMAN,NARN,startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {composeCopiedDefinition,effectiveCardDefinition} from "../../engine-kernel/src/copied-definition";
import {powerOf,effectivePrintedAbility} from "../../engine-kernel/src/stats";
import {beginCardAction} from "../../engine-kernel/src/action-lifetime";

// These unit checks complement the native-command fixtures for the four granting cards.
describe("entry-local copied definition consumers",()=>{
 it("keeps distinct copies of one physical printing and preserves Drone family identity",()=>{
  const engine=startAction(),catalog=catalogMap(),raw=catalog.get("owner:414")!;
  const fleets=[...catalog.values()].filter(d=>d.primaryType==="fleet"&&d.printedCost!==null&&d.printedAbilities.military!==undefined);
  const left=fleets[0]!,right=fleets.find(d=>d.printedAbilities.military!==left.printedAbilities.military)!;
  const a=injectCard(engine,HUMAN,raw),b=injectCard(engine,HUMAN,raw);
  a.copiedCard={generation:a.entryGeneration,scope:"drone",definition:composeCopiedDefinition(raw,left,"drone")};
  b.copiedCard={generation:b.entryGeneration,scope:"drone",definition:composeCopiedDefinition(raw,right,"drone")};
  for(const [card,donor] of [[a,left],[b,right]] as const){
   const effective=engine["def"](card);
   expect(effective.printedCost).toBe(donor.printedCost);
   expect(effectivePrintedAbility(card,raw,"military",engine.state,catalog)).toBe(donor.printedAbilities.military);
   expect(effective.printedRace).toBe(raw.printedRace);expect(effective.name).toBe(raw.name);
   expect(effective.identityKey).toBe(raw.identityKey);expect(card.definitionId).toBe(raw.id);
  }
  expect(raw.printedText).not.toBe(left.printedText);
  a.entryGeneration++;expect(engine["def"](a)).toEqual(raw);
  expect(engine["def"](b).printedAbilities.military).toBe(right.printedAbilities.military);
 });
 it("restores a complete copied agenda snapshot independently of donor departure",()=>{
  const engine=startAction(),catalog=catalogMap(),raw=catalog.get("owner:1675")!;
  const donor=[...catalog.values()].find(d=>d.primaryType==="agenda"&&d.id!==raw.id&&getBehavior(d.behaviorRefsByRuleset[engine.state.manifest.rulesetId])?.agenda)!;
  const source=injectCard(engine,NARN,donor,"agenda"),copy=injectCard(engine,HUMAN,raw,"agenda");
  copy.copiedCard={generation:copy.entryGeneration,scope:"all",definition:composeCopiedDefinition(raw,donor,"all"),source:{id:source.id,generation:source.entryGeneration}};
  source.zone="discard";const snapshot=engine.snapshot(),expected=engine["behavior"](copy);
  engine.restore(snapshot);const restored=engine.state.instances[copy.id];
  expect(engine["def"](restored).name).toBe(donor.name);
  expect(engine["behavior"](restored)).toEqual(expected);
  expect(restored.definitionId).toBe(raw.id);expect(restored.copiedCard?.definition.imageRefs).toEqual(raw.imageRefs);
 });
 it("requires the granting entry/action and does not transfer Sebastian's named rotation cost",()=>{
  const engine=startAction(),catalog=catalogMap(),raw=catalog.get("owner:417")!,donor=catalog.get("owner:1285")!;
  const recipient=injectCard(engine,HUMAN,raw),grant=injectCard(engine,HUMAN,catalog.get("owner:226")!);
  grant.attachedTo=recipient.id;grant.rotated=true;
  const action=beginCardAction(engine.state,recipient,"changeling");
  const grantingAction=beginCardAction(engine.state,grant,"activate");
  recipient.copiedCard={generation:recipient.entryGeneration,scope:"text",definition:composeCopiedDefinition(raw,donor,"text"),grantingSource:{id:grant.id,generation:grant.entryGeneration},actionId:action.id,grantingActionId:grantingAction.id};
  expect(engine["def"](recipient).printedText).toBe(donor.printedText.replace(/^Unique\.\s*/,""));
  expect(engine["def"](recipient).printedAbilities).toEqual(raw.printedAbilities);
  expect(engine["def"](recipient).boldTraits).toEqual(raw.boldTraits);
  expect(engine["behavior"](recipient)?.character?.additionalConflictSource).toBeUndefined();
  grant.attachedTo=null;expect(engine["def"](recipient)).toEqual(raw);grant.attachedTo=recipient.id;
  grantingAction.canceled=true;expect(engine["def"](recipient)).toEqual(raw);grantingAction.canceled=false;
  action.canceled=true;expect(effectiveCardDefinition(engine.state,recipient,catalog)).toEqual(raw);
  action.canceled=false;grant.neutralized=true;expect(engine["def"](recipient)).toEqual(raw);
  grant.neutralized=false;grant.entryGeneration++;expect(engine["def"](recipient)).toEqual(raw);
 });
 it("retains a copied racial agenda's historical power classification after its physical card leaves",()=>{
  const engine=startAction(),catalog=engine["deps"].catalog,seat=engine.state.factions.find(f=>f.seatId===HUMAN)!;
  const raw=catalog.get("owner:1675")!,donor=catalog.get("owner:557")!,copy=injectCard(engine,HUMAN,raw,"agenda");
  copy.copiedCard={generation:copy.entryGeneration,scope:"all",definition:composeCopiedDefinition(raw,donor,"all")};
  // A serialized prior award is the input to the power reader; the native Thought Police test verifies award creation.
  seat.powerBonus=1;seat.permanentAgendaPower=[{definitionId:raw.id,amount:1,sourceId:copy.id,sourceGeneration:copy.entryGeneration,printedRace:donor.printedRace}];
  engine["moveZone"](copy,"removed");
  for(const key of Object.keys(engine.state.tensions))engine.state.tensions[key]=3;
  const before=powerOf(seat,engine.state,catalog);injectCard(engine,HUMAN,catalog.get("owner:287")!);
  expect(donor.printedRace).toBe("Non-Aligned");expect(catalog.get(raw.id)!.printedRace).toBeNull();
  expect(powerOf(seat,engine.state,catalog)).toBe(before-1);
 });

});
