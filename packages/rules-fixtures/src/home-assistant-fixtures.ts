import type { CardDefinition } from "@b5/rules-api";
import { getBehavior } from "@b5/card-behaviors";
import { OWNER_POOL } from "@b5/card-catalog";
import { expect } from "vitest";
import { factionStatSetup, statPeer, statRating } from "./faction-stat-fixtures";
import { HUMAN, NARN, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
export const homeAssistantIds=["owner:104","owner:467","owner:1181","owner:1255","owner:324"];
export const homeCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function homeSetup(id:string,counterpart?:CardDefinition) {
 const s=factionStatSetup(id);s.seat.homeFaction=id!=="owner:324";if(id==="owner:324")s.seat.race="Narn";
 let host=id==="owner:324"?injectCard(s.engine,HUMAN,homeCard("owner:965"),"support"):statPeer(s,s.seat.race,"character",5,HUMAN);
 if(id!=="owner:324") {const def=s.engine["deps"].catalog.get(host.definitionId)!;s.engine["deps"].catalog.set(def.id,{...def,boldTraits:id==="owner:467"?["Senator"]:id==="owner:1181"?["Warrior Caste"]:id==="owner:1255"?["Lord"]:[]});}
 if(counterpart?.primaryType==="character") {host.zone="removed";host=injectCard(s.engine,HUMAN,counterpart,"support");host.marks={};}
 return {...s,host};
}
export function enterHome(s:ReturnType<typeof homeSetup>) {
 must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));
 for(let i=0;i<8;i++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));else if(p?.resume.flow==="attach-enhancement"||p?.resume.flow==="sponsor-enhancement-host")must(play(s.engine,HUMAN,s.host.id));else break;}
 expect(s.subject.attachedTo).toBe(s.host.id);expect(s.subject.zone).toBe("support");
}
export function assistHome(s:ReturnType<typeof homeSetup>,mode="abilities") {return chooseAction(s.engine,HUMAN,`assist:${s.host.id}:${mode}`);}
export function dedicatedContext(s:ReturnType<typeof homeSetup>,mode="abilities") {
 must(assistHome(s,mode));const enemy=statPeer(s,"Human","character",5,NARN),conflict=conflictFor(s.engine,enemy.id,"diplomacy");must(chooseAction(s.engine,HUMAN,`support:${s.sponsor.id}:${conflict.id}`));
 conflict.status="resolved";conflict.won=true;s.engine.state.phase="resolution";s.engine.state.substep="aftermath";s.engine.state.resolutionQueue=[conflict.id];s.engine.state.cursor=0;s.engine.state.preferences[HUMAN].autoDeclineOptional=false;s.engine.state.preferences[NARN].autoDeclineOptional=false;return conflict;
}
export function playDedicated(s:ReturnType<typeof homeSetup>,target:string|null=s.host.id) {
 s.engine.state.pending={decisionId:`home-after-${s.engine.state.nextSerial++}`,chooserSeat:HUMAN,kind:"aftermath",optional:false,visibility:"public",prompt:"Aftermath",publicPrompt:"Aftermath",options:[{id:`aftermath:${s.subject.id}`,label:s.definition.name}],min:1,max:1,resume:{flow:"aftermath"}};
 const result=play(s.engine,HUMAN,`aftermath:${s.subject.id}`);return result.ok&&target&&s.engine.state.pending?.resume.flow==="aftermath-target"?play(s.engine,HUMAN,target):result;
}
export function readyHome(s:ReturnType<typeof homeSetup>) {s.engine.state.pending=null;s.engine["beginReady"]();for(let i=0;i<8;i++){const pending=s.engine.snapshot().pending;if(pending?.resume.flow!=="sustain")break;must(play(s.engine,pending.chooserSeat,"sustain:none"));}s.engine.state.phase="action";s.engine.state.pending=null;}
export function probeHomeAssistant(id:string,counterpart?:CardDefinition) {
 const s=homeSetup(id,counterpart);
 if(id!=="owner:324") {
  if(!s.engine["enhancementAttachmentLegal"](s.subject,s.host)){expect(s.engine["enhancementHostLegal"](s.engine["behavior"](s.subject)!.enhancement,s.host)).toBe(false);return s;}
  enterHome(s);expect(s.engine["canBecomeAmbassador"](HUMAN,s.host)).toBe(false);
  const before=statRating(s,s.sponsor);must(assistHome(s));expect(statRating(s,s.sponsor)).toBe(before+1);
 } else {
  if(!s.engine["canAssist"](HUMAN,s.host)){expect(assistHome(s).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");return s;}
  const conflict=dedicatedContext(s);
  if(counterpart?.primaryType==="conflict"){const c=injectCard(s.engine,HUMAN,counterpart,"discard");conflict.cardInstanceId=c.id;conflict.behaviorId=counterpart.behaviorRefsByRuleset["published-original-v1"];conflict.type=getBehavior(conflict.behaviorId)?.conflict?.conflictType??"diplomacy";}
  must(playDedicated(s));expect(s.subject.attachedTo).toBe(s.host.id);readyHome(s);const before=statRating(s,s.sponsor);must(assistHome(s));expect(statRating(s,s.sponsor)).toBe(before+2);
 }
 if(counterpart&&!["character","conflict"].includes(counterpart.primaryType)){
  readyHome(s);const before=s.engine["sponsorCost"](s.seat,counterpart,undefined,s.sponsor.id);must(assistHome(s,"discount"));expect(s.engine["sponsorCost"](s.seat,counterpart,undefined,s.sponsor.id)).toBe(typeof before==="number"?Math.max(0,before-(id==="owner:324"?2:1)):"illegal");
 }
 return s;
}
export {HUMAN,NARN,must,play,chooseAction,injectCard,statPeer,statRating};
