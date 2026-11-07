import {expect} from "vitest";
import {Engine} from "@b5/engine-kernel";
import {invariantProblems} from "../../engine-kernel/src/invariants";
import {catalogMap} from "@b5/card-catalog";
import type {CardDefinition} from "@b5/rules-api";
import {startAction,HUMAN,NARN,factionOf,must,play,command} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";
import {finishDiscardChoices} from "./discard-integration-fixtures";
import {conflictFor} from "./fleet-opportunities-five-fixtures";
export const destinationRefs:Record<string,string>={"owner:236":"group.civil-servants","owner:685":"aftermath.in-the-line-of-duty","owner:1061":"group.pakmara-lurkers","owner:1270":"enhancement.salvage-yard","owner:1619":"character.venlesh"};
export function destinationSetup(id:string,sample?:CardDefinition){
 const engine=startAction(),catalog=engine["deps"].catalog;for(const seat of [HUMAN,NARN])must(command(engine,seat,"setPreference",{autoDeclineOptional:false}));
 const definition=structuredClone(catalog.get(id)!);expect(definition.behaviorRefsByRuleset["published-original-v1"]).toBe(destinationRefs[id]);expect(definition.coverageByRuleset["published-original-v1"]).toBe("enabled");catalog.set(id,definition);
 const source=injectCard(engine,HUMAN,definition,id==="owner:685"?"hand":"support");
 const targetDef=structuredClone(sample??catalog.get(id==="owner:1270"?"fixture.human.cruiser":"fixture.human.diplomat")!);
 if(!sample){targetDef.identityClass=id==="owner:236"?"multiple":"limited";catalog.set(targetDef.id,targetDef);}
 const target=id==="owner:1619"?source:injectCard(engine,HUMAN,targetDef,"support");
 const host=injectCard(engine,HUMAN,[...catalog.values()].find(d=>d.primaryType==="location"&&d.coverageByRuleset["published-original-v1"]==="enabled")!,"support");
 if(id==="owner:1270")source.attachedTo=host.id;
 for(const f of engine.state.factions){f.influenceRating=40;f.appliedInfluence=0;}
 return {engine,catalog,definition,source,target,host,seat:factionOf(engine,HUMAN),other:factionOf(engine,NARN)};
}
export function cleanup(s:ReturnType<typeof destinationSetup>){s.target.neutralized=true;must(chooseAction(s.engine,HUMAN,"pass"));must(chooseAction(s.engine,NARN,"pass"));finishDiscardChoices(s.engine);}
export function response(s:ReturnType<typeof destinationSetup>){const p=s.engine.snapshot().pending;expect(p?.resume.flow).toBe("discard-response");return p!.options.find(o=>o.id!=="decline"&&o.id.endsWith(`:${s.target.id}`))!.id;}
export function accept(s:ReturnType<typeof destinationSetup>){const option=response(s);must(play(s.engine,s.engine.state.pending!.chooserSeat,option));}
export function restart(engine:Engine){const saved=JSON.parse(JSON.stringify(engine.snapshot()));return new Engine(saved.matchId,saved.manifest,[],1,engine["deps"],saved);}
export function lineWindow(s:ReturnType<typeof destinationSetup>){const c=conflictFor(s.engine,s.target.id,"military");c.status="resolved";c.won=true;c.commitments=[{instanceId:s.target.id,entryGeneration:s.target.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"military"}];s.engine.state.attackHistory=[{id:"line-attack",turn:s.engine.state.turn,sequence:1,attackerId:s.host.id,attackerGeneration:s.host.entryGeneration,attackerSeat:NARN,targetId:s.target.id,targetGeneration:s.target.entryGeneration,targetSeat:HUMAN,targetAmbassador:false,damage:3,completed:true,neutralized:true,conflictId:c.id}];s.target.neutralized=true;s.engine.state.phase="resolution";s.engine.state.substep="aftermath";s.engine.state.resolvingConflictId=c.id;s.engine.state.resolutionQueue=[c.id];s.engine.state.aftermathMarks=[];s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAftermath"]();return c;}
export function linePlay(s:ReturnType<typeof destinationSetup>){must(play(s.engine,HUMAN,`aftermath:${s.source.id}`));if(s.engine.snapshot().pending?.resume.flow==="aftermath-target")must(play(s.engine,HUMAN,s.target.id));}
export {HUMAN,NARN,must,play,command,injectCard,chooseAction};

export function probeDestination(definition:CardDefinition,other?:CardDefinition){
 const s=destinationSetup(definition.id,other?.primaryType==="character"||other?.primaryType==="fleet"?other:undefined);
 if(other?.primaryType==="location" && definition.id==="owner:1270"){s.host.definitionId=other.id;}
 if(definition.id==="owner:685"){
  const c=lineWindow(s),legal=s.engine["def"](s.target).identityClass!=="multiple";
  expect(s.engine["aftermathLegal"](HUMAN,s.source,c)).toBe(legal);
  if(legal){linePlay(s);expect(s.engine.state.instances[s.target.id].zone).toBe("removed");expect(s.engine.state.bannedIdentityKeys).toContain(s.catalog.get(s.target.definitionId)!.identityKey);}
 }else{
  const d=s.engine["def"](s.target),race=s.engine["race"](s.target),cost=d.undefinedInfluenceCost?null:d.printedCost;
  const legal=definition.id==="owner:1619" || cost!==null && (definition.id==="owner:236"?d.primaryType==="character"&&d.identityClass==="multiple"&&race==="Human"&&Math.max(0,...Object.values(d.printedAbilities).map(v=>v??0))<=3:definition.id==="owner:1061"?d.primaryType==="character"&&d.identityClass!=="multiple":d.primaryType==="fleet"&&race==="Human"&&(d.printedAbilities.military??0)<7);
  // A recorded timed discard ensures sampled immunity to neutralized cleanup is not mistaken for response eligibility.
  s.target.discardOnDrawTurn=s.engine.state.turn;cleanup(s);
  expect(s.engine.state.pending?.resume.flow==="discard-response").toBe(legal);
  if(legal){accept(s);if(definition.id==="owner:1619")must(play(s.engine,NARN,"decline"));expect(s.engine.state.instances[s.target.id].zone).toBe(definition.id==="owner:1061"?"removed":"hand");expect(s.engine.state.factions[0].appliedInfluence).toBe(definition.id==="owner:1619"?3:definition.id==="owner:1061"?Math.ceil(cost!/2):cost);}
  else expect(s.engine.state.instances[s.target.id].zone).toBe("discard");
 }
 expect(invariantProblems(s.engine.state)).toEqual([]);
 const clone=restart(s.engine);for(const seat of [HUMAN,NARN,"spectator"])expect(clone.project(seat)).toEqual(s.engine.project(seat));return s;
}
