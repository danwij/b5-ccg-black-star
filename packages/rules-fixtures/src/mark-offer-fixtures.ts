import {expect} from "vitest";
import type {CardDefinition} from "@b5/rules-api";
import {command} from "./helpers";
import {powerSetup,HUMAN,NARN,injectCard,must,chooseAction} from "./power-basis-card-fixtures";
export function play(engine:ReturnType<typeof powerSetup>["engine"],seatId:string,options:string|string[]){return command(engine,seatId,"submitChoice",{decisionId:engine.state.pending!.decisionId,optionIds:Array.isArray(options)?options:[options]});}
export const markEventRefs:Record<string,string>={"owner:230":"event.cheat-fate","owner:876":"event.mass-rioting","owner:1388":"event.spread-unrest","owner:1681":"event.what-do-you-want","owner:1686":"event.who-are-you"};
export const markOfferIds=Object.keys(markEventRefs);
export function markSetup(id:string){const s=powerSetup(id,"hand");s.engine.state.shadowInfluence=0;s.engine.state.vorlonInfluence=0;s.catalog.set(id,{...s.definition,behaviorRefsByRuleset:{"published-original-v1":markEventRefs[id]}});for(const f of s.engine.state.factions)s.engine.state.preferences[f.seatId]={autoDeclineOptional:false};return {...s,get subject(){return s.engine.state.instances[s.subject.id]},get host(){return s.engine.state.instances[s.host.id]},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!}};}
export function begin(s:ReturnType<typeof markSetup>){must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));}
export function offers(s:ReturnType<typeof markSetup>,accepted:string[]){while(s.engine.state.pending?.resume.stage==="ambassador-offer"){const who=s.engine.state.pending.chooserSeat;must(play(s.engine,who,accepted.includes(who)?"accept":"decline"));}}
export function purge(s:ReturnType<typeof markSetup>,source:string,amount:number,tokens:string[]){begin(s);must(play(s.engine,HUMAN,source));if(s.engine.state.pending?.resume.stage==="destiny-amount")must(play(s.engine,HUMAN,String(amount)));if(s.engine.state.pending?.resume.stage==="targets")must(play(s.engine,HUMAN,tokens));}
export function probeMarkOffer(definition:CardDefinition,peer?:CardDefinition){const s=markSetup(definition.id);
 const character=peer?.primaryType==="character"?injectCard(s.engine,definition.id==="owner:1681"||definition.id==="owner:1686"?NARN:HUMAN,peer,"support"):s.host;character.marks={};
 if(definition.id==="owner:230"){character.marks.destiny=2;character.marks.doom=4;const before=s.engine["markTotal"](character,"doom");purge(s,character.id,1,[`${character.id}#1`,`${character.id}#2`]);expect(s.engine["markTotal"](character,"doom")).toBe(before-2);expect(character.marks.destiny).toBe(1);
 }else if(definition.id==="owner:876"){s.seat.unrest=4;s.other.unrest=5;begin(s);must(play(s.engine,HUMAN,"influence"));expect(s.seat.influenceRating).toBe(29);expect(s.other.influenceRating).toBe(7);
 }else if(definition.id==="owner:1388"){s.host.marks.shadow=3;s.engine.state.shadowInfluence=14;begin(s);expect(s.other.unrest).toBe(2);expect(s.seat.unrest).toBe(1);
 }else{if(peer?.primaryType==="character")s.other.ambassadorInstanceId=character.id;const mark=definition.id==="owner:1681"?"shadow":"vorlon",ambassador=s.engine.state.instances[s.other.ambassadorInstanceId!],allowed=s.engine["markCompatible"](s.other,mark)&&s.engine["markGainAllowed"](ambassador,mark);begin(s);offers(s,[NARN]);expect(ambassador.marks[mark]??0).toBe(allowed?1:0);expect(s.host.rotated).toBe(false);expect(s.engine.state[mark==="shadow"?"shadowInfluence":"vorlonInfluence"]).toBe(allowed?1:0);}
 return s;
}
export {HUMAN,NARN,injectCard,must,chooseAction};
