import {describe,expect,it} from "vitest";
import {type Engine,type CardInstance} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import {controlled,preDamageAbility,withProjectionStatCache,withoutProjectionStatCache,scopedAttackQuery} from "../../engine-kernel/src/stats";
import {beginCardAction,actionActive} from "../../engine-kernel/src/action-lifetime";
import {HUMAN,NARN,startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {conflictFor} from "./passive-wave-fixtures";
import {outsideAttackSetup} from "./outside-attack-fixtures";

// Independent pre-index predicates; these retain the original nested scans.
function legacyWard(e:Engine,card:CardInstance){return e["def"](card).primaryType==="character" && controlled(e.state,card.controllerSeat).some(source=>e["inPlay"](source) && !e["hostTextBlanked"](source) && source.rotated && (e.state.sourceActions??[]).some(action=>action.sourceId===source.id && action.generation===source.entryGeneration && action.rotationSequence===source.rotationSequence && !action.canceled && !action.stopped && !!action.factionAttackWardRace && action.factionAttackWardRace===e["race"](card)));}
function legacyWarOnly(e:Engine,card:CardInstance){return e.state.conflicts.some(c=>["initiated","resolved"].includes(c.status) && !c.declarationBlankedAtReveal && getBehavior(c.behaviorId)?.conflict?.attacksOnlyByWarFleets && c.commitments.some(entry=>entry.instanceId===card.id && (entry.entryGeneration===undefined||entry.entryGeneration===card.entryGeneration) && actionActive(e.state,entry.cardActionId)));}
function wardSetup(){const e=startAction(),source=injectCard(e,NARN,e["deps"].catalog.get("fixture.narn.diplomat")!,"support"),target=e.state.instances[e.state.factions.find(f=>f.seatId===NARN)!.ambassadorInstanceId!];source.rotated=true;source.rotationSequence=3;const action=beginCardAction(e.state,source,"ward");action.factionAttackWardRace="Narn";return {e,source,target,action};}
function indexedWard(e:Engine,card:CardInstance){return Boolean(e["factionAttackWardRaces"]().get(card.controllerSeat)?.has(e["race"](card)));}
function indexedWarOnly(e:Engine,card:CardInstance){const entries=e["warFleetAttackEntries"]().get(card.id);return Boolean(entries&&(entries.has(undefined)||entries.has(card.entryGeneration)));}

function legacyOutside(e:Engine,attacker:CardInstance,special=false,granted=false,payer=attacker.controllerSeat){
 if(!e["inPlay"](attacker)||attacker.rotated||attacker.neutralized||attacker.neutralizedAtTurn===e.state.turn||e["actionBanned"](attacker,"attack")||e["cannotDeclareAttack"](attacker))return [];
 return Object.values(e.state.instances).filter(target=>{
  if(!e["inPlay"](target)||(target.controllerSeat===attacker.controllerSeat&&!target.uncontrolledGlobal)||target.neutralized||e["cannotBeAttacked"](target,attacker))return false;
  if(e["hasCombatRestriction"](target,"no-large-fleet-attackers")&&e["def"](attacker).primaryType==="fleet"&&(e["def"](attacker).printedAbilities.military??0)>=5)return false;
  if(!e["hostTextBlanked"](target)&&e["behavior"](target)?.character?.cannotBeAttackedByDoomCharacters&&e["def"](attacker).primaryType==="character"&&e["markTotal"](attacker,"doom")>0)return false;
  const restricted=!e["hostTextBlanked"](attacker)?e["behavior"](attacker)?.character?.cannotAttackMundaneRace:undefined;
  if(restricted&&e["race"](target)===restricted&&e["def"](target).primaryType==="character"&&preDamageAbility(e.state,target,e["def"](target),"psi",e["deps"].catalog)<=0)return false;
  const abilities=special?[e["outsideAttackAbility"](attacker,target,special,granted,payer)]:e["retaliationAttackAbilities"](attacker,target);
  return abilities.some(ability=>ability!==undefined&&e["abilityUseSources"](attacker,ability,"attack",undefined,target).length>0);
 });
}

describe("scoped attack query indexes",()=>{
 for(const change of ["live","neutralized","ready","rotation","generation","canceled","stopped","departed","blanked","controller","target-race","uncontrolled"] as const)it(`matches faction-ward scans after ${change} changes`,()=>{
  const {e,source,target,action}=wardSetup();
  if(change==="neutralized")source.neutralized=true;if(change==="ready")source.rotated=false;if(change==="rotation")source.rotationSequence=(source.rotationSequence??0)+1;
  if(change==="generation")source.entryGeneration++;if(change==="canceled")action.canceled=true;if(change==="stopped")action.stopped=true;
  if(change==="departed")source.zone="discard";if(change==="blanked")source.suppressed=true;if(change==="controller")source.controllerSeat=HUMAN;
  if(change==="uncontrolled")source.uncontrolledGlobal=true;
  if(change==="target-race")target.definitionId="fixture.human.diplomat";
  const expected=legacyWard(e,target),before=e.snapshot();
  withProjectionStatCache(e.state,e["deps"].catalog,()=>{expect(indexedWard(e,target)).toBe(expected);expect(e["cannotBeAttacked"](target)).toBe(expected);});
  expect(e.snapshot()).toEqual(before);expect(expected).toBe(change==="live"||change==="neutralized");
 });

 it("retains war-only protection generations, canceled dependencies, reveal blanking and resolved conflicts",()=>{
  const s=outsideAttackSetup("owner:472"),e=s.engine,c=conflictFor(e,s.target.id,"military");c.behaviorId="conflict.show-the-colors";
  const entry=c.commitments[0],action=beginCardAction(e.state,s.attacker,"commit");entry.cardActionId=action.id;entry.entryGeneration=s.target.entryGeneration;
  const check=(expected:boolean)=>{expect(legacyWarOnly(e,s.target)).toBe(expected);withProjectionStatCache(e.state,e["deps"].catalog,()=>expect(indexedWarOnly(e,s.target)).toBe(expected));};
  check(true);s.target.entryGeneration++;check(false);entry.entryGeneration=undefined;check(true);
  action.canceled=true;check(false);action.canceled=false;action.stopped=true;check(false);action.stopped=false;
  c.declarationBlankedAtReveal=true;check(false);c.declarationBlankedAtReveal=false;c.status="canceled";check(false);c.status="resolved";check(true);
 });

 it("keeps attacker-dependent war and type restrictions separate from cached target facts",()=>{
  const s=outsideAttackSetup("owner:472"),e=s.engine,c=conflictFor(e,s.target.id,"military");c.behaviorId="conflict.show-the-colors";
  const character=injectCard(e,HUMAN,e["deps"].catalog.get("fixture.human.diplomat")!,"support");e.state.relations=[];
  withProjectionStatCache(e.state,e["deps"].catalog,()=>{expect(e["cannotBeAttacked"](s.target)).toBe(false);expect(e["cannotBeAttacked"](s.target,s.attacker)).toBe(true);expect(e["cannotBeAttacked"](s.target,character)).toBe(true);});
  e["declareWar"](HUMAN,NARN,"forced");
  withProjectionStatCache(e.state,e["deps"].catalog,()=>{expect(e["cannotBeAttacked"](s.target,character)).toBe(true);expect(e["cannotBeAttacked"](s.target,s.attacker)).toBe(false);});
 });

 it("matches original whole-board target order across zones, concealment, neutralization and query modes",()=>{
  const s=outsideAttackSetup("owner:472"),e=s.engine,d=e["deps"].catalog.get(s.target.definitionId)!;
  const added=(["support","innerCircle","agenda","hand","deck","discard","removed"] as const).map(zone=>injectCard(e,NARN,d,zone));
  added[0].neutralized=true;added[1].faceDown=true;const own=injectCard(e,HUMAN,d,"support");own.uncontrolledGlobal=true;
  expect(e["outsideAttackTargets"](s.attacker).some(c=>c.id===s.target.id)).toBe(true);
  const before=e.snapshot();withProjectionStatCache(e.state,e["deps"].catalog,()=>{for(const special of [false,true])for(const granted of [false,true])for(const payer of [HUMAN,NARN])expect(e["outsideAttackTargets"](s.attacker,special,granted,payer).map(c=>c.id)).toEqual(legacyOutside(e,s.attacker,special,granted,payer).map(c=>c.id));});
  expect(e.snapshot()).toEqual(before);
 });

 it("invalidates candidate and protection indexes after suspended mutations and on return",()=>{
  const {e,source,target}=wardSetup(),catalog=e["deps"].catalog;
  withProjectionStatCache(e.state,catalog,()=>{const first=e["factionAttackWardRaces"]();expect(e["factionAttackWardRaces"]()).toBe(first);expect(indexedWard(e,target)).toBe(true);
   withoutProjectionStatCache(e.state,()=>{source.rotated=false;});expect(indexedWard(e,target)).toBe(false);expect(e["factionAttackWardRaces"]()).not.toBe(first);
  });
  source.rotated=true;expect(indexedWard(e,target)).toBe(true);
  const s=outsideAttackSetup("owner:472"),q=s.engine;withProjectionStatCache(q.state,q["deps"].catalog,()=>{expect(q["outsideAttackTargets"](s.attacker)).toContain(s.target);withoutProjectionStatCache(q.state,()=>{s.target.zone="hand";});expect(q["outsideAttackTargets"](s.attacker)).not.toContain(s.target);});
 });

 it("does not share query data across catalogs and clears failed reads",()=>{
  const e=startAction(),catalog=e["deps"].catalog,other=new Map(catalog),a:CardInstance[]=[],b:CardInstance[]=[];
  withProjectionStatCache(e.state,catalog,()=>{expect(()=>scopedAttackQuery(e.state,catalog,"candidates",()=>{throw new Error("query failed");})).toThrow("query failed");
   expect(scopedAttackQuery(e.state,catalog,"candidates",()=>a)).toBe(a);expect(scopedAttackQuery(e.state,other,"candidates",()=>b)).toBe(b);expect(scopedAttackQuery(e.state,catalog,"candidates",()=>b)).toBe(a);
  });
  expect(scopedAttackQuery(e.state,catalog,"candidates",()=>b)).toBe(b);
 });
});
