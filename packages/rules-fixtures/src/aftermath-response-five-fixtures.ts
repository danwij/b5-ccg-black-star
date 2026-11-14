import {expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {aftermathActionSetup,HUMAN,NARN,must,play,injectCard,statPeer,OWNER_POOL} from "./aftermath-action-fixtures";
export {HUMAN,NARN,must,play,injectCard,OWNER_POOL};
function commandChoice(engine:Engine,actor:string,id:string){const p=engine.state.pending!;return engine.apply(actor,{matchId:engine.state.matchId,commandId:`response-${engine.state.nextSerial}-${p.decisionId}-${Object.keys(engine.state.receipts).length}`,expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[id]}});}
export function chooseAction(engine:Engine,actor:string,id:string){engine.state.pending={decisionId:`response-action-${engine.state.nextSerial++}`,chooserSeat:actor,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",options:[{id,label:id}],min:1,max:1,resume:{flow:"action"}};return commandChoice(engine,actor,id);}

export const aftermathResponseIds=["owner:142","owner:788","owner:1215","owner:1274","owner:1575"];
export function responseSetup(id:string,peer?:CardDefinition){
 const s=aftermathActionSetup(id,peer?.primaryType==="character"?peer:undefined),catalog=s.engine["deps"].catalog;
 s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;
 s.seat.influenceRating=90;s.seat.appliedInfluence=0;const other=s.engine.state.factions.find(f=>f.seatId===NARN)!;other.influenceRating=90;other.appliedInfluence=0;
 s.host.continuous.push({ability:"leadership",amount:30,until:"permanent",sourceId:s.host.id,createsPsi:false});
 if(id==="owner:142" || id==="owner:1575"){s.host.continuous.push({ability:"psi",amount:21,until:"permanent",sourceId:s.host.id,createsPsi:true});s.conflict.commitments=s.conflict.commitments.filter(e=>e.instanceId===s.host.id);s.conflict.commitments[0].sourceAbility="psi";s.conflict.commitments[0].asAbility=id==="owner:142"?"psi":"diplomacy";}
 if(id==="owner:142")s.conflict.type="psi";
 if(id==="owner:788" || id==="owner:1215")s.conflict.won=false;
 if(id==="owner:788" || id==="owner:1274"){s.host.zone="innerCircle";s.seat.ambassadorInstanceId=s.host.id;}
 if(id==="owner:1274"){s.conflict.type="military";s.conflict.war=true;s.conflict.initiatorSeat=NARN;s.conflict.targetFactionSeat=HUMAN;s.conflict.commitments.forEach(e=>e.role="oppose");s.engine.state.babylon5Influence=7;}
 if(id==="owner:1575")s.sponsor.marks.strife=3;
 const actual=peer?.primaryType==="fleet"?injectCard(s.engine,HUMAN,peer,"support"):undefined;if(actual)actual.continuous.push({ability:"military",amount:30,until:"permanent",sourceId:actual.id,createsPsi:false});
 const payer=peer?.primaryType==="character"?s.host:s.sponsor;payer.rotated=false;payer.continuous.push({ability:"diplomacy",amount:10,until:"permanent",sourceId:payer.id,createsPsi:false});
 return {...s,catalog,payer,actual,hostId:s.host.id,subjectId:s.subject.id,participants:structuredClone(s.conflict.commitments)};
}
export type ResponseSetup=ReturnType<typeof responseSetup>;
export function refreshResponse(s:ResponseSetup){s.subject=s.engine.state.instances[s.subjectId];s.host=s.engine.state.instances[s.hostId];s.payer=s.engine.state.instances[s.payer.id];s.sponsor=s.engine.state.instances[s.sponsor.id];s.seat=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;s.conflict=s.engine.state.conflicts.find(c=>c.id===s.conflict.id)!;}
export function respond(s:ResponseSetup,choice:string){const p=s.engine.state.pending!;const result=commandChoice(s.engine,p.chooserSeat,choice);refreshResponse(s);return result;}
export function restartResponse(s:ResponseSetup){s.engine=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot())));refreshResponse(s);}
export function playResponse(s:ResponseSetup){
 const e=s.engine;e.state.phase="resolution";e.state.substep="aftermath";e.state.resolvingConflictId=s.conflict.id;e.state.aftermathMarks=[];e.state.cursor=e["turnOrder"]().indexOf(HUMAN);e.state.pending=null;e["promptAftermath"]();
 must(respond(s,`aftermath:${s.subject.id}`));if(e.snapshot().pending?.resume.flow==="aftermath-target")must(respond(s,s.definition.id==="owner:1215"?`seat:${HUMAN}`:s.host.id));return s;
}
export function pressure(s:ResponseSetup,actor=HUMAN,ability:AbilityName="diplomacy",amount=2,restart=false){s.engine.state.phase="action";s.engine.state.substep="action";s.engine.state.actionOpportunitySeat=actor;must(chooseAction(s.engine,actor,`vulnerable:${s.subject.id}`));if(restart)restartResponse(s);must(respond(s,ability));if(restart)restartResponse(s);must(respond(s,String(amount)));return s;}
export function laterWin(s:ResponseSetup){const previous=s.conflict,clone=structuredClone(previous);clone.id=`response-later-${s.engine.state.nextSerial++}`;clone.commitments=structuredClone(s.participants);clone.type=s.actual?"military":"diplomacy";clone.initiatorSeat=HUMAN;clone.won=true;clone.status="resolved";s.engine.state.conflicts.push(clone);s.conflict=clone;if(s.actual){clone.commitments=[];clone.status="initiated";clone.won=null;s.actual.rotated=false;s.engine.state.phase="action";must(chooseAction(s.engine,HUMAN,`support:${s.actual.id}:${clone.id}`));while(s.engine.state.pending?.kind==="response")must(respond(s,"decline"));clone.status="resolved";clone.won=true;}s.engine.state.phase="resolution";s.engine.state.substep="resolve";s.engine.state.resolvingConflictId=clone.id;s.engine.state.pending=null;s.engine["continueResolvedConflict"](clone);return clone;}
export function responseProbe(d:CardDefinition,peer?:CardDefinition){
 const s=responseSetup(d.id,peer);playResponse(s);
 if(d.id==="owner:142"){expect(s.subject.attachedTo).toBe(s.host.id);laterWin(s);expect(s.engine.snapshot().pending?.resume.flow).toBe("rose-killer");const target=s.actual??s.host,before=target.normalDamage;must(respond(s,target.id));expect(s.engine.state.instances[target.id].normalDamage-before).toBe(5);expect(s.subject.zone).toBe("discard");}
 else if(d.id==="owner:788"){expect(s.subject.attachedTo).toBe(s.host.id);const before=currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"diplomacy",s.catalog),paid=s.seat.appliedInfluence;pressure(s,NARN);expect(currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"diplomacy",s.catalog)).toBe(Math.max(0,before-2));expect(s.engine.state.factions.find(f=>f.seatId===NARN)!.appliedInfluence).toBe(6);expect(s.seat.appliedInfluence).toBe(paid);}
 else if(d.id==="owner:1215"){expect(s.engine.snapshot().pending?.resume.flow).toBe("red-tape");must(respond(s,peer?.primaryType==="character"?s.payer.id:"influence"));expect(s.subject.zone).toBe("hand");if(peer?.primaryType==="character")expect(s.payer.rotated).toBe(true);else expect(s.seat.appliedInfluence).toBe(3);const before=Object.values(s.engine.state.instances).filter(c=>c.ownerSeat===HUMAN&&c.zone==="hand").length;s.engine.state.phase="draw";s.engine["requiredDraw"](HUMAN);expect(Object.values(s.engine.state.instances).filter(c=>c.ownerSeat===HUMAN&&c.zone==="hand")).toHaveLength(before);expect(s.engine.state.pending?.chooserSeat!==HUMAN || s.engine.snapshot().pending?.resume.flow!=="buy").toBe(true);}
 else if(d.id==="owner:1274"){expect(s.host.effectCounters?.sanctuary).toBe(7);const before=s.host.normalDamage;s.engine["damage"](s.host,10,false);expect(s.host.normalDamage-before).toBe(3);expect(s.subject.zone).toBe("discard");}
 else {const marks=Object.values(s.engine.state.instances).filter(c=>c.controllerSeat===HUMAN&&["support","innerCircle","agenda"].includes(c.zone)).reduce((n,c)=>n+(c.marks.strife??0)+(s.catalog.get(c.definitionId)!.printedMarks.strife??0),0);expect(s.host.normalDamage).toBe(marks);expect(marks).toBeGreaterThanOrEqual(3);expect(s.subject.zone).toBe("discard");}
 return s;
}
export function responseProperty(d:CardDefinition){const s=responseSetup(d.id),before=s.engine.snapshot(),originalConflictId=s.conflict.id;const run=()=>{playResponse(s);if(d.id==="owner:142"){laterWin(s);must(respond(s,s.host.id));}if(d.id==="owner:788")pressure(s,NARN,"diplomacy",2,true);if(d.id==="owner:1215"){restartResponse(s);must(respond(s,"influence"));}};run();const after={state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)};expect(after.state).not.toEqual(before);s.engine.restore(before);s.conflict=s.engine.state.conflicts.find(c=>c.id===originalConflictId)!;refreshResponse(s);run();expect({state:s.engine.snapshot(),h:s.engine.project(HUMAN),n:s.engine.project(NARN)}).toEqual(after);restartResponse(s);expect(s.engine.project(HUMAN)).toEqual(after.h);expect(s.engine.project(NARN)).toEqual(after.n);}
