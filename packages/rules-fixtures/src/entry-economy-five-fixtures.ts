import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,injectCard,must} from "./power-basis-card-fixtures";
import {commandTransformation} from "./transformation-five-fixtures";
export {HUMAN,NARN,injectCard,must};
export const entryEconomyIds=["owner:535","owner:800","owner:658","owner:682","owner:760"];
export function economySetup(id:string){
 const base=powerSetup(id,"hand"),e=base.engine,c=base.catalog;base.seat.influenceRating=40;base.other.influenceRating=20;base.host.marks={destiny:2};
 const definition:CardDefinition={...c.get("fixture.human.officer")!,id:"fixture.economy.corporate",name:"Fixture Corporate Visitor",startingAmbassador:false,primaryType:"character",printedRace:"Human",printedCost:2,printedMarks:{},printedAbilities:{diplomacy:5,intrigue:3,leadership:2},identityKey:"fixture.economy.corporate",personalityKey:null,identityClass:"limited",boldTraits:["Corporate."],subtypes:[],behaviorRefsByRuleset:{}};c.set(definition.id,definition);
 const target=injectCard(e,id==="owner:760"?NARN:HUMAN,definition,id==="owner:760"?"discard":"hand");target.marks={};
 const hunter=injectCard(e,HUMAN,c.get("owner:1379")!,"support");hunter.marks={};
 const fleet=injectCard(e,HUMAN,c.get("fixture.human.cruiser")!,"support");
 const gainSource=injectCard(e,NARN,c.get("fixture.event.gain-one")!,"hand");
 if(id==="owner:535")e["markNeutralized"](fleet);
 while(Object.values(e.state.instances).filter(x=>x.ownerSeat===HUMAN&&x.zone==="hand"&&![base.subject.id,target.id].includes(x.id)).length<3)injectCard(e,HUMAN,c.get("fixture.event.gain-one")!,"hand");
 for(const f of e.state.factions)e.state.preferences[f.seatId]={autoDeclineOptional:false};
 return {...base,targetId:target.id,hunterId:hunter.id,fleetId:fleet.id,gainId:gainSource.id,sourceId:base.subject.id,hostId:base.host.id,
 get subject():Engine["state"]["instances"][string]{return this.engine.state.instances[this.sourceId];},get target():Engine["state"]["instances"][string]{return this.engine.state.instances[this.targetId];},get hunter():Engine["state"]["instances"][string]{return this.engine.state.instances[this.hunterId];},get fleet():Engine["state"]["instances"][string]{return this.engine.state.instances[this.fleetId];},get gainSource():Engine["state"]["instances"][string]{return this.engine.state.instances[this.gainId];},get host():Engine["state"]["instances"][string]{return this.engine.state.instances[this.hostId];},get seat():Engine["state"]["factions"][number]{return this.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other():Engine["state"]["factions"][number]{return this.engine.state.factions.find(f=>f.seatId===NARN)!;}};
}
export type EconomySetup=ReturnType<typeof economySetup>;
export function choiceEconomy(s:EconomySetup,ids:string|string[]){const p=s.engine.state.pending!;return commandTransformation(s.engine,p.chooserSeat,"submitChoice",{decisionId:p.decisionId,optionIds:typeof ids==="string"?[ids]:ids});}
export function actionEconomy(s:EconomySetup,id:string,actor=HUMAN){const e=s.engine;e.state.phase="action";e.state.actionOpportunitySeat=actor;e.state.pending={decisionId:`economy-${e.state.nextSerial++}`,chooserSeat:actor,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",options:[{id,label:id}],min:1,max:1,resume:{flow:"action"}};return choiceEconomy(s,id);}
export function restartEconomy(s:EconomySetup){s.engine=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot())));}
export function settleEconomy(s:EconomySetup,restart=false){for(let i=0;i<50;i++){const p=s.engine.state.pending;if(!p||p.kind==="action"||p.kind==="aftermath")break;if(restart)restartEconomy(s);if(p.resume.flow==="entry-economy-choice")must(choiceEconomy(s,p.options.find(o=>o.id===s.targetId)?.id??p.options[0].id));else if(p.resume.flow==="entry-economy-cost")must(choiceEconomy(s,p.options.slice(0,p.min).map(o=>o.id)));else if(p.resume.flow==="event-rotation-cost")must(choiceEconomy(s,s.hunterId));else if(p.resume.flow==="target" && p.resume.mode==="event")must(choiceEconomy(s,p.options.find(o=>o.id===`seat:${NARN}` || o.id===s.other.ambassadorInstanceId)?.id??p.options[0].id));else if(p.resume.flow==="discard-command-order")must(choiceEconomy(s,p.options[0].id));else if(p.kind==="response"||p.resume.flow==="card-play-negation"||p.kind==="homeworld-bonus")must(choiceEconomy(s,"decline"));else break;}return s;}
export function gainEconomy(s:EconomySetup){must(actionEconomy(s,`play:${s.gainSource.id}`,NARN));settleEconomy(s);expect(s.other.influenceRating).toBe(21);return s;}
export function runEconomy(s:EconomySetup,restart=false){
 const id=s.definition.id;if(id==="owner:800")gainEconomy(s);
 const rating=s.seat.influenceRating,applied=s.seat.appliedInfluence,prior=s.engine.state.operations.length;
 must(actionEconomy(s,`play:${s.subject.id}`));settleEconomy(s,restart);
 expect(s.subject.zone).toBe("discard");
 if(id==="owner:535"){const grant=s.seat.scheduledInfluence!.find(g=>g.id.startsWith("for-good"))!;expect(grant.amount).toBe(4);s.engine["expireEndOfTurn"]();expect(grant.amount).toBe(6);expect(s.seat.influenceRating).toBe(rating);expect(s.seat.temporaryInfluence).toBe(0);}
 else if(id==="owner:800"){expect(s.seat.appliedInfluence-applied).toBe(5);expect(s.seat.influenceRating).toBe(rating+1);expect(s.other.influenceRating).toBe(20);}
 else if(id==="owner:658"){expect(s.target.zone).toBe("innerCircle");expect(s.target.lastEntryMethod).toBe("sponsor");expect(s.seat.appliedInfluence-applied).toBe(0);expect(Object.values(s.engine.state.instances).filter(c=>c.ownerSeat===HUMAN&&c.zone==="discard"&&c.id!==s.subject.id)).toHaveLength(2);}
 else if(id==="owner:682"){expect(s.target.zone).toBe("support");expect(s.target.lastEntryMethod).toBe("sponsor");expect(s.target.combatRestrictions?.some(r=>r.kind==="no-attack")).toBe(true);expect(s.target.temporaryUntilEndOfTurn).toBe(true);expect(s.seat.appliedInfluence-applied).toBe(5);expect(s.engine.state.visitorDiscounts).toContainEqual({identityKey:s.catalog.get(s.target.definitionId)!.identityKey,turn:s.engine.state.turn+1,amount:3});}
 else {expect(s.target.zone).toBe("support");expect(s.target.ownerSeat).toBe(NARN);expect(s.target.controllerSeat).toBe(HUMAN);expect(s.target.lastEntryMethod).toBe("returnToPlay");expect(s.hunter.rotated).toBe(true);expect(s.engine.state.borrowedDiscardCharacters?.some(b=>b.instanceId===s.target.id&&b.ownerSeat===NARN)).toBe(true);}
 expect(s.engine.state.operations.slice(prior).length).toBeGreaterThan(0);return s;
}
export function reverseEconomy(s:EconomySetup){const card=injectCard(s.engine,NARN,[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,"hand");must(actionEconomy(s,`play:${card.id}`,NARN));const record=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===s.subject.id)!;if(s.engine.state.pending?.options.some(o=>o.id===record.id))must(choiceEconomy(s,record.id));settleEconomy(s);return s;}
export function propertyEconomy(d:CardDefinition){const s=economySetup(d.id),e=s.engine,before=e.snapshot();runEconomy(s);const after={state:e.snapshot(),h:e.project(HUMAN),n:e.project(NARN)};expect(after.state).not.toEqual(before);e.restore(before);runEconomy(s);expect({state:e.snapshot(),h:e.project(HUMAN),n:e.project(NARN)}).toEqual(after);restartEconomy(s);expect(s.engine.project(HUMAN)).toEqual(after.h);expect(s.engine.project(NARN)).toEqual(after.n);}

