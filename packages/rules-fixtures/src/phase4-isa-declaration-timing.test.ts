import {describe,it,expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import {conflictFor} from "./passive-wave-fixtures";
import {isaPolicySetup,HUMAN,injectCard} from "./isa-policy-card-fixtures";

/** R2:p28:e7 (2000-05-24): effect text is determined when the conflict is revealed. */
describe("Declaration of Principles reveal properties / published-original-v1",()=>{
 function setup(behaviorId:string,active:boolean){
  const s=isaPolicySetup("owner:321",active?"support":"hand"),definition={...s.catalog.get("owner:550")!,id:"fixture.declaration-properties",name:"Show the Colors",behaviorRefsByRuleset:{"published-original-v1":behaviorId}};
  s.catalog.set(definition.id,definition);const card=injectCard(s.engine,HUMAN,definition,"support"),c=conflictFor(s.engine,s.host.id),effect=getBehavior(behaviorId)!.conflict!;
  c.cardInstanceId=card.id;c.behaviorId=behaviorId;c.status="declared";c.commitments=[];
  c.resolveFirst=effect.resolveFirst;c.rewardMargin=effect.rewardMargin;c.multiSide=effect.multiSide;c.automaticOpposition=effect.automaticOpposition;
  return {...s,card,c,effect};
 }
 const properties=(c:{resolveFirst:boolean;rewardMargin:number|null;multiSide:boolean;automaticOpposition:number})=>({resolveFirst:c.resolveFirst,rewardMargin:c.rewardMargin,multiSide:c.multiSide,automaticOpposition:c.automaticOpposition});
 for(const id of ["conflict.seeds-of-anarchy","conflict.auto-oppose","conflict.military"])it(`${id}: blanking at reveal removes text properties and remains fixed across source departure/snapshot`,()=>{
  const s=setup(id,true);s.engine["revealConflicts"]();
  expect(properties(s.c)).toEqual({resolveFirst:false,rewardMargin:null,multiSide:false,automaticOpposition:0});expect(s.c.declarationSourceGeneration).toBe(s.card.entryGeneration);
  const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());restored["removeInstance"](restored.state.instances[s.subject.id],"discard");
  expect(properties(restored["behavior"](restored.state.instances[s.card.id])!.conflict!)).toEqual(properties(s.c));
 });
 for(const id of ["conflict.seeds-of-anarchy","conflict.auto-oppose"])it(`${id}: later blanking preserves reveal properties and cannot exempt a later entry`,()=>{
  const s=setup(id,false);s.engine["revealConflicts"]();s.engine["moveZone"](s.subject,"support");s.subject.faceDown=false;
  expect(properties(s.c)).toEqual(properties(s.effect));expect(properties(s.engine["behavior"](s.card)!.conflict!)).toEqual(properties(s.effect));
  s.card.entryGeneration++;expect(properties(s.engine["behavior"](s.card)!.conflict!)).toEqual({resolveFirst:false,rewardMargin:null,multiSide:false,automaticOpposition:0});
 });
 it("restores original properties when blanking ends between declaration and reveal",()=>{
  const s=setup("conflict.seeds-of-anarchy",true);s.c.resolveFirst=false;s.c.multiSide=false;s.engine["removeInstance"](s.subject,"discard");s.engine["revealConflicts"]();expect(properties(s.c)).toEqual(properties(s.effect));expect(s.c.declarationBlankedAtReveal).toBe(false);
 });
 it("uses the same fixed boundary for an immediately initiated additional conflict",()=>{
  const s=setup("conflict.auto-oppose",true);s.engine.state.conflicts=[];const c=s.engine["addConflict"]({...s.c,status:"initiated"});expect(c.declarationBlankedAtReveal).toBe(true);expect(c.automaticOpposition).toBe(0);s.engine["removeInstance"](s.subject,"discard");expect(s.engine["behavior"](s.card)!.conflict!.automaticOpposition).toBe(0);
 });
 it("uses the latest matching reveal while ignoring other generations and unrevealed entries",()=>{
  const s=setup("conflict.auto-oppose",false),generation=s.card.entryGeneration;
  const entry=(id:string,blanked:boolean|undefined,entryGeneration:number|undefined)=>({...s.c,id,declarationBlankedAtReveal:blanked,declarationSourceGeneration:entryGeneration});
  s.engine.state.conflicts=[entry("older",true,generation),entry("latest",false,generation),entry("different-generation",true,generation+1),entry("unrevealed",undefined,generation)];
  const before=s.engine.snapshot();
  expect(s.engine["behavior"](s.card)!.conflict!.automaticOpposition).toBe(s.effect.automaticOpposition);
  expect(s.engine.snapshot()).toEqual(before);
  s.engine.state.conflicts.push(entry("legacy-generation",true,undefined));
  expect(s.engine["behavior"](s.card)!.conflict!.automaticOpposition).toBe(0);
 });
});
