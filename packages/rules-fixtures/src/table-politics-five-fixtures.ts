import {describe,it,expect} from "vitest";
import {Engine,currentAbility} from "@b5/engine-kernel";
import {activeFreeTrade} from "../../engine-kernel/src/stats";
import {startAction,HUMAN,NARN,factionOf,must,play,command} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
export const refs:Record<string,string>={"owner:115":"enhancement.babylon-5-unrest","owner:252":"enhancement.commerce-raiding","owner:1075":"agenda.peace-in-our-time","owner:1118":"agenda.power-politics","owner:1315":"enhancement.seeking-knowledge"};
export function setup(id:string){const e=startAction(),catalog=e["deps"].catalog;for(const seat of e.state.factions){seat.influenceRating=40;seat.appliedInfluence=0;}const d={...catalog.get(id)!,behaviorRefsByRuleset:{"published-original-v1":refs[id]}};catalog.set(id,d);const c=injectCard(e,HUMAN,d,d.primaryType==="agenda"?"agenda":"support");c.faceDown=false;e["enterPlay"](c,c.zone,HUMAN);return {e,c,catalog,seat:factionOf(e,HUMAN)};}
export function select(e:Engine,ids:string[],actor=HUMAN){const p=e.state.pending!;return command(e,actor,"submitChoice",{decisionId:p.decisionId,optionIds:ids});}
export function conflictPhase(e:Engine){e.state.phase="conflict";e.state.cursor=0;e.state.pending=null;for(const s of e.state.factions)s.conflictDeclared=false;}

export {HUMAN,NARN,must,play,command,chooseAction,conflictFor,injectCard,factionOf};

export function probeTablePolitics(def:import("@b5/rules-api").CardDefinition,sample?:import("@b5/rules-api").CardDefinition){
 const s=setup(def.id),{e,c,catalog}=s;
 if(def.id==="owner:1075"){
   const race=factionOf(e,HUMAN).race,before=e["peaceTensionCost"](race);
   if(sample){const fleet=injectCard(e,NARN,sample,"support");expect(e["peaceTensionCost"](race)).toBe(before+(e["race"](fleet)===race?1:0));e["moveZone"](fleet,"discard");expect(e["peaceTensionCost"](race)).toBe(before);}
   must(chooseAction(e,HUMAN,`activate:${c.id}`));const pair=e.state.pending!.options[0].id;must(select(e,[pair]));expect(factionOf(e,HUMAN).appliedInfluence).toBeGreaterThanOrEqual(10);expect(c.rotated).toBe(false);
 }else if(def.id==="owner:1315"){
   const old=injectCard(e,HUMAN,sample??catalog.get("fixture.human.diplomat")!,"hand"),conflict=conflictFor(e,c.id);e["beginKnowledgeDiscard"](conflict,1);expect(e.state.pending!.options.some(o=>o.id===old.id)).toBe(true);expect(e.state.pending!.visibility).toBe("chooser");
 }else{
   const body=injectCard(e,HUMAN,sample??{...catalog.get("fixture.human.diplomat")!,printedAbilities:{diplomacy:20,military:20}},sample?.primaryType==="fleet"?"support":"innerCircle"),conflict=conflictFor(e,body.id,def.id==="owner:252"?"military":"diplomacy");conflict.commitments[0].role="support";
   if(def.id==="owner:1118"){conflict.multiSide=true;conflict.behaviorId="conflict.power-politics-generated";const before=factionOf(e,HUMAN).influenceRating;e["scoreConflict"](conflict);expect(factionOf(e,HUMAN).influenceRating).toBe(before+(conflict.sides[HUMAN]>0?2:0));}
   else{conflict.automaticOpposition=def.id==="owner:115"?5:10;conflict.discardSourceOnWin={id:c.id,generation:c.entryGeneration};e["scoreConflict"](conflict);expect(c.zone).toBe(conflict.won?"discard":"support");}
 }
 const clone=new Engine(e.state.matchId,e.state.manifest,[],1,e["deps"],JSON.parse(JSON.stringify(e.snapshot())));expect(clone.snapshot()).toEqual(e.snapshot());return s;
}
