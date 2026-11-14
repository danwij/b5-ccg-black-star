import {afterEach,describe,expect,it,vi} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import {HUMAN,NARN,newEngine,startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";

afterEach(()=>vi.restoreAllMocks());
function definition(engine:Engine,behaviorId:string){const found=[...engine["deps"].catalog.values()].find(d=>d.behaviorRefsByRuleset[engine.state.manifest.rulesetId]===behaviorId);expect(found,behaviorId).toBeDefined();return found!;}

describe("pump read-only capability scopes",()=>{
 it("retains legacy whole-pool detection for concealed, neutralized and off-board aura sources",()=>{
  const e=newEngine();
  for(const [behavior,zone]of [["location.border-world","deck"],["enhancement.hacker","hand"],["group.londos-wives","discard"],["fleet.shadow-scouts","removed"]] as const){const card=injectCard(e,HUMAN,definition(e,behavior),zone);card.faceDown=true;card.neutralized=true;}
  const before=e.snapshot();expect(e["pumpAbilityPresence"]()).toEqual({hasLocationDefense:true,hasTargetedAbility:true,hasNewAura:true,hasReadyAura:true});expect(e.snapshot()).toEqual(before);
 });

 it("preserves the existing zone guard specifically for ready-character auras",()=>{
  const e=newEngine(),source=injectCard(e,HUMAN,definition(e,"character.minister-virini"),"hand");
  expect(e["pumpAbilityPresence"]().hasReadyAura).toBe(false);source.zone="support";expect(e["pumpAbilityPresence"]().hasReadyAura).toBe(true);
  source.zone="discard";expect(e["pumpAbilityPresence"]().hasReadyAura).toBe(false);
 });

 it("resolves each card once during the read and observes catalog replacement on the next read",()=>{
  const e=newEngine(),base=e["deps"].catalog.get("fixture.human.diplomat")!;
  const cards=Array.from({length:4},()=>injectCard(e,HUMAN,base,"hand")),spy=vi.spyOn(e as any,"calculateCardBehavior");
  expect(e["pumpAbilityPresence"]().hasTargetedAbility).toBe(false);expect(spy).toHaveBeenCalledTimes(cards.length);
  e["deps"].catalog.set(base.id,{...base,behaviorRefsByRuleset:{...base.behaviorRefsByRuleset,[e.state.manifest.rulesetId]:"enhancement.hacker"}});
  expect(e["pumpAbilityPresence"]().hasTargetedAbility).toBe(true);expect(spy).toHaveBeenCalledTimes(cards.length*2);
 });

 it("discards query caches after an exception without changing authoritative data",()=>{
  const e=newEngine(),card=injectCard(e,HUMAN,definition(e,"enhancement.hacker"),"hand"),before=e.snapshot();
  const spy=vi.spyOn(e as any,"calculateCardBehavior").mockImplementationOnce(()=>{throw new Error("interrupted query");});
  expect(()=>e["pumpAbilityPresence"]()).toThrow("interrupted query");expect(e.snapshot()).toEqual(before);spy.mockRestore();
  card.definitionId=e["deps"].catalog.get("fixture.human.diplomat")!.id;expect(e["pumpAbilityPresence"]().hasTargetedAbility).toBe(false);
 });

 for(const neutralized of [false,true])it(`keeps active-source discard effects and off-board cards distinct (neutralized=${neutralized})`,()=>{
  const e=startAction(),host=e.state.instances[e.state.factions.find(f=>f.seatId===HUMAN)!.ambassadorInstanceId!];host.marks.shadow=1;
  const elric=definition(e,"character.elric"),active=injectCard(e,HUMAN,elric,"support"),hand=injectCard(e,HUMAN,elric,"hand");active.neutralized=neutralized;
  const strings=injectCard(e,HUMAN,definition(e,"enhancement.pulling-strings"),"support");strings.attachedTo=host.id;host.marks.destiny=0;
  const offboard=injectCard(e,HUMAN,definition(e,"enhancement.pulling-strings"),"hand");offboard.attachedTo=host.id;
  const before=e.snapshot(),restored=new Engine(before.matchId,before.manifest,[],1,e["deps"],structuredClone(before));
  e["pump"]();restored["pump"]();
  expect(e.state.instances[active.id].zone).toBe("discard");expect(e.state.instances[strings.id].zone).toBe("discard");
  expect(e.state.instances[hand.id].zone).toBe("hand");expect(e.state.instances[offboard.id].zone).toBe("hand");
  expect(restored.snapshot()).toEqual(e.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(e.project(seat));
 });

 it("re-evaluates converted printing behavior after a completed capability read",()=>{
  const e=newEngine(),source=injectCard(e,HUMAN,definition(e,"enhancement.hacker"),"support");
  expect(e["pumpAbilityPresence"]().hasTargetedAbility).toBe(true);
  source.definitionId=definition(e,"fleet.shadow-scouts").id;source.convertedCardType="enhancement";source.convertedSubtypes=["Global"];source.entryGeneration++;
  const flags=e["pumpAbilityPresence"]();expect(flags.hasTargetedAbility).toBe(false);expect(flags.hasReadyAura).toBe(true);
  expect(getBehavior(e["deps"].catalog.get(source.definitionId)!.behaviorRefsByRuleset[e.state.manifest.rulesetId])?.fleet?.readyFleetAura).toBeDefined();
 });
});
