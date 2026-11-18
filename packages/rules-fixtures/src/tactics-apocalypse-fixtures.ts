import {expect} from "vitest";
import type {CardDefinition,MarkName} from "@b5/rules-api";
import {serviceSetup,put,pick,settle,action,HUMAN,NARN,chooseAction} from "./ongoing-twenty-fixtures";
import {serviceChoice,serviceRestart} from "./finite-services-five-fixtures";
export function apocalypseSetup(){const s=serviceSetup("owner:82");s.catalog.set("owner:82",{...s.catalog.get("owner:82")!,behaviorRefsByRuleset:{"published-original-v1":"enhancement.apocalypse-box"}});s.seat.influenceRating=12;s.other.influenceRating=10;return s;}
export function runApocalypse(s:ReturnType<typeof apocalypseSetup>,restart=false,peer?:CardDefinition,blockedStrife=false){
 const host=put(s,HUMAN,s.make("box-host","character",{diplomacy:6},[],blockedStrife?"character.minister-durano":undefined)),foreign=put(s,NARN,s.make("box-foreign-host","character",{diplomacy:4}));
 action(s,`sponsor:${s.subjectId}`);const before=s.seat.appliedInfluence;
 expect(s.engine.snapshot().pending?.options.some(o=>o.id===foreign.id)).toBe(false);
 expect(serviceChoice(s,foreign.id,restart).ok).toBe(false);
 expect(s.seat.appliedInfluence).toBe(before);
 settle(s,restart,host.id,s.hostId);expect(s.subject.attachedTo).toBe(host.id);expect(s.engine["markTotal"](s.engine.state.instances[host.id],"doom")).toBe(1);
 for(const old of s.engine["deck"](HUMAN))s.engine["moveZone"](old,"removed");
 const definitions:CardDefinition[]=[peer??s.make("box-peer","event",{}),{...s.make("box-destiny","event",{}),printedMarks:{destiny:2}},{...s.make("box-doom","event",{}),printedMarks:{doom:1}},{...s.make("box-conspiracy","event",{}),printedMarks:{conspiracy:1}},{...s.make("box-strife","event",{}),printedMarks:{strife:2}}];
 const prefix=definitions.map(d=>put(s,HUMAN,d,"deck"));s.engine["setDeckOrder"](HUMAN,prefix.map(c=>c.id));
 put(s,HUMAN,s.make("box-conflict-hold","conflict",{},[],"conflict.diplomacy"),"hand");
 s.engine.state.phase="draw";s.engine.state.pending=null;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);s.engine["offerBuy"](NARN);pick(s,"decline",restart);
 let activated=false;for(let n=0;n<50&&String(s.engine.state.phase)!=="conflict";n++){const p=s.engine.snapshot().pending;if(!p)break;const id=p.options.some(o=>o.id==="use")?"use":prefix.slice().reverse().find(c=>p.options.some(o=>o.id===c.id))?.id??p.options.find(o=>o.id==="decline")?.id??p.options[0].id;if(id==="use")activated=true;pick(s,id,restart);}
 expect(activated).toBe(true);expect(s.subject.rotated).toBe(true);
 for(const mark of ["destiny","doom","conspiracy","strife"] as MarkName[]){const expected=blockedStrife&&mark==="strife"?0:definitions.reduce((sum,d)=>sum+(d.printedMarks[mark]??0),0)+(mark==="doom"?1:0);expect(s.engine["markTotal"](s.engine.state.instances[host.id],mark),JSON.stringify({mark,host:s.engine.state.instances[host.id].marks,obligations:s.engine.state.apocalypsePurges,definitions:prefix.map(c=>s.catalog.get(c.definitionId)?.printedMarks),events:s.engine.state.events?.slice(-15)})).toBe(expected);}
 expect(s.engine.state.deckOrder[HUMAN].slice(0,5)).toEqual(prefix.map(c=>c.id).reverse());
 while(String(s.engine.state.phase)==="conflict")pick(s,"decline",restart);
 s.engine.state.passMarks=[];s.engine.state.cursor=0;s.engine["promptAction"](false);action(s,"pass");action(s,"pass",NARN);
 expect(s.engine.state.phase).toBe("draw");for(const mark of ["destiny","conspiracy","strife"] as const)expect(s.engine["markTotal"](s.engine.state.instances[host.id],mark)).toBe(0);
 expect(s.engine["markTotal"](s.engine.state.instances[host.id],"doom")).toBe(definitions.reduce((sum,d)=>sum+(d.printedMarks.doom??0),0)+1);
 return s;
}
export function probeApocalypse(d:CardDefinition,peer?:CardDefinition){return runApocalypse(apocalypseSetup(),false,peer);}
export function propertyApocalypse(d:CardDefinition){const s=apocalypseSetup(),before=s.engine.snapshot();runApocalypse(s);const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};s.engine.restore(before);runApocalypse(s);expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(after);serviceRestart(s);expect(s.engine.project(HUMAN)).toEqual(after.human);}
