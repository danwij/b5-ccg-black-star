import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {powerSetup,HUMAN,NARN,must,play,chooseAction,conflictFor,injectCard,powerOf} from "./power-basis-card-fixtures";
import {finishDiscardChoices} from "./discard-integration-fixtures";
export const conquestRefs:Record<string,string>={"owner:44":"contingency.age-of-conquest","owner:86":"enhancement.armed-resistance","owner:605":"contingency.ground-forces","owner:1248":"agenda.revenge","owner:1469":"agenda.terra-firma"};
export const conquestIds=Object.keys(conquestRefs);
export function conquestSetup(id="owner:44",hand=false){
 const s=powerSetup(id,hand?"hand":id==="owner:1248"||id==="owner:1469"?"agenda":"support");for(const [key,ref]of Object.entries(conquestRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
 s.seat.influenceRating=15;s.other.influenceRating=14;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;s.subject.faceDown=false;
 const location=injectCard(s.engine,id==="owner:86"?NARN:HUMAN,s.catalog.get("fixture.location.human-outpost")??[...s.catalog.values()].find(d=>d.primaryType==="location" && d.printedRace==="Human")!,"support");location.sponsoredBySeat=HUMAN;if(id==="owner:86")location.capturedFromSeat=HUMAN;
 const agenda=id==="owner:1248"||id==="owner:1469"?s.subject:injectCard(s.engine,HUMAN,s.catalog.get("owner:91")!,"agenda");agenda.faceDown=false;
 if(!hand && ["owner:44","owner:605","owner:86"].includes(id)){s.subject.attachedTo=id==="owner:44"?agenda.id:location.id;s.subject.faceDown=id!=="owner:86";}
 for(let n=0;n<6;n++)injectCard(s.engine,HUMAN,s.catalog.get("fixture.event.gain-one")!,"deck");
 const conflict=conflictFor(s.engine,s.host.id,"military");conflict.status="initiated";conflict.faceDown=false;conflict.targetLocationId=location.id;conflict.targetFactionSeat=location.controllerSeat;conflict.war=true;conflict.commitments=[];
 return {...s,get definition(){return s.catalog.get(id)!;},get subject(){return s.engine.state.instances[s.subject.id];},get host(){return s.engine.state.instances[s.host.id];},get location(){return s.engine.state.instances[location.id];},get agenda(){return s.engine.state.instances[agenda.id];},get conflict(){return s.engine.state.conflicts.find(c=>c.id===conflict.id)!;},get seat(){return s.engine.state.factions.find(f=>f.seatId===HUMAN)!;},get other(){return s.engine.state.factions.find(f=>f.seatId===NARN)!;}};
}
export type ConquestSetup=ReturnType<typeof conquestSetup>;
export function snapshotConquest(s:ConquestSetup){const restored=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},s.engine.snapshot());for(const seat of [HUMAN,NARN,"spectator"])expect(restored.project(seat)).toEqual(s.engine.project(seat));return restored;}
export function captureFor(s:ConquestSetup,location=s.location,actor=HUMAN){s.engine["transferControl"](location,actor,{asLocationCapture:true,captureMethod:"war",conflict:s.conflict});finishDiscardChoices(s.engine);s.engine["promptConquestResponse"]();}
export function military(s:ConquestSetup,card=s.location){return currentAbility(s.engine.state,card,s.catalog.get(card.definitionId)!,"military",s.catalog);}
export function probeConquest(definition:CardDefinition,peer?:CardDefinition){const s=conquestSetup(definition.id);
 if(peer){const target=injectCard(s.engine,HUMAN,peer,peer.primaryType==="agenda"?"agenda":"support");target.suppressed=true;if(definition.id==="owner:44" && peer.primaryType==="agenda")expect(s.engine["contingencyHosts"](HUMAN,s.subject,s.engine["behavior"](s.subject)!.contingency!).some(c=>c.id===target.id)).toBe(peer.behaviorRefsByRuleset["published-original-v1"]!=="agenda.imperialism");if(definition.id==="owner:86" && peer.primaryType!=="location")expect(s.engine["enhancementAttachmentLegal"](s.subject,target)).toBe(false);}
 if(definition.id==="owner:44"){s.location.controllerSeat=NARN;captureFor(s);must(play(s.engine,HUMAN,"reveal"));expect(s.subject.zone).toBe("discard");expect(s.seat.influenceRating).toBe(17);}
 if(definition.id==="owner:605"){const before=military(s);s.engine["promptConquestResponse"]();must(play(s.engine,HUMAN,"reveal"));expect(s.subject.convertedCardType).toBe("enhancement");expect(military(s)).toBe(before+10);}
 if(definition.id==="owner:86"){s.engine.state.phase="conflict";expect(s.engine["canDeclareRecapture"](HUMAN,s.subject)).toBe(true);}
 if(definition.id==="owner:1248"){expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(17);s.subject.suppressed=true;expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(15);}
 if(definition.id==="owner:1469"){const home=injectCard(s.engine,NARN,s.catalog.get("owner:427")!,"support");captureFor(s,home);expect(s.seat.influenceRating).toBe(17);}
 snapshotConquest(s);return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,currentAbility,powerOf,finishDiscardChoices};
