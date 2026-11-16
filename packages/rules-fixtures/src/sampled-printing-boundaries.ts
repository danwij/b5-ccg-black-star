import {expect} from "vitest";
import {getBehavior} from "@b5/card-behaviors";
import type {CardDefinition} from "@b5/rules-api";
import type {CardTestPlan} from "./card-matrix/plan";
import {serviceSetup,put,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {chooseAction} from "./finite-services-five-fixtures";
// These pairings are illegal by the sampled printing's explicit untargetability,
// rather than by the subject's validator. Keep a native positive subject run too.
export function probeSampledBoundary(plan:CardTestPlan,peer:CardDefinition,positive:()=>void):boolean{
 const locationTargets=new Set(["owner:153","owner:1137","owner:689","owner:843","owner:1258","owner:1102","owner:1386","owner:133","owner:1052","owner:1433","owner:431","owner:506","owner:1237","owner:1327","owner:1584","owner:210"]);
 if(peer.id!=="owner:1732"||!locationTargets.has(plan.card.id)&&plan.card.id!==peer.id)return false;
 positive();const s=serviceSetup(plan.card.id),e=s.engine,p=put(s,NARN,peer);p.uncontrolledGlobal=true;p.normalDamage=2;p.marks.strife=1;p.sponsoredAtTurn=e.state.turn;
 if(plan.card.id===peer.id){s.host.marks.shadow=2;const before=s.seat.appliedInfluence;expect(chooseAction(e,HUMAN,`sponsor:${s.subjectId}`).ok).toBe(false);expect(s.subject.zone).toBe("hand");expect(s.seat.appliedInfluence).toBe(before);expect(p.zone).toBe("support");return true;}
 expect(e["effectUntargetable"](p)).toBe(true);const b=getBehavior(plan.card.behaviorRefsByRuleset["published-original-v1"])!;
 const before=e.snapshot();
 if(b.enhancement){p.controllerSeat=b.enhancement.hostControl==="any"?NARN:HUMAN;const prior=e.snapshot();expect(e["enhancementAttachmentLegal"](s.subject,p)).toBe(false);expect(e.snapshot()).toEqual(prior);}
 else if(b.event)expect(e["eventAdditionalTargetLegal"](HUMAN,b.event,p)).toBe(false);
 else if(b.conflict?.targetAssetTypes)expect(e["conflictAssetLegal"](HUMAN,p,b.conflict)).toBe(false);
 else if(b.conflict){expect(e["locationConflictTargets"](HUMAN,{type:b.conflict.conflictType},b.conflict.targetLocation??{otherController:false}).some(o=>o.id.endsWith(":"+p.id))).toBe(false);}
 else {const a=b.character?.activated??b.group?.activated;expect(a).toBeDefined();expect(e["activatedTargetLegal"](HUMAN,s.subject,a!,p,p.id)).toBe(false);}
 if(!b.enhancement)expect(e.snapshot()).toEqual(before);expect(p.zone).toBe("support");expect(p.attachedTo).toBeNull();return true;
}
