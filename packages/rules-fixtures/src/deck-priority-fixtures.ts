import { OWNER_POOL } from "@b5/card-catalog";
import { DECK_PRIORITY_BINDINGS } from "../../card-catalog/src/deck-priority-bindings";
import type { CardDefinition } from "@b5/rules-api";
import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {getBehavior} from "@b5/card-behaviors";
import {injectCard} from "./card-matrix/inject";
import {NARN,factionOf} from "./helpers";
import {applyDevelopmentInfluence,spendable,developmentSpendable} from "../../engine-kernel/src/stats";
import { factionStatSetup, statPeer } from "./faction-stat-fixtures";
import { HUMAN, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";

export const priorityCard=(id:string)=>OWNER_POOL.find(c=>c.id===id)!;
export function prioritySetup(id:string){
 const s=factionStatSetup(id), binding=DECK_PRIORITY_BINDINGS.find(c=>c.id===id)!;
 const definition:CardDefinition={...s.definition,behaviorRefsByRuleset:{...s.definition.behaviorRefsByRuleset,[s.engine.state.manifest.rulesetId]:binding.behaviorId}};
 s.engine["deps"].catalog.set(id,definition);
 return {...s,definition};
}
export {statPeer};
export function enterPriority(s:ReturnType<typeof prioritySetup>,hostId?:string,protectedId?:string){
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
 for(let n=0;n<8 && (s.subject.zone==="hand" || s.engine.state.pending?.resume.flow==="attach-enhancement");n++){
  const p=s.engine.state.pending;if(!p)break;
  const id=p.options.some(o=>o.id===s.sponsor.id)&&p.resume.flow==="sponsor-pick"?s.sponsor.id:hostId&&p.options.some(o=>o.id===hostId)?hostId:p.options[0].id;
  must(play(s.engine,HUMAN,id));
 }
 if(protectedId && s.engine.state.pending?.options.some(o=>o.id===protectedId))must(play(s.engine,HUMAN,protectedId));
}
export function priorityAftermath(s:ReturnType<typeof prioritySetup>,host:ReturnType<typeof statPeer>,won=true,configure?:(c:ReturnType<typeof conflictFor>)=>void){
 const c=conflictFor(s.engine,host.id);c.commitments[0].role="support";c.commitments[0].entryGeneration=host.entryGeneration;c.won=won;c.status="resolved";
 configure?.(c);
 s.engine.state.phase="resolution";s.engine.state.substep="aftermath";s.engine.state.resolutionQueue=[c.id];s.engine.state.resolvingConflictId=c.id;s.engine.state.cursor=0;
 s.engine.state.preferences[HUMAN].autoDeclineOptional=false;
 s.engine.state.pending={decisionId:`priority-after-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:s.definition.name}],min:1,max:1,resume:{flow:"aftermath"}};
 must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="aftermath-target")must(play(s.engine,HUMAN,s.definition.id==="owner:1594"?`seat:${HUMAN}`:host.id));return c;
}

export const priorityIds=DECK_PRIORITY_BINDINGS.map(c=>c.id) as string[];
const use=(s:ReturnType<typeof prioritySetup>,target?:string,choice?:string)=>{
 must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));
 if(choice && s.engine.state.pending?.resume.flow==="activate-choice")must(play(s.engine,HUMAN,choice));
 if(target && s.engine.state.pending?.options.some(o=>o.id===target))must(play(s.engine,HUMAN,target));
};
/** Native canonical path plus a separately injected, sampled printing at its real filter. */
export function probeDeckPriority(definition:CardDefinition,counterpart?:CardDefinition){
 const s=prioritySetup(definition.id),e=s.engine;
 const rating=(c=s.sponsor,ability:"diplomacy"|"intrigue"|"psi"|"military"="diplomacy")=>currentAbility(e.state,c,e["def"](c),ability,e["deps"].catalog);
 let sample=counterpart?injectCard(e,HUMAN,counterpart,"hand"):undefined;
 const sampleEntry=()=>{if(sample)sample.zone=counterpart!.primaryType==="agenda"?"agenda":"support";};
 if(sample)sample.marks={};
 // Do not accidentally trigger a sampled passive while setting up the canonical action.
 if(sample){sample.faceDown=true;sample.suppressed=true;}
 if(definition.id==="owner:1309"){
  const host=statPeer(s,"Human","character",20,HUMAN),protectedCard=statPeer(s,"Human","character",20,HUMAN),attacker=statPeer(s,"Narn","character",5,NARN);
  enterPriority(s,host.id,protectedCard.id);expect(s.subject.protectedCharacter?.id).toBe(protectedCard.id);
  const c=conflictFor(e,protectedCard.id,"intrigue");must(chooseAction(e,NARN,`attack:${attacker.id}:${protectedCard.id}:${c.id}`));
  if(e.state.pending?.resume.flow==="damage-protection")must(play(e,HUMAN,`${s.subject.id}|${host.id}`));
  expect(protectedCard.normalDamage).toBe(0);expect(host.normalDamage).toBe(5);expect(host.rotated).toBe(false);
  if(sample){sampleEntry();expect(e["enhancementAttachmentLegal"](s.subject,sample)).toBe(counterpart!.primaryType==="character");}
 }else if(definition.id==="owner:415"){
  enterPriority(s);const host=statPeer(s,"Human","character",8,HUMAN),c=conflictFor(e,host.id,"psi");c.commitments[0].role="support";use(s,host.id);expect(rating(host,"psi")).toBe(8);expect(e["contribution"](c.commitments[0],c)).toBe(12);
  if(sample){sampleEntry();const a=getBehavior("enhancement.drop-your-barriers")!.enhancement!.activated!;const legal=e["activatedTargetLegal"](HUMAN,s.subject,a,sample);expect(legal).toBe(counterpart!.primaryType==="character" && e["isTeep"](sample) && rating(sample,"psi")>=7);}
 }else if(definition.id==="owner:311"){
  enterPriority(s);s.sponsor.marks.shadow=8;e.state.shadowInfluence=2;const eventDef=[...e["deps"].catalog.values()].find(c=>c.name==="Shadow Strike")!,event=injectCard(e,HUMAN,eventDef,"hand"),fleet=statPeer(s,"Narn","fleet",6,NARN);must(chooseAction(e,HUMAN,`play:${event.id}`));must(play(e,HUMAN,"marks"));if(e.state.pending?.options.some(o=>o.id===fleet.id))must(play(e,HUMAN,fleet.id));expect(fleet.neutralized).toBe(true);expect(e.state.shadowInfluence).toBe(2);
  if(sample && counterpart!.primaryType==="agenda")expect(e["playShadowInfluence"](HUMAN,sample,true)).toBe(2);
 }else if(definition.id==="owner:1263"){
  const host=statPeer(s,"Non-Aligned","character",5,HUMAN);e["deps"].catalog.set(host.definitionId,{...e["def"](host),boldTraits:["Drazi Ambassador"]});e.state.babylon5Influence=99;enterPriority(s);use(s,host.id,"promote");expect(host.zone).toBe("innerCircle");expect(s.sponsor.rotated).toBe(false);
  if(sample){const a=getBehavior("agenda.rule-by-the-masses")!.agenda!.activatedChoices![0];expect(e["activatedTargetLegal"](HUMAN,s.subject,a,sample)).toBe(counterpart!.primaryType==="character" && sample.zone==="support" && e["race"](sample)==="Non-Aligned" && e["speciesAmbassador"](sample) && !e["promotionRestriction"](sample));}
 }else if(definition.id==="owner:783"){
  const host=statPeer(s,"Non-Aligned","character",5,HUMAN);host.zone="innerCircle";e["deps"].catalog.set(host.definitionId,{...e["def"](host),boldTraits:["Vree Ambassador"]});enterPriority(s,host.id);expect(s.seat.ambassadorInstanceId).toBe(host.id);expect(rating(host,"intrigue")).toBe(7);
  if(sample){sample.zone=counterpart!.primaryType==="character"?"innerCircle":sample.zone;const expected=counterpart!.primaryType==="character" && e["race"](sample)==="Non-Aligned" && e["speciesAmbassador"](sample) && !e["crusadeProtected"](sample);expect(e["enhancementAttachmentLegal"](s.subject,sample)).toBe(expected);}
 }else if(definition.id==="owner:68"){
  const host=statPeer(s,"Minbari","character",5,HUMAN),leader=statPeer(s,"Minbari","character",4,NARN),fleet=statPeer(s,"Minbari","fleet",6,NARN);e["deps"].catalog.set(host.definitionId,{...e["def"](host),boldTraits:["Warrior Caste"]});enterPriority(s,host.id);leader.leaderOf=fleet.id;leader.rotated=true;must(chooseAction(e,HUMAN,`alyt:${host.id}:${fleet.id}`));expect(rating(fleet,"military")).toBe(13);if(sample && counterpart!.primaryType!=="character")expect(e["enhancementAttachmentLegal"](s.subject,sample)).toBe(false);
 }else if(definition.id==="owner:594"){
  s.seat.appliedInfluence=50;e.state.babylon5Influence=4;must(chooseAction(e,HUMAN,`play:${s.subject.id}`));must(play(e,HUMAN,"4"));expect(spendable(s.seat)).toBe(0);expect(developmentSpendable(s.seat)).toBe(4);expect(applyDevelopmentInfluence(s.seat,3)).toBeNull();expect(developmentSpendable(s.seat)).toBe(1);
  if(sample){sample.normalDamage=2;if(counterpart!.primaryType!=="fleet")expect(e["canRepair"](s.seat,sample)).toBe(false);}
 }else if(definition.id==="owner:1022"){
  const host=statPeer(s,"Human","character",5,HUMAN);priorityAftermath(s,host);expect(host.zone).toBe("innerCircle");e.state.phase="action";e.state.turn++;use(s);expect(s.subject.zone).toBe("hand");expect(host.zone).toBe("innerCircle");
  if(sample && counterpart!.primaryType!=="character"){const effect=getBehavior("aftermath.now-hes-ready")!.aftermath!,c=conflictFor(e,sample.id);expect(e["aftermathTargets"](HUMAN,c,effect.target!,undefined,effect)).not.toContain(sample.id);}
 }else if(definition.id==="owner:1594"){
  const host=statPeer(s,"Human","character",5,HUMAN);priorityAftermath(s,host);e.state.phase="action";const c=conflictFor(e,host.id);c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;c.commitments=[];use(s,c.id);expect(e["conflictIsContested"](c)).toBe(true);expect(e["conflictStrength"](c).opposition).toBe(1);
  if(sample){const entry={instanceId:sample.id,entryGeneration:sample.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support" as const,sourceAbility:"diplomacy" as const,asAbility:"diplomacy" as const};c.commitments.push(entry);expect(e["isSpeciesMember"](sample,"Drazi")).toBe(counterpart!.printedRace==="Non-Aligned" && e["isSpeciesMember"](sample,"Drazi"));}
 }else if(definition.id==="owner:1116"){
  enterPriority(s);sampleEntry();const host=sample && counterpart!.primaryType==="character"?sample:statPeer(s,"Human","character",5,HUMAN),before=s.seat.influenceRating;use(s,host.id);expect(s.seat.influenceRating).toBe(before-1);expect(e.state.participationPolicies?.at(-1)?.targetId).toBe(host.id);
  if(sample && counterpart!.primaryType!=="character")expect(e["activatedTargetLegal"](HUMAN,s.subject,getBehavior("group.power-brokers")!.group!.activated!,sample)).toBe(false);
 }else if(definition.id==="owner:1235"){
  s.seat.psiCorps=true;enterPriority(s);const d=priorityCard("owner:1022"),binding=DECK_PRIORITY_BINDINGS.find(c=>c.id===d.id)!;e["deps"].catalog.set(d.id,{...d,behaviorRefsByRuleset:{[e.state.manifest.rulesetId]:binding.behaviorId}});const moved=injectCard(e,HUMAN,d,"hand"),old=statPeer(s,"Human","character",5,HUMAN),host=statPeer(s,"Human","character",5,HUMAN);priorityAftermath({...s,subject:moved,definition:d},old);e.state.phase="action";use(s,moved.id);if(e.state.pending?.resume.flow==="reprogram-host")must(play(e,HUMAN,host.id));expect(moved.attachedTo).toBe(host.id);expect(old.zone).toBe("support");expect(host.zone).toBe("innerCircle");
  if(sample && counterpart!.primaryType!=="aftermath")expect(e["reprogramHosts"](HUMAN,sample)).toEqual([]);
 }else if(definition.id==="owner:1130"){
  const clarkDef=[...e["deps"].catalog.values()].find(c=>c.name==="William Morgan Clark")!,clark=injectCard(e,HUMAN,clarkDef,"support");s.sponsor.marks.shadow=3;while(Object.values(e.state.instances).filter(c=>c.controllerSeat===HUMAN && c.zone==="innerCircle" && e["def"](c).primaryType==="character").length<4)statPeer(s,"Human","character",3,HUMAN).zone="innerCircle";const baseline=rating(clark);enterPriority(s);expect(rating(clark)).toBe(baseline+5);expect(e["effectiveBoldTraits"](clark)).toContain("Earth Alliance President");e["removeInstance"](s.subject,"discard");expect(s.subject.zone).toBe("support");if(sample && counterpart!.name!=="William Morgan Clark")expect(e["effectiveBoldTraits"](sample)).not.toContain("Earth Alliance President");
 }else if(definition.id==="owner:1452"){
  const d=[...e["deps"].catalog.values()].find(c=>c.name==="Power Politics")!,agenda=injectCard(e,HUMAN,d,"agenda");s.seat.unrest=1;enterPriority(s,agenda.id);s.sponsor.rotated=false;e.state.phase="conflict";s.seat.conflictDeclared=false;e.state.cursor=0;e["promptConflict"]();const option=e.state.pending!.options.find(o=>o.id.startsWith("team-player:"))!;must(play(e,HUMAN,option.id));expect(e["agendaDeclarationCost"](agenda)).toBeLessThan(9);if(sample){sampleEntry();expect(e["enhancementAttachmentLegal"](s.subject,sample)).toBe(counterpart!.primaryType==="agenda" && Boolean(getBehavior(counterpart!.behaviorRefsByRuleset[e.state.manifest.rulesetId])?.agenda?.declarationConflict?.cost));}
 }else if(definition.id==="owner:1377"){
  const before=e["hand"](HUMAN).length;enterPriority(s,s.sponsor.id);expect(s.subject.designatedPlayer?.seatId).toBe(NARN);expect(e["hand"](HUMAN)).toHaveLength(before);if(sample && !["character","fleet","location"].includes(counterpart!.primaryType)){const before=e.state.airRestorationOffers?.length??0;e["otherLoyalCardSponsored"](HUMAN,sample);expect(e.state.airRestorationOffers?.length??0).toBe(before);}
 }else throw new Error(`Missing priority probe for ${definition.id}`);
 const restored=new Engine(e.state.matchId,e.state.manifest,[],7,e["deps"],e.snapshot());expect(restored.snapshot()).toEqual(e.snapshot());
 return s;
}
