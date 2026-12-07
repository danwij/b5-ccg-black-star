import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {startAction,HUMAN,NARN,factionOf,must,play,command} from "./helpers";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
import {invariantProblems} from "../../engine-kernel/src/invariants";
export const casualtyAftermathRefs:Record<string,string>={"owner:621":"aftermath.harvest-souls","owner:872":"aftermath.martyr","owner:1057":"aftermath.overwhelming-emotions","owner:1187":"aftermath.racial-hatred","owner:1229":"aftermath.renowned-victory"};
export function setup(id:string,sample?:CardDefinition){
 const engine=startAction(),catalog=engine["deps"].catalog;for(const actor of [HUMAN,NARN])must(command(engine,actor,"setPreference",{autoDeclineOptional:false}));
 const definition=catalog.get(id)!;expect(definition.behaviorRefsByRuleset["published-original-v1"]).toBe(casualtyAftermathRefs[id]);const subject=injectCard(engine,HUMAN,definition,"hand");subject.marks={};const seat=factionOf(engine,HUMAN),other=factionOf(engine,NARN);seat.influenceRating=40;other.influenceRating=40;other.unrest=4;
 const body:CardDefinition=sample??{...catalog.get("fixture.human.diplomat")!,id:"fixture.casualty-aftermath-body",name:"History character",identityKey:"fixture.casualty-aftermath-body",identityClass:"multiple",printedAbilities:{diplomacy:6,intrigue:4,psi:2,leadership:3},behaviorRefsByRuleset:{}};catalog.set(body.id,body);
 const host=injectCard(engine,NARN,body,"support"),victim=injectCard(engine,HUMAN,body,"innerCircle");victim.marks.doom=2;
 const hunterDef={...catalog.get("owner:1379")!,id:"fixture.soul-hunter-payer",identityKey:"fixture.soul-hunter-payer",printedAbilities:{diplomacy:6}};catalog.set(hunterDef.id,hunterDef);const hunter=injectCard(engine,HUMAN,hunterDef,"support"),hunter2=injectCard(engine,HUMAN,hunterDef,"support");
 if(id==="owner:1229" && sample)seat.ambassadorInstanceId=victim.id;
 const ambassador=engine.state.instances[seat.ambassadorInstanceId!];ambassador.marks.doom=2;
 const c=conflictFor(engine,host.id,id==="owner:1229"?"military":"diplomacy");c.initiatorSeat=["owner:1187","owner:1057"].includes(id)?NARN:HUMAN;c.commitments=[{instanceId:host.id,entryGeneration:host.entryGeneration,seatId:NARN,sideSeat:NARN,role:"oppose",sourceAbility:"diplomacy",asAbility:"diplomacy"},{instanceId:hunter.id,entryGeneration:hunter.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"}];
 host.marks.destiny=2;engine["markNeutralized"](host);host.neutralized=false;
 return {engine,catalog,definition,subject,seat,other,host,victim,hunter,hunter2,ambassador,c,body};
}
export type Setup=ReturnType<typeof setup>;
export function window(s:Setup){const lost=s.definition.id==="owner:1187";s.c.status="resolved";s.c.won=!lost;s.c.support=lost?0:10;s.c.opposition=lost?10:0;s.engine.state.pending=null;s.engine.state.phase="resolution";s.engine.state.substep="aftermath";s.engine.state.resolvingConflictId=s.c.id;s.engine.state.resolutionQueue=[s.c.id];s.engine.state.aftermathMarks=[];s.engine.state.cursor=0;s.engine["promptAftermath"]();}
export function attackForRenown(s:Setup,priorDamage=0){const fleetDef={...s.body,id:"fixture.renown-fleet",identityKey:"fixture.renown-fleet",primaryType:"fleet" as const,printedAbilities:{military:5},behaviorRefsByRuleset:{}};s.catalog.set(fleetDef.id,fleetDef);const victim=injectCard(s.engine,NARN,fleetDef,"support"),attackerDef={...fleetDef,id:"fixture.renown-attacker",identityKey:"fixture.renown-attacker",printedAbilities:{military:40}};s.catalog.set(attackerDef.id,attackerDef);const attacker=injectCard(s.engine,HUMAN,attackerDef,"support");victim.normalDamage=priorDamage;s.c.commitments.push({instanceId:victim.id,entryGeneration:victim.entryGeneration,seatId:NARN,sideSeat:NARN,role:"oppose",sourceAbility:"military",asAbility:"military"});must(chooseAction(s.engine,HUMAN,`attack:${attacker.id}:${victim.id}:${s.c.id}`));expect(s.engine.state.attackHistory?.at(-1)?.neutralized).toBe(true);return {attacker,victim};}
export function begin(s:Setup){let r=play(s.engine,HUMAN,`aftermath:${s.subject.id}`);if(r.ok && s.engine.state.pending?.resume.flow==="aftermath-target")r=play(s.engine,HUMAN,s.definition.id==="owner:1187"?`seat:${NARN}`:s.definition.id==="owner:1057"?s.host.id:s.ambassador.id);return r;}
export function select(s:Setup,ids:string[]){const p=s.engine.state.pending!;must(command(s.engine,HUMAN,"submitChoice",{decisionId:p.decisionId,optionIds:ids}));}
export function drain(s:Setup){for(let n=0;n<20 && s.engine.state.pending?.resume.flow==="discard-command-order";n++){const p=s.engine.state.pending;must(play(s.engine,p.chooserSeat,p.options[0].id));}}
export function clone(s:Setup){return new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,s.engine["deps"],JSON.parse(JSON.stringify(s.engine.snapshot())));}
export function probeCasualtyAftermath(d:CardDefinition,sample?:CardDefinition){const s=setup(d.id,sample);if(d.id==="owner:1229")attackForRenown(s);window(s);
 if(d.id==="owner:1057" && !s.engine["isTeep"](s.host)){expect(s.engine["aftermathTargets"](HUMAN,s.c,"any-participant",undefined,s.engine["behavior"](s.subject)!.aftermath)).not.toContain(s.host.id);return s;}
 must(begin(s));if(d.id==="owner:621"){select(s,[s.hunter.id]);expect(s.hunter.rotated).toBe(true);expect(s.engine["markTotal"](s.host,"destiny")).toBe(0);expect(s.engine["markTotal"](s.ambassador,"destiny")).toBeGreaterThanOrEqual(2);}
 if(d.id==="owner:872"){select(s,[s.victim.id]);if(s.engine.state.pending?.resume.stage==="marks")select(s,[`${s.ambassador.id}#1`]);drain(s);expect(s.engine.state.instances[s.victim.id].zone).toBe("discard");expect(s.engine["markTotal"](s.engine.state.instances[s.ambassador.id],"doom")).toBe(1);}
 if(d.id==="owner:1057"){expect(s.subject.zone).toBe("discard");const damage=s.engine.state.operations.filter(e=>e.aftermathPlayId===s.engine.state.aftermathPlays.find(p=>p.definitionId===d.id)?.id && e.kind==="damage").reduce((n,e)=>n+e.amount,0);const expected=Math.max(0,(s.c.casualtyNeutralizations??[]).reduce((n,e)=>n+(e.ability?e.printed[e.ability]??0:0),0)-(s.body.printedAbilities.psi??0));expect(damage).toBe(expected);}
 if(d.id==="owner:1187"){drain(s);expect(s.subject.enhancedFactionSeat).toBe(NARN);if(s.engine["race"](s.host)!==s.engine["race"](s.engine.state.instances[s.other.ambassadorInstanceId!]) && s.host.definitionId!=="owner:69")expect(s.engine.state.instances[s.host.id].zone).toBe("discard");}
 if(d.id==="owner:1229"){expect(s.subject.attachedTo).toBe(s.ambassador.id);expect(s.engine["markTotal"](s.ambassador,"destiny")).toBeGreaterThanOrEqual(1);}
 expect(invariantProblems(s.engine.state)).toEqual([]);const restored=clone(s);for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return s;
}
export {HUMAN,NARN,must,play,command,chooseAction,injectCard,currentAbility};
