import {getBehavior} from "@b5/card-behaviors";
import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor,command} from "./power-basis-card-fixtures";
export const councilFiveIds=["owner:15","owner:20","owner:369","owner:954","owner:1106"];
export function councilFiveSetup(id:string,peer?:CardDefinition){
 const s=powerSetup(id,"hand");s.seat.influenceRating=30;s.other.influenceRating=20;s.host.rotated=false;s.engine.state.babylon5Influence=7;
 const enemy=injectCard(s.engine,NARN,s.catalog.get("owner:1324")!,"support");
 const conflict=conflictFor(s.engine,enemy.id,"military");conflict.type="military";conflict.multiSide=false;
 let peerConflict:typeof conflict|undefined;if(peer?.primaryType==="conflict"){const origin=injectCard(s.engine,HUMAN,peer,"support"),behavior=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict;peerConflict={...structuredClone(conflict),id:`sample-${origin.id}`,cardInstanceId:origin.id,behaviorId:peer.behaviorRefsByRuleset["published-original-v1"],type:behavior?.conflictType??"diplomacy",multiSide:behavior?.multiSide??false,commitments:[]};s.engine.state.conflicts.push(peerConflict);}
 const definition=peer?.primaryType==="location"?peer:[...s.catalog.values()].find(c=>c.primaryType==="location" && c.printedRace==="Narn")!;
 const location=injectCard(s.engine,HUMAN,definition,"support");location.loyaltyRace="Narn";
 if(peer?.primaryType==="event")injectCard(s.engine,NARN,peer,"hand");
 const draw=injectCard(s.engine,HUMAN,s.catalog.get("owner:91")!,"deck");s.engine.state.deckOrder[HUMAN]=[draw.id];
 return {...s,enemy,conflict,peerConflict,location,draw};
}
export type CouncilFiveSetup=ReturnType<typeof councilFiveSetup>;
export function enterCouncilFive(s:CouncilFiveSetup){
 if(s.definition.primaryType==="event")return;
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
 if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));
 expect(s.subject.zone).toBe("support");s.host.rotated=false;
}
export function beginCouncilFive(s:CouncilFiveSetup,actor=HUMAN){
 must(chooseAction(s.engine,actor,s.definition.primaryType==="event"?`play:${s.subject.id}`:`council-call:${s.subject.id}`));
 if(s.engine.state.pending?.resume.flow==="council-location")must(play(s.engine,actor,s.location.id));
}
export function settleCouncilFive(s:CouncilFiveSetup,ballots:Record<string,string>={[HUMAN]:"yes",[NARN]:"yes"}){
 for(let n=0;n<60;n++){const p=s.engine.state.pending;if(!p)break;
 if(p.resume.flow==="council-vote-order")must(play(s.engine,p.chooserSeat,p.options[0].id));
 else if(p.resume.flow==="vote")must(play(s.engine,p.chooserSeat,ballots[p.chooserSeat]??"abstain"));
 else if(p.resume.flow==="response" && ["duringCouncilVote","councilVotePassed"].includes(String(p.resume.trigger)))must(play(s.engine,p.chooserSeat,"decline"));
 else break;
 }
 expect(s.engine.state.councilVoteEffect).toBeUndefined();
}
export function councilFiveSnapshot(s:CouncilFiveSetup){const engine=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const actor of [HUMAN,NARN,"spectator"])expect(engine.project(actor)).toEqual(s.engine.project(actor));return engine;}
export function reverseCouncilEvent(s:CouncilFiveSetup){const record=s.engine.state.eventPlays.find(e=>e.sourceInstanceId===s.subject.id)!,def=[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,card=injectCard(s.engine,NARN,def,"hand");s.other.influenceRating=80;must(chooseAction(s.engine,NARN,`play:${card.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,record.id));expect(record.reversed).toBe(true);return record;}
export function probeCouncilFive(definition:CardDefinition,peer?:CardDefinition){
 const s=councilFiveSetup(definition.id,peer);enterCouncilFive(s);beginCouncilFive(s);settleCouncilFive(s);
 if(peer && definition.id==="owner:954"){const target=injectCard(s.engine,HUMAN,peer,"support");expect(s.engine["canParticipate"](target,s.conflict,"support")).toBe(false);}
 if(peer?.primaryType==="event" && definition.id==="owner:1106"){const t=councilFiveSetup(definition.id,peer);enterCouncilFive(t);expect(t.engine["eventHostProtected"](NARN,t.subject.id,"enhancement")).toBe(true);}
 if(s.peerConflict && ["owner:15","owner:20"].includes(definition.id)){const eligible=s.peerConflict.type==="military" && !s.peerConflict.multiSide;expect(s.peerConflict.strengthAdjustments??[]).toHaveLength(eligible?1:0);}
 if(definition.id==="owner:15")expect(s.conflict.strengthAdjustments).toEqual(expect.arrayContaining([expect.objectContaining({role:"oppose",amount:4})]));
 if(definition.id==="owner:20")expect(s.conflict.strengthAdjustments).toEqual(expect.arrayContaining([expect.objectContaining({role:"oppose",amount:7})]));
 if(definition.id==="owner:369"){expect(s.engine["race"](s.location)).toBe("Human");expect(s.engine.state.babylon5Influence).toBe(8);}
 if(definition.id==="owner:954"){expect(s.seat.scheduledInfluence).toEqual(expect.arrayContaining([expect.objectContaining({turn:s.engine.state.turn+1,amount:4})]));expect(s.engine.state.participationEffects).toEqual(expect.arrayContaining([expect.objectContaining({kind:"global-entry-ban"})]));}
 if(definition.id==="owner:1106"){expect(s.subject.zone).toBe("discard");expect(s.draw.zone).toBe("hand");}
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,conflictFor,command};
