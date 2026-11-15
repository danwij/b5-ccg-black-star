import {getBehavior} from "@b5/card-behaviors";
import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import type {CardDefinition} from "@b5/rules-api";
import {startAction,HUMAN,NARN,must,play,command,factionOf} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
export {HUMAN,NARN,must,play,command,chooseAction,injectCard};
export function coordinatedSetup(values=[4,3,6],first=[false,false,false]){
 const engine=startAction(),catalog=engine["deps"].catalog,base=catalog.get("fixture.human.cruiser")!;
 catalog.set("owner:280",{...catalog.get("owner:280")!,behaviorRefsByRuleset:{"published-original-v1":"event.coordinated-fire"}});
 const body=(n:number,seat:string,fs:boolean)=>{const definition:CardDefinition={...base,id:`fixture.coordinated-${engine.state.nextSerial++}`,identityKey:`fixture.coordinated-${engine.state.nextSerial++}`,printedRace:seat===HUMAN?"Human":"Narn",printedMarks:{},printedAbilities:{military:n},behaviorRefsByRuleset:fs?{"published-original-v1":"fleet.vree-scouts"}:{}};
 catalog.set(definition.id,definition);const c=injectCard(engine,seat,definition,"support");c.marks={};return c;};
 const a=body(values[0],HUMAN,first[0]),b=body(values[1],HUMAN,first[1]),target=body(values[2],NARN,first[2]),event=injectCard(engine,HUMAN,catalog.get("owner:280")!,"hand"),conflict=conflictFor(engine,target.id,"military");
 factionOf(engine,HUMAN).influenceRating=50;return {engine,catalog,a,b,target,event,conflict};
}
export function beginCoordinated(s:ReturnType<typeof coordinatedSetup>){must(chooseAction(s.engine,HUMAN,`play:${s.event.id}`));must(command(s.engine,HUMAN,"submitChoice",{decisionId:s.engine.state.pending!.decisionId,optionIds:[s.a.id,s.b.id]}));if(s.engine.state.pending?.resume.flow==="coordinated-target")must(play(s.engine,HUMAN,s.engine.state.pending.options[0].id));for(let n=0;n<8&&s.engine.state.pending?.resume.flow==="card-play-negation";n++)must(play(s.engine,s.engine.state.pending.chooserSeat,"decline"));expect(s.engine.state.pending?.resume.flow).toBe("coordinated-return");}
export function coordinatedSnapshot(s:ReturnType<typeof coordinatedSetup>){const next=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot())));for(const seat of [HUMAN,NARN,"spectator"])expect(next.project(seat)).toEqual(s.engine.project(seat));return next;}
export function probeCoordinated(counterpart?:CardDefinition){const s=coordinatedSetup();
 if(counterpart?.primaryType==="fleet"){s.target.definitionId=counterpart.id;s.target.printedDelta.military=6-(counterpart.printedAbilities.military??0);}
 if(counterpart?.primaryType==="conflict"){const c=injectCard(s.engine,HUMAN,counterpart,"support");s.conflict.cardInstanceId=c.id;s.conflict.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"];s.conflict.type=getBehavior(s.conflict.behaviorId)?.conflict?.conflictType??"untyped";}
 if(!s.engine["coordinatedOptions"](HUMAN).length){expect(chooseAction(s.engine,HUMAN,`play:${s.event.id}`).ok).toBe(false);expect(s.a.rotated||s.b.rotated).toBe(false);return s;}
 beginCoordinated(s);coordinatedSnapshot(s);must(play(s.engine,NARN,s.a.id));expect(s.a.rotated&&s.b.rotated).toBe(true);if(counterpart?.id==="owner:318"){expect(s.engine.state.attackHistory?.filter(h=>h.targetId===s.target.id)).toHaveLength(1);expect(s.b.neutralized).toBe(true);expect(s.b.severeDamage).toBe(0);expect(s.engine.state.attackHistory?.some(h=>h.attackerId===s.b.id)).toBe(false);}else expect(s.engine.state.attackHistory?.filter(h=>h.targetId===s.target.id)).toHaveLength(2);return s;}
