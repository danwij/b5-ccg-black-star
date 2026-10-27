import {getBehavior} from "@b5/card-behaviors";
import {expect} from "vitest";
import {catalogMap,OWNER_POOL} from "@b5/card-catalog";
import type {CardDefinition,AbilityName} from "@b5/rules-api";
import {currentAbility} from "@b5/engine-kernel";
import {HUMAN,NARN,factionOf,must,play,startAction} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
export const commandSupportIds=["owner:733","owner:734","owner:755","owner:882","owner:883"];
export const mathesonIds=["owner:733","owner:734"];
export const gideonIds=["owner:882","owner:883"];
export const commandSupportCard=(id:string)=>OWNER_POOL.find(c=>c.id===id)!;
export function commandSupportSetup(id:string,enter=true){const engine=startAction(),definition=commandSupportCard(id),seat=factionOf(engine,HUMAN);seat.race=definition.printedRace!;seat.influenceRating=80;seat.appliedInfluence=0;const sponsor=engine.state.instances[seat.ambassadorInstanceId!];sponsor.rotated=false;sponsor.marks={};for(const c of Object.values(engine.state.instances))if(engine["inPlay"](c) && engine["def"](c).primaryType==="fleet")c.zone="discard";const subject=injectCard(engine,HUMAN,definition,"hand");const s={engine,definition,seat,sponsor,subject};if(enter){must(chooseAction(engine,HUMAN,`sponsor:${subject.id}`));if(engine.state.pending?.resume.flow==="sponsor-pick")must(play(engine,HUMAN,sponsor.id));for(let i=0;i<20 && engine.state.pending?.kind==="response";i++)must(play(engine,engine.state.pending.chooserSeat,"decline"));}return s;}
export function commandPeer(s:ReturnType<typeof commandSupportSetup>,type:"character"|"fleet"="character",race="Human",seat=NARN,traits:string[]=["Crusade"]){const base=catalogMap().get(type==="fleet"?"fixture.human.cruiser":"fixture.human.diplomat")!,definition:CardDefinition={...base,id:`fixture.command-${s.engine.state.nextSerial++}`,identityKey:`fixture.command-${s.engine.state.nextSerial++}`,personalityKey:null,printedRace:race,printedAbilities:type==="fleet"?{military:6}:{diplomacy:6,intrigue:5,psi:4,leadership:3},boldTraits:traits};s.engine["deps"].catalog.set(definition.id,definition);return injectCard(s.engine,seat,definition,"support");}
export function commandRating(s:ReturnType<typeof commandSupportSetup>,id:string,ability:AbilityName){const c=s.engine.state.instances[id];return currentAbility(s.engine.state,c,s.engine["def"](c),ability,s.engine["deps"].catalog);}
export function useMatheson(s:ReturnType<typeof commandSupportSetup>,mode:string,targetId:string,amount?:number){must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));if(s.engine.state.pending?.options.some(o=>o.id===mode))must(play(s.engine,HUMAN,mode));if(s.engine.state.pending?.options.some(o=>o.id===targetId))must(play(s.engine,HUMAN,targetId));if(s.engine.state.pending?.resume.flow==="normal-heal-amount" && amount!==undefined)must(play(s.engine,HUMAN,String(amount)));}
export function probeCommandSupport(definition:CardDefinition,counterpart?:CardDefinition){const s=commandSupportSetup(definition.id);
 expect(s.subject.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(definition.printedCost);
 if(mathesonIds.includes(definition.id)){
  if(counterpart?.primaryType==="conflict"){
   const peer=commandPeer(s),c=conflictFor(s.engine,peer.id,"psi"),card=injectCard(s.engine,NARN,counterpart,"support");c.cardInstanceId=card.id;c.revealedCardId=card.id;c.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"];c.type=getBehavior(c.behaviorId)?.conflict?.conflictType??"diplomacy";c.initiatorSeat=NARN;c.targetFactionSeat=HUMAN;c.commitments=[];
   if(!s.engine["canParticipate"](s.subject,c,"oppose")){expect(chooseAction(s.engine,HUMAN,`oppose:${s.subject.id}:${c.id}`).ok).toBe(false);return;}
   const ability:{source:AbilityName;as:AbilityName;half?:boolean}=s.engine["contextualParticipationOptions"](s.subject,c,"oppose")[0]??s.engine["participationAbility"](s.subject,c,"oppose");const entry={instanceId:s.subject.id,seatId:HUMAN,sideSeat:HUMAN,role:"oppose" as const,sourceAbility:ability.source,asAbility:ability.as,...(ability.half?{halfContribution:true}:{})};s.engine.state.phase="resolution";s.subject.suppressed=true;const before=s.engine["contribution"](entry,c);s.subject.suppressed=false;expect(s.engine["contribution"](entry,c)).toBe(before*(c.type==="psi"?2:1));return;
  }
  const peer=counterpart?injectCard(s.engine,NARN,counterpart,"support"):commandPeer(s),before=commandRating(s,peer.id,"diplomacy");const matches=s.engine["effectiveBoldTraits"](peer).some(t=>/\bCrusade\b/i.test(t));useMatheson(s,"diplomacy",peer.id);if(matches)expect(commandRating(s,peer.id,"diplomacy")).toBe(before+2);else {expect(commandRating(s,peer.id,"diplomacy")).toBe(before);expect(s.subject.sustainedAbility?.targets.some(t=>t.id===peer.id)??false).toBe(false);}
 }else if(gideonIds.includes(definition.id)){
  const before=s.engine["sponsorCost"](s.seat,s.definition);const promo=s.engine["promotionCost"](s.seat,s.subject);
  if(counterpart?.primaryType==="enhancement"){const attachment=injectCard(s.engine,HUMAN,counterpart,"support");attachment.attachedTo=s.subject.id;attachment.suppressed=true;expect(s.engine["promotionCost"](s.seat,s.subject)).toBe(Math.max(0,promo-(counterpart.name==="Apocalypse Box"?9:0)));}
  else {const peer=counterpart?injectCard(s.engine,HUMAN,counterpart,"support"):commandPeer(s,"fleet","Human",HUMAN,[]);const qualifies=s.engine["race"](peer)==="Human" && !s.engine["instancePsiCorps"](peer);expect(s.engine["sponsorCost"](s.seat,s.definition)).toBe(Math.max(0,Number(before)-(qualifies?9:0)));}
 }else {
  if(counterpart?.primaryType==="character"){const ambassador=injectCard(s.engine,HUMAN,counterpart,"innerCircle");s.seat.ambassadorInstanceId=ambassador.id;const hyach=s.engine["effectiveBoldTraits"](ambassador).some(t=>/\bHyach\b/i.test(t));expect(s.engine["assistantFor"](HUMAN,s.subject)).toBe(hyach);return;}
  const peer=commandPeer(s),c=conflictFor(s.engine,peer.id);if(counterpart?.primaryType==="conflict"){const card=injectCard(s.engine,NARN,counterpart,"support");c.cardInstanceId=card.id;c.revealedCardId=card.id;c.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"];const spec=getBehavior(c.behaviorId)?.conflict;c.type=spec?.conflictType??"diplomacy";c.multiSide=spec?.multiSide??false;}
  c.initiatorSeat=NARN;c.targetFactionSeat=c.multiSide?null:HUMAN;c.commitments=[];s.engine.state.phase="resolution";s.subject.suppressed=true;s.engine["scoreConflict"](c);const before=c.opposition;s.subject.suppressed=false;s.engine["scoreConflict"](c);expect(c.opposition).toBe(before+(c.multiSide?0:1));
 }
}
