import { expect } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import {getBehavior} from "@b5/card-behaviors";
import { powerSetup, HUMAN, NARN, injectCard, chooseAction, conflictFor, must, play } from "./power-basis-card-fixtures";
export const contextualStrifeBehaviors:Record<string,string>={"owner:1519":"group.thenta-makur","owner:1104":"event.play-for-keeps","owner:1362":"enhancement.silent-majority","owner:150":"aftermath.blood-oath","owner:1617":"aftermath.vendetta"};
export const contextualStrifeIds=Object.keys(contextualStrifeBehaviors);
export function strifeSetup(id:string){
  const s=powerSetup(id,"hand");
  for(const [key,ref]of Object.entries(contextualStrifeBehaviors))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});
  const definition=s.catalog.get(id)!;s.subject.marks={};
  s.seat.influenceRating=50;s.other.influenceRating=50;
  const otherHost=s.engine.state.instances[s.other.ambassadorInstanceId!];otherHost.marks={};s.host.marks={};
  const nightDef:CardDefinition={...s.catalog.get("fixture.human.ambassador")!,id:"fixture-contextual-nightwatch",identityKey:"fixture-contextual-nightwatch",identityClass:"multiple",boldTraits:["Nightwatch."],printedMarks:{},printedCost:1,behaviorRefsByRuleset:{}};
  s.catalog.set(nightDef.id,nightDef);
  const night=injectCard(s.engine,HUMAN,nightDef,"support"),secondNight=injectCard(s.engine,HUMAN,nightDef,"support");
  return {...s,definition,otherHost,night,secondNight};
}
export type StrifeSetup=ReturnType<typeof strifeSetup>;
export const possessed=(s:StrifeSetup,card=s.host)=>s.engine["markTotal"](s.engine.state.instances[card.id],"strife");
export function strifeConflict(s:StrifeSetup,resolved=false){
  const c=conflictFor(s.engine,s.otherHost.id,"intrigue");
  c.commitments.push({instanceId:s.host.id,entryGeneration:s.host.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"});
  if(resolved){c.status="resolved";c.won=false;s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=c.id;}
  return c;
}
export function openStrifeAftermath(s:StrifeSetup,c:ReturnType<typeof strifeConflict>){
  s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=c.id;s.engine.state.cursor=0;s.engine.state.aftermathMarks=[];
  s.engine["promptAftermath"]();
  expect(s.engine.state.pending?.options.some(o=>o.id===`aftermath:${s.subject.id}`)).toBe(true);
  must(play(s.engine,HUMAN,`aftermath:${s.subject.id}`));
  if(s.engine.state.pending?.resume.flow==="aftermath-target")must(play(s.engine,HUMAN,s.host.id));
  if(s.engine.state.pending?.resume.flow==="aftermath-attack-mark")must(play(s.engine,HUMAN,s.engine.state.pending.options[0].id));
}
export function useStrife(s:StrifeSetup){
  if(s.definition.id==="owner:1519"){
    s.seat.race="Narn";must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
    if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));
  }else if(s.definition.id==="owner:1104"){
    const c=strifeConflict(s);must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));
    if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,c.id));
  }else if(s.definition.id==="owner:1362"){
    must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
    if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));
    if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,`seat:${HUMAN}`));
    must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));
    if(s.engine.state.pending?.resume.flow==="activate-target")must(play(s.engine,HUMAN,s.night.id));
    if(s.engine.state.pending?.resume.flow==="activate-named-rotation")must(play(s.engine,HUMAN,s.secondNight.id));
  }else{
    const c=strifeConflict(s,true);
    if(s.definition.id==="owner:1617")c.attackNeutralizations=[{victimId:s.night.id,victimGeneration:s.night.entryGeneration,seatId:HUMAN,attackerId:s.otherHost.id,attackerGeneration:s.otherHost.entryGeneration,attackerSeat:NARN}];
    openStrifeAftermath(s,c);
  }
}
export function probeContextualStrife(definition:CardDefinition,peer?:CardDefinition){
  const s=strifeSetup(definition.id);useStrife(s);
  if(definition.id==="owner:1519"){expect(possessed(s,s.otherHost)).toBe(1);expect(possessed(s)).toBe(0);expect(possessed(s,s.subject)).toBe(0);}
  if(definition.id==="owner:1104"){expect(possessed(s)).toBe(1);expect(possessed(s,s.otherHost)).toBe(1);expect(possessed(s,s.night)).toBe(0);}
  if(definition.id==="owner:1362"){expect(possessed(s,s.night)).toBe(1);expect(s.secondNight.rotated).toBe(true);expect(s.subject.rotated).toBe(false);}
  if(["owner:150","owner:1617"].includes(definition.id)){
    expect(s.subject.attachedTo).toBe(s.host.id);expect(possessed(s)).toBe(0);
    s.engine.state.attackContext={attackerId:s.host.id,targetId:s.otherHost.id,conflictId:s.engine.state.conflicts[0].id};expect(possessed(s)).toBe(1);
    s.engine.state.attackContext={attackerId:s.otherHost.id,targetId:s.host.id,conflictId:s.engine.state.conflicts[0].id};expect(possessed(s)).toBe(0);
  }
  if(peer){const other=injectCard(s.engine,NARN,peer,"support");other.marks={};
    if(definition.id==="owner:1519"){
      s.engine["issueEntryCharacterMarks"](other);expect(possessed(s,other)).toBe((peer.printedMarks.strife??0)+(peer.primaryType==="character" && s.engine["race"](other)==="Narn"?1:0));
    }else if(definition.id==="owner:1104" && peer.primaryType==="character"){
      s.engine["issueEntryCharacterMarks"](other);expect(possessed(s,other)).toBe(peer.printedMarks.strife??0);
      const c=s.engine.state.conflicts[0];c.commitments.push({instanceId:other.id,entryGeneration:other.entryGeneration,seatId:NARN,sideSeat:NARN,role:"oppose",sourceAbility:"intrigue",asAbility:"intrigue"});expect(possessed(s,other)).toBe((peer.printedMarks.strife??0)+1);
    }else if(definition.id==="owner:1104" && peer.primaryType==="conflict"){
      const c=s.engine.state.conflicts[0];c.type=getBehavior(peer.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType??"intrigue";expect(possessed(s)).toBe(1);
    }else if(definition.id==="owner:1362"){
      const spec=getBehavior("enhancement.silent-majority")!.enhancement!.activated!;
      expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,spec,other)).toBe(false);
      other.controllerSeat=HUMAN;
      const eligible=peer.primaryType==="character" && peer.identityClass==="multiple" && s.engine["effectiveBoldTraits"](other).some(t=>t.toLowerCase().includes("nightwatch"));
      expect(s.engine["activatedTargetLegal"](HUMAN,s.subject,spec,other)).toBe(eligible);
    }else if(["owner:150","owner:1617"].includes(definition.id)){
      const target=definition.id==="owner:150"?other:s.otherHost;
      if(definition.id==="owner:1617")target.definitionId=peer.id;
      s.engine.state.attackContext={attackerId:s.host.id,targetId:target.id,conflictId:s.engine.state.conflicts[0].id};
      expect(possessed(s)).toBe(definition.id==="owner:1617" || peer.primaryType==="character"?1:0);
    }
  }
  return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard};
