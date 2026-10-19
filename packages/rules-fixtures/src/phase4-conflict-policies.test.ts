import {describe,expect,it} from "vitest";
import {catalogMap,OWNER_POOL} from "@b5/card-catalog";
import {gainInfluence,conflictSupporterCount} from "../../engine-kernel/src/stats";
import {HUMAN,NARN,factionOf,must,play} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {reverseScoped} from "./scoped-event-fixtures";
import {conflictPolicyIds,conflictPolicyCard,policySetup,usePolicy,neutralPeer,probeConflictPolicy} from "./conflict-policy-fixtures";
describe("Temporary conflict policies / R1 participation, D02 and R2 Insufficient Support",()=>{
 it.each(conflictPolicyIds)("%s full legal command path",id=>{probeConflictPolicy(conflictPolicyCard(id));});
 it.each(conflictPolicyIds)("%s saves and replays deterministically",id=>{const s=probeConflictPolicy(conflictPolicyCard(id)),snap=JSON.parse(JSON.stringify(s.engine.snapshot()));const run=()=>{must(chooseAction(s.engine,NARN,"pass"));const{receipts,...rest}=s.engine.snapshot();return rest;};const first=run();s.engine.restore(snap);expect(run()).toEqual(first);});
 it.each(conflictPolicyIds)("%s source departure does not cancel its timed effect",id=>{const s=policySetup(id);usePolicy(s);const prior=JSON.stringify(s.engine.state.conflictPolicies);s.subject.zone="removed";expect(JSON.stringify(s.engine.state.conflictPolicies)).toBe(prior);});
 it.each(conflictPolicyIds)("%s reversal removes only its own policy",id=>{const s=policySetup(id);usePolicy(s);const copy=injectCard(s.engine,HUMAN,s.definition,"hand");must(chooseAction(s.engine,HUMAN,"play:"+copy.id));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.conflict.id));expect(s.engine.state.conflictPolicies).toHaveLength(2);reverseScoped(s);expect(s.engine.state.conflictPolicies).toHaveLength(1);expect(s.engine.state.conflictPolicies![0].sourceId).toBe(copy.id);});
 it.each(conflictPolicyIds)("%s expires only at its printed duration",id=>{const s=policySetup(id);usePolicy(s);s.engine["expireEndOfTurn"]();expect(s.engine.state.conflictPolicies).toHaveLength(id==="owner:1578"?1:0);s.engine.state.turn++;s.engine["expireEndOfTurn"]();expect(s.engine.state.conflictPolicies).toHaveLength(0);});
 it("Status Quo requires a Vorlon Mark and payment",()=>{const s=policySetup("owner:1396");s.ambassador.marks={};expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);s.engine.state.instances[s.ambassador.id].marks.vorlon=1;factionOf(s.engine,HUMAN).influenceRating=3;expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);expect(s.engine.state.conflictPolicies??[]).toEqual([]);});
 it("Status Quo protects controlled cards against other players but allows foreign targets",()=>{
  const s=policySetup("owner:1396");usePolicy(s);const target=neutralPeer(s),c=s.conflict;c.status="resolved";c.won=true;c.commitments.push({instanceId:target.id,entryGeneration:target.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"});
  const def=OWNER_POOL.find(card=>card.id==="owner:296")!,card=injectCard(s.engine,NARN,def,"hand");expect(s.engine["aftermathTargets"](NARN,c,"any-participant",undefined,undefined)).not.toContain(target.id);
  expect(s.engine["aftermathTargets"](NARN,c,"any-participant",undefined,undefined)).toContain(s.target.id);
 });
 it("Status Quo does not remove existing aftermaths or stop explicit discard-pile retrieval",()=>{
  const s=policySetup("owner:1396"),old=injectCard(s.engine,HUMAN,catalogMap().get("fixture.aftermath.won")!,"support");old.attachedTo=s.ambassador.id;usePolicy(s);expect(old.zone).toBe("support");const flash=injectCard(s.engine,HUMAN,OWNER_POOL.find(card=>card.id==="owner:523")!,"hand");s.conflict.status="resolved";s.conflict.won=true;s.conflict.behaviorId="conflict.babylon-4";const targets=s.engine["aftermathTargets"](HUMAN,s.conflict,"none");expect(targets).toEqual([]);expect(s.engine["aftermathLegal"](HUMAN,flash,s.conflict)).toBe(true);expect(s.engine.state.instances[flash.id].zone).toBe("hand");
 });
 it("Tense Situation quotes and pays every ready Neutral character across both factions, not fleets or neutralized characters",()=>{
  const s=policySetup("owner:1467"),a=neutralPeer(s),b=neutralPeer(s,"character",NARN),c=neutralPeer(s);c.neutralized=true;neutralPeer(s,"fleet");const before=s.seat.appliedInfluence;expect(s.engine["eventInfluenceCost"](HUMAN,s.subject,s.conflict.id)).toBe(2);usePolicy(s);expect(s.seat.appliedInfluence-before).toBe(2);expect(s.engine["canParticipate"](a,s.conflict,"support")).toBe(false);expect(s.engine["canParticipate"](b,s.conflict,"oppose")).toBe(false);
 });
 it("Tense Situation rejects insufficient influence and rechecks the chosen conflict",()=>{
  const s=policySetup("owner:1467");neutralPeer(s);s.seat.influenceRating=0;expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);expect(s.engine.state.conflictPolicies??[]).toEqual([]);
  factionOf(s.engine,HUMAN).influenceRating=20;s.engine.state.conflicts[0].status="canceled";expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);
 });
 it("Tense Situation forbids Neutral attacks and Neutral leaders joining later, preserving existing contributions",()=>{
  const s=policySetup("owner:1467"),a=neutralPeer(s),fleet=neutralPeer(s,"fleet");s.conflict.commitments.push({instanceId:a.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"});usePolicy(s);expect(s.engine["contribution"](s.conflict.commitments[1],s.conflict)).toBe(10);expect(s.engine["attackTargets"](a,s.conflict)).toEqual([]);expect(s.engine["participationTextAllows"](fleet,s.conflict)).toBe(false);
 });
 it("Tense Situation reversal refunds effect-text influence and restores entry permission",()=>{const s=policySetup("owner:1467"),a=neutralPeer(s);usePolicy(s);expect(s.seat.appliedInfluence).toBe(1);reverseScoped(s);expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);expect(s.engine["canParticipate"](s.engine.state.instances[a.id],s.engine.state.conflicts[0],"support")).toBe(true);});
 it("Insufficient Support counts a supporting fleet and leader as two even when neutralized",()=>{
  const s=policySetup("owner:698"),fleet=neutralPeer(s,"fleet"),leader=neutralPeer(s);fleet.neutralized=true;leader.neutralized=true;leader.leaderOf=fleet.id;s.conflict.commitments=[{instanceId:fleet.id,entryGeneration:fleet.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"},{instanceId:leader.id,entryGeneration:leader.entryGeneration,leadingFleetId:fleet.id,seatId:HUMAN,sideSeat:HUMAN,role:"leader",sourceAbility:"leadership",asAbility:"leadership"}];expect(conflictSupporterCount(s.engine.state,s.conflict)).toBe(2);fleet.zone="discard";expect(conflictSupporterCount(s.engine.state,s.conflict)).toBe(0);
 });
 it("Insufficient Support permits influence with four supporters, not three; opposing and attacking cards do not substitute",()=>{
  const s=policySetup("owner:698");usePolicy(s);s.conflict.commitments=[];for(let i=0;i<3;i++){const a=neutralPeer(s);s.conflict.commitments.push({instanceId:a.id,entryGeneration:a.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"});}const before=s.seat.influenceRating;gainInfluence(s.engine.state,s.seat,1,{conflictId:s.conflict.id});expect(s.seat.influenceRating).toBe(before);const a=neutralPeer(s);s.conflict.commitments.push({instanceId:a.id,seatId:HUMAN,sideSeat:HUMAN,role:"attack",sourceAbility:"intrigue",asAbility:"intrigue"});gainInfluence(s.engine.state,s.seat,1,{conflictId:s.conflict.id});expect(s.seat.influenceRating).toBe(before);s.conflict.commitments[3].role="support";gainInfluence(s.engine.state,s.seat,1,{conflictId:s.conflict.id});expect(s.seat.influenceRating).toBe(before+1);
 });
 it("Insufficient Support leaves victory and conflict losses intact and blocks homeworld gain eligibility",()=>{
  const s=policySetup("owner:698"),def=OWNER_POOL.find(card=>card.id==="owner:161")!,card=injectCard(s.engine,HUMAN,def,"support");s.conflict.cardInstanceId=card.id;s.conflict.behaviorId=def.behaviorRefsByRuleset["published-original-v1"];s.conflict.type="military";s.conflict.commitments=[];s.conflict.initiationAutomaticSupport=10;usePolicy(s);const before=s.seat.influenceRating;s.engine["scoreConflict"](s.conflict);expect(s.conflict.won).toBe(true);expect(s.seat.influenceRating).toBe(before);expect(s.engine.state.operations.some(op=>op.kind==="gainInfluence" && op.conflictId===s.conflict.id && op.seatId===HUMAN)).toBe(false);
  const other=factionOf(s.engine,NARN),old=other.influenceRating;gainInfluence(s.engine.state,other,1,{conflictId:s.conflict.id});expect(other.influenceRating).toBe(old+1);gainInfluence(s.engine.state,s.seat,1);expect(s.seat.influenceRating).toBe(before+1);
 });
 it("Lockdown pays five per current Intrigue conflict and affects later Intrigue conflicts, not Diplomacy",()=>{
  const s=policySetup("owner:817");s.engine.state.conflicts.push({...s.conflict,id:s.conflict.id+"-two"});expect(s.engine["eventInfluenceCost"](HUMAN,s.subject,null)).toBe(10);usePolicy(s);expect(s.seat.appliedInfluence).toBe(10);s.conflict.commitments=[];s.engine["scoreConflict"](s.conflict);expect(s.conflict.opposition).toBe(5);const c=conflictFor(s.engine,s.target.id,"diplomacy");s.engine["scoreConflict"](c);expect(c.opposition).toBeLessThan(5);c.type="intrigue";c.commitments=[];s.engine["scoreConflict"](c);expect(c.opposition).toBe(5);
 });
 it("Lockdown zero-cost entry affects future conflicts and refunds effect-text payment on reversal",()=>{const s=policySetup("owner:817");s.engine.state.conflicts=[];usePolicy(s);expect(s.seat.appliedInfluence).toBe(0);reverseScoped(s);expect(s.engine.state.conflictPolicies).toHaveLength(0);const t=policySetup("owner:817");usePolicy(t);expect(t.seat.appliedInfluence).toBe(5);reverseScoped(t);expect(factionOf(t.engine,HUMAN).appliedInfluence).toBe(0);});
 it("Lockdown adds opposition to a multisided Intrigue conflict without changing its largest-side rule",()=>{const s=policySetup("owner:817");usePolicy(s);s.conflict.multiSide=true;s.engine["scoreConflict"](s.conflict);expect(s.conflict.opposition).toBe(5);expect(s.conflict.won).toBe(false);});
 it("Uncertain Times applies through next turn to both players, with no promotion surcharge",()=>{
  const s=policySetup("owner:1578"),a=neutralPeer(s),def=s.engine["deps"].catalog.get(a.definitionId)!;usePolicy(s);expect(s.engine["sponsorCost"](factionOf(s.engine,NARN),def)).toBe(5);const promotion=s.engine["promotionCost"](s.seat,a);s.engine.state.turn++;expect(s.engine["sponsorCost"](s.seat,def)).toBe(5);s.engine["expireEndOfTurn"]();expect(s.engine["sponsorCost"](s.seat,def)).toBe(3);expect(s.engine["promotionCost"](s.seat,a)).toBe(promotion);
 });
 it.each(["source-reentered","conflict-canceled"])("Tense Situation rejects a stale saved target decision: %s",condition=>{
  const s=policySetup("owner:1467");neutralPeer(s);s.engine.state.conflicts.push({...s.conflict,id:s.conflict.id+"-two"});must(chooseAction(s.engine,HUMAN,"play:"+s.subject.id));expect(s.engine.state.pending?.resume.flow).toBe("target");
  if(condition==="source-reentered")s.subject.entryGeneration++;else s.conflict.status="canceled";
  expect(play(s.engine,HUMAN,s.conflict.id).ok).toBe(false);expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);expect(s.engine.state.conflictPolicies??[]).toEqual([]);
 });
 it("Insufficient Support freezes the resolution count and does not inherit re-entered participants",()=>{
  const s=policySetup("owner:698");usePolicy(s);s.conflict.commitments=[];for(let i=0;i<4;i++){const peer=neutralPeer(s);s.conflict.commitments.push({instanceId:peer.id,entryGeneration:peer.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"});}s.engine["scoreConflict"](s.conflict);expect(s.conflict.supportingParticipantCount).toBe(4);const old=s.engine.state.instances[s.conflict.commitments[0].instanceId];old.entryGeneration++;expect(conflictSupporterCount(s.engine.state,s.conflict)).toBe(3);const before=s.seat.influenceRating;gainInfluence(s.engine.state,s.seat,1,{conflictId:s.conflict.id});expect(s.seat.influenceRating).toBe(before+1);
 });

});