export function probeEconomy(d:CardDefinition,peer?:CardDefinition){
 if(!peer)return runEconomy(economySetup(d.id));
 const s=economySetup(d.id);
 if(d.id==="owner:535"){
  const p=injectCard(s.engine,HUMAN,peer,"support");p.marks={};s.engine["markNeutralized"](p);must(actionEconomy(s,`play:${s.subject.id}`));settleEconomy(s);const grant=s.seat.scheduledInfluence!.find(g=>g.id.startsWith("for-good"))!;expect(grant.amount).toBe(4+2*(peer.printedMarks.destiny??0));s.engine["expireEndOfTurn"]();expect(grant.amount).toBe(8+2*(peer.printedMarks.destiny??0));return s;
 }
 if(d.id==="owner:658"){
  const p=injectCard(s.engine,HUMAN,peer,"hand");must(actionEconomy(s,`play:${s.subject.id}`));const choice=s.engine.state.pending!;expect(choice.resume.flow).toBe("entry-economy-cost");must(choiceEconomy(s,[p.id,choice.options.find(o=>o.id!==p.id)!.id]));settleEconomy(s);expect(p.zone).toBe("discard");expect(s.target.zone).toBe("innerCircle");expect(s.seat.appliedInfluence).toBe(0);return s;
 }
 if(d.id==="owner:800"){
  const p=injectCard(s.engine,NARN,peer,peer.primaryType==="agenda"?"agenda":"hand");p.faceDown=false;runEconomy(s);expect(p.zone).toBe(peer.primaryType==="agenda"?"agenda":"hand");expect(s.engine.state.operations.filter(o=>o.kind==="gainInfluence"&&o.sourceInstanceId===p.id)).toHaveLength(0);return s;
 }
 if(d.id==="owner:682"){
  const p=injectCard(s.engine,HUMAN,peer,"hand"),eligible=peer.printedRace==="Human"&&peer.identityClass==="limited"&&!peer.startingAmbassador&&peer.printedCost!==null;
  if(eligible){if(peer.id==="owner:34")s.host.marks.conspiracy=4;s.targetId=p.id;runEconomy(s);expect(p.zone).toBe("support");return s;}
  expect(s.engine["entryEconomyTargets"](HUMAN,s.subject,"visitor").some(c=>c.id===p.id)).toBe(false);runEconomy(s);expect(p.zone).toBe("hand");return s;
 }
 const p=injectCard(s.engine,NARN,peer,"discard");p.marks={};
 if(peer.name==="Delenn Transformed" || peer.name==="Drakh"){expect(s.engine["borrowSoulLegal"](HUMAN,p)).toBe(false);return runEconomy(s);}
 s.targetId=p.id;runEconomy(s);expect(p.controllerSeat).toBe(HUMAN);expect(p.ownerSeat).toBe(NARN);return s;
}
