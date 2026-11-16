import { expect } from "vitest";
import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { getBehavior } from "@b5/card-behaviors";
import { HUMAN,NARN,factionOf,must,play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction,conflictFor } from "./passive-wave-fixtures";
import { factionStatSetup,statPeer } from "./faction-stat-fixtures";
export const paymentEventIds=["owner:436","owner:544","owner:471","owner:442","owner:1357"];
export const paymentCard=(id:string)=>OWNER_POOL.find(card=>card.id===id)!;
export function paymentSetup(id:string) {
 const s=factionStatSetup(id);s.seat.race="Human";s.seat.influenceRating=30;
 const target=id==="owner:436"||id==="owner:544"?injectCard(s.engine,NARN,paymentCard("owner:1528"),"support"):statPeer(s,"Human","character",10,HUMAN);
 if(id==="owner:436"||id==="owner:544")target.attachedTo=statPeer(s,"Narn","character",20,NARN).id;
 if(id==="owner:544")s.sponsor.marks.shadow=3;
 if(id==="owner:471")target.marks.conspiracy=1;
 const conflict=conflictFor(s.engine,statPeer(s,"Narn","character",20,NARN).id,"diplomacy");
 return {...s,target,conflict};
}
export type PaymentSetup=ReturnType<typeof paymentSetup>;
export function usePayment(s:PaymentSetup,amount=7,side="oppose") {
 must(chooseAction(s.engine,HUMAN,"play:"+s.subject.id));
 for(let i=0;i<6;i++) { const p=s.engine.state.pending;if(!p)break;const f=p.resume.flow;
 const option=f==="target"?(s.definition.id==="owner:442"?s.conflict.id:s.target.id):f==="event-chosen-influence"?String(amount):f==="event-strength-choice"?side:undefined;
 if(!option)break;must(play(s.engine,HUMAN,option)); }
 expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
}
export function probePaymentEvent(definition:CardDefinition,counterpart?:CardDefinition) {
 const s=paymentSetup(definition.id);
 if(counterpart) {
  if(["owner:436","owner:544"].includes(definition.id)&&counterpart.primaryType==="enhancement") {
   const peer=injectCard(s.engine,NARN,counterpart,"support");peer.marks={};
   const effect=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.enhancement;
   const protectedText=Boolean(counterpart.irrevocable||effect?.irrevocable);
   expect(s.engine["eventAdditionalTargetLegal"](HUMAN,getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.event!,peer)).toBe(counterpart.printedCost!==null&&!counterpart.undefinedInfluenceCost&&!protectedText);
   if(counterpart.printedCost!==null&&!counterpart.undefinedInfluenceCost)expect(s.engine["eventInfluenceCost"](HUMAN,s.subject,peer.id)).toBe(definition.id==="owner:436"?Math.max(4,2*counterpart.printedCost):counterpart.printedCost+(counterpart.printedVorlonRequirement??0));
  }
  if(definition.id==="owner:471"&&counterpart.primaryType==="character") {
   const peer=injectCard(s.engine,HUMAN,counterpart,"support");peer.marks={conspiracy:1};
   const banned=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.character?.cannotPromote??false;
   expect(s.engine["eventAdditionalTargetLegal"](HUMAN,getBehavior(definition.behaviorRefsByRuleset["published-original-v1"])!.event!,peer)).toBe(counterpart.printedCost!==null&&counterpart.printedRace==="Human"&&!banned);
   peer.zone="discard";
  }
  if(definition.id==="owner:442"&&counterpart.primaryType==="conflict") {s.conflict.type=getBehavior(counterpart.behaviorRefsByRuleset["published-original-v1"])?.conflict?.conflictType??"intrigue";}
 }
 usePayment(s);
 if(definition.id==="owner:436"||definition.id==="owner:544")expect(s.target.zone).toBe("discard");
 if(definition.id==="owner:471")expect(s.target.zone).toBe("innerCircle");
 if(definition.id==="owner:442")expect(s.conflict.strengthAdjustments).toMatchObject([{role:"oppose",amount:3}]);
 if(definition.id==="owner:1357")expect(factionOf(s.engine,HUMAN).scheduledInfluence).toMatchObject([{turn:s.engine.state.turn+1,amount:2}]);
 return s;
}
