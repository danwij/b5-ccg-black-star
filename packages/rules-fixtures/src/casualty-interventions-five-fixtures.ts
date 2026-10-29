import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {startAction,HUMAN,NARN,factionOf,must,play,command} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
import {invariantProblems} from "../../engine-kernel/src/invariants";
export const casualtyRefs:Record<string,string>={"owner:477":"event.expendable","owner:1081":"aftermath.permanent-wound","owner:1419":"event.subversion","owner:1422":"event.suicide-run","owner:1521":"event.they-are-not-for-you"};
export function casualtySetup(id:string,sample?:CardDefinition){
 const engine=startAction(),catalog=engine["deps"].catalog;for(const actor of [HUMAN,NARN])must(command(engine,actor,"setPreference",{autoDeclineOptional:false}));
 const definition=structuredClone(catalog.get(id)!);expect(definition.behaviorRefsByRuleset["published-original-v1"]).toBe(casualtyRefs[id]);expect(definition.coverageByRuleset["published-original-v1"]).toBe("enabled");catalog.set(id,definition);
 const subject=injectCard(engine,HUMAN,definition,"hand"),seat=factionOf(engine,HUMAN),other=factionOf(engine,NARN);seat.influenceRating=40;other.influenceRating=40;
 const targetDefinition:CardDefinition=sample??{...catalog.get("fixture.human.diplomat")!,id:"fixture.casualty-character",name:"Casualty character",identityKey:"fixture.casualty-character",personalityKey:"casualty-personality",identityClass:"limited",printedCost:5,printedAbilities:{diplomacy:8,intrigue:6,psi:0},behaviorRefsByRuleset:{}};catalog.set(targetDefinition.id,targetDefinition);
 const target=injectCard(engine,id==="owner:1081"?HUMAN:NARN,targetDefinition,["owner:477","owner:1521"].includes(id)?"innerCircle":"support");
 if(id==="owner:477"){target.neutralized=true;target.neutralizedAtTurn=engine.state.turn-1;target.normalDamage=2;target.severeDamage=3;target.marks.conspiracy=1;target.rotated=true;}
 if(id==="owner:1521")target.marks.shadow=3;
 const payerDefinition={...catalog.get("fixture.human.diplomat")!,id:"fixture.casualty-payer",name:"Payment character",identityKey:"fixture.casualty-payer",personalityKey:null,identityClass:"multiple" as const,printedCost:1};catalog.set(payerDefinition.id,payerDefinition);
 const payers=Array.from({length:3},()=>injectCard(engine,HUMAN,payerDefinition,"support"));
 const copy=injectCard(engine,HUMAN,targetDefinition,"hand");
 return {engine,catalog,definition,subject,target,targetDefinition,payers,copy,seat,other};
}
export function casualtyWindow(s:ReturnType<typeof casualtySetup>){const c=conflictFor(s.engine,s.target.id,"diplomacy");c.status="resolved";c.won=true;c.commitments=[{instanceId:s.target.id,entryGeneration:s.target.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"}];s.engine.state.phase="resolution";s.engine.state.substep="aftermath";s.engine.state.resolvingConflictId=c.id;s.engine.state.resolutionQueue=[c.id];s.engine.state.aftermathMarks=[];s.engine.state.cursor=0;s.engine["promptAftermath"]();return c;}
export function casualtyBegin(s:ReturnType<typeof casualtySetup>){if(s.definition.id==="owner:1081"){casualtyWindow(s);return play(s.engine,HUMAN,`aftermath:${s.subject.id}`);}
 let r=chooseAction(s.engine,HUMAN,`play:${s.subject.id}`);if(r.ok && s.engine.snapshot().pending?.resume.flow==="target")r=play(s.engine,HUMAN,s.target.id);return r;}
export function casualtyPay(s:ReturnType<typeof casualtySetup>,ids?:string[]){const p=s.engine.snapshot().pending;if(p?.resume.flow!=="casualty-selection")return;const selected=ids??(s.definition.id==="owner:1419"?[s.copy.id]:s.definition.id==="owner:477"?[s.payers[0].id]:s.payers.slice(0,Math.ceil((s.targetDefinition.printedCost??0)/2)).map(c=>c.id));must(command(s.engine,HUMAN,"submitChoice",{decisionId:p.decisionId,optionIds:selected}));for(let n=0;n<20 && s.engine.state.pending?.resume.flow==="discard-command-order";n++){const order=s.engine.state.pending;must(play(s.engine,order.chooserSeat,order.options[0].id));}}
export function casualtyRestart(engine:Engine){const saved=JSON.parse(JSON.stringify(engine.snapshot()));return new Engine(saved.matchId,saved.manifest,[],1,engine["deps"],saved);}
export function casualtyReverse(s:ReturnType<typeof casualtySetup>){const before=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subject.id)!,definition=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,counter=injectCard(s.engine,NARN,definition,"hand");must(chooseAction(s.engine,NARN,`play:${counter.id}`));if(s.engine.snapshot().pending?.options.some(o=>o.id===before.id))must(play(s.engine,NARN,before.id));expect(s.engine.state.eventPlays.find(p=>p.id===before.id)!.reversed).toBe(true);}
export {HUMAN,NARN,must,play,command,chooseAction,injectCard,invariantProblems};

export function probeCasualty(definition:CardDefinition,other?:CardDefinition){
 const s=casualtySetup(definition.id,other);
 if(definition.id==="owner:1081"){s.engine["addNormalDamage"](s.target,2);s.engine["checkNeutralization"](s.target);must(casualtyBegin(s));const target=s.engine.state.instances[s.target.id],wound=s.engine.state.instances[s.subject.id];if(target.zone==="discard"){expect(target.neutralized).toBe(true);expect(wound.zone).toBe("discard");expect(Math.max(0,...Object.values(s.targetDefinition.printedAbilities).map(v=>v??0))).toBeLessThanOrEqual(2);}else{expect(wound.attachedTo).toBe(target.id);s.engine["applyOps"](HUMAN,s.subject,[{op:"removeDamage",kind:"normal",amount:100}],[target.id]);expect(target.normalDamage).toBe(1);}}

 else if(definition.id==="owner:1419"){
  const legal=s.targetDefinition.identityClass!=="multiple" && s.targetDefinition.printedRace==="Human";const r=casualtyBegin(s);
  if(legal){must(r);casualtyPay(s);expect(s.engine.state.instances[s.target.id].zone).toBe("discard");expect(s.engine.state.instances[s.copy.id].zone).toBe("discard");}else{if(r.ok)expect(s.engine.state.pending?.options.some(o=>o.id===s.copy.id)).toBe(false);expect(s.engine.state.instances[s.target.id].zone).toBe("support");}
 }else if(definition.id==="owner:1422"){
  const legal=!s.targetDefinition.undefinedInfluenceCost && s.targetDefinition.printedCost!==null;const count=Math.ceil((s.targetDefinition.printedCost??0)/2);
  while(s.payers.length<count)s.payers.push(injectCard(s.engine,HUMAN,s.catalog.get("fixture.casualty-payer")!,"support"));
  if(legal){must(casualtyBegin(s));casualtyPay(s,s.payers.slice(0,count).map(c=>c.id));expect(s.engine.state.instances[s.target.id].zone).toBe("discard");expect(s.payers.filter(c=>s.engine.state.instances[c.id].zone==="discard")).toHaveLength(count);}else expect(casualtyBegin(s).ok).toBe(false);
 }else{must(casualtyBegin(s));casualtyPay(s);const target=s.engine.state.instances[s.target.id];if(definition.id==="owner:477"){expect(target.neutralized).toBe(false);expect(target.rotated).toBe(false);expect(target.normalDamage+target.severeDamage).toBe(0);}else{expect(target.neutralized).toBe(true);expect(target.severeDamage).toBe(3);expect(s.engine["hostTextBlanked"](target)).toBe(true);}}
 expect(invariantProblems(s.engine.state)).toEqual([]);const clone=casualtyRestart(s.engine);for(const actor of [HUMAN,NARN,"spectator"])expect(clone.project(actor)).toEqual(s.engine.project(actor));return s;
}
