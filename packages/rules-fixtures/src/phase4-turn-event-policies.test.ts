import {describe,it,expect} from "vitest";
import {turnEventIds,turnEventSetup,castTurnEvent,turnAttack,probeTurnEvent,HUMAN,NARN,injectCard,must,play,chooseAction,conflictFor} from "./turn-event-fixtures";
import {command} from "./helpers";
import {reverseScoped} from "./scoped-event-fixtures";
import {currentAbility} from "../../engine-kernel/src/stats";
describe("Turn event policies / exact five printings",()=>{
 it.each(turnEventIds)("%s full command-path smoke",id=>{probeTurnEvent(turnEventSetup(id).definition);});
 it.each(turnEventIds)("%s rejects unaffordable event without establishing a policy",id=>{const s=turnEventSetup(id);s.seat.influenceRating=0;const started=chooseAction(s.engine,HUMAN,`play:${s.subject.id}`);if(id==="owner:1500"){expect(started.ok).toBe(true);expect(play(s.engine,HUMAN,s.host.id).ok).toBe(false);}else expect(started.ok).toBe(false);expect(s.subject.zone).toBe("hand");expect(s.engine.state.turnRules??[]).toEqual([]);});
 it("Cloud damages a sponsorship payer on the native cost path",()=>{
  const s=turnEventSetup("owner:238");castTurnEvent(s);s.host.marks.doom=1;s.host.printedDelta.diplomacy=10;s.host.rotated=false;for(const c of Object.values(s.engine.state.instances))if(c.zone==="innerCircle" && c.controllerSeat===HUMAN && c.id!==s.host.id)c.rotated=true;const before=s.host.normalDamage;const c=injectCard(s.engine,HUMAN,s.catalog.get(s.attacker.definitionId)!,"hand");must(chooseAction(s.engine,HUMAN,`sponsor:${c.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));expect(c.zone).toBe("support");expect(s.host.rotated).toBe(true);expect(s.engine["markTotal"](s.host,"doom")).toBe(1);expect(s.host.normalDamage).toBe(before+1);
 });
 it("Cloud handles current marks on every fresh rotation, not repeated rotate requests",()=>{
  const s=turnEventSetup("owner:238");castTurnEvent(s);s.attacker.marks.doom=1;s.engine["rotateCard"](s.attacker);s.engine["rotateCard"](s.attacker);expect(s.attacker.normalDamage).toBe(1);s.attacker.rotated=false;s.attacker.marks.doom=3;s.engine["rotateCard"](s.attacker);expect(s.attacker.normalDamage).toBe(4);
 });
 it("Cloud does not treat fleet rotation as a character rotation",()=>{const s=turnEventSetup("owner:238");castTurnEvent(s);const fleet=s.make("fleet","fleet");fleet.marks.doom=4;s.engine["rotateCard"](fleet);expect(fleet.normalDamage).toBe(0);});
 it("Cloud uses the non-attack damage pipeline rather than armor",()=>{const s=turnEventSetup("owner:238");castTurnEvent(s);s.attacker.marks.doom=2;s.attacker.attackDamageResistUntilEot=10;s.engine["rotateCard"](s.attacker);expect(s.attacker.normalDamage).toBe(2);});
 it("Mob Violence applies only to the initiating same-race character, using target controller unrest",()=>{
  const s=turnEventSetup("owner:931");castTurnEvent(s);s.seat.unrest=1;s.other.unrest=4;turnAttack(s);expect(s.target.normalDamage).toBe(10);expect(s.attacker.normalDamage).toBe(6);
 });
 it("Mob Violence excludes a different current race",()=>{const s=turnEventSetup("owner:931");castTurnEvent(s);s.target.loyaltyRace="Narn";turnAttack(s);expect(s.target.normalDamage).toBe(6);});
 it("Mob Violence leaves return damage unchanged even when both participants share a race",()=>{const s=turnEventSetup("owner:931");castTurnEvent(s);turnAttack(s);expect(s.attacker.normalDamage).toBe(6);});
 it("Precise Targeting copies newly generated overflow rather than historical severe damage",()=>{const s=turnEventSetup("owner:1123");castTurnEvent(s);s.target.severeDamage=9;turnAttack(s);expect(s.target.severeDamage).toBe(15);expect(s.leader.severeDamage).toBe(6);});
 it("Precise Targeting works for return fire by the acting faction's fleet",()=>{
  const s=turnEventSetup("owner:1123");castTurnEvent(s);s.attacker.controllerSeat=NARN;s.target.controllerSeat=HUMAN;s.leader.leaderOf=s.attacker.id;s.attacker.printedDelta.military=-8;turnAttack(s);expect(s.attacker.neutralized).toBe(true);expect(s.leader.severeDamage).toBe(2);
 });
 it("Precise Targeting does not copy another faction's fleet damage",()=>{const s=turnEventSetup("owner:1123");castTurnEvent(s);s.attacker.controllerSeat=NARN;s.target.controllerSeat=HUMAN;turnAttack(s);expect(s.target.neutralized).toBe(true);expect(s.leader.severeDamage).toBe(0);});
 it("Precise Targeting does not copy normal damage without overflow",()=>{const s=turnEventSetup("owner:1123");castTurnEvent(s);s.attacker.printedDelta.military=-6;turnAttack(s);expect(s.target.neutralized).toBe(true);expect(s.leader.severeDamage).toBe(0);});
 it("Precise Targeting routes new direct severe damage to leaders of an already neutralized fleet",()=>{
  const s=turnEventSetup("owner:1123");castTurnEvent(s);s.target.neutralized=true;s.target.severeDamage=5;s.engine["addSevereDamage"](s.target,2,s.attacker.id);expect(s.target.severeDamage).toBe(7);expect(s.leader.severeDamage).toBe(2);
 });
 it("Precise Targeting ignores departed leader relationships and non-fleet sources",()=>{
  const s=turnEventSetup("owner:1123");castTurnEvent(s);s.leader.leaderOf=null;s.target.neutralized=true;s.engine["addSevereDamage"](s.target,2,s.attacker.id);expect(s.leader.severeDamage).toBe(0);s.leader.leaderOf=s.target.id;s.engine["addSevereDamage"](s.target,2,s.host.id);expect(s.leader.severeDamage).toBe(0);
 });
 it("Opposition targets another faction through a serialized choice and follows current unrest",()=>{
  const s=turnEventSetup("owner:1500");must(chooseAction(s.engine,HUMAN,`play:${s.subject.id}`));expect(s.engine.state.pending?.resume.flow).toBe("target");const snapshot=s.engine.snapshot();must(play(s.engine,HUMAN,s.engine.state.factions.find(f=>f.seatId===NARN)!.ambassadorInstanceId!));expect(s.engine["eventInfluenceCost"](NARN,s.subject,null)).toBe(4);s.other.unrest=5;expect(s.engine["eventInfluenceCost"](NARN,s.subject,null)).toBe(6);s.engine.restore(snapshot);must(play(s.engine,HUMAN,s.host.id));expect(s.engine["eventInfluenceCost"](NARN,s.engine.state.instances[s.subject.id],null)).toBe(1);
 });
 it("Opposition changes both real event payment and its quote",()=>{
  const s=turnEventSetup("owner:1500");castTurnEvent(s,NARN);const card=injectCard(s.engine,NARN,s.catalog.get("fixture.event.gain-one")!,"hand");const quote=s.engine["eventInfluenceCost"](NARN,card,null);expect(quote).toBe(3);must(chooseAction(s.engine,NARN,`play:${card.id}`));expect(s.other.appliedInfluence).toBe(quote);
 });
 it("Opposition increases sponsorship costs but not promotion costs",()=>{
  const s=turnEventSetup("owner:1500");s.seat.unrest=2;const def=s.catalog.get(s.attacker.definitionId)!,base=s.engine["sponsorCost"](s.seat,def),promotion=s.engine["promotionCost"](s.seat,s.attacker);s.seat.unrest=2;castTurnEvent(s);expect(s.engine["sponsorCost"](s.seat,def)).toBe(Number(base)+2);expect(s.engine["promotionCost"](s.seat,s.attacker)).toBe(promotion);
 });
 it.each(["owner:238","owner:931","owner:1123","owner:1500"])("%s snapshots, reverses future policy and retains settled secondary consequences",id=>{
  const s=turnEventSetup(id);castTurnEvent(s);if(id!=="owner:1500")turnAttack(s);const damage=s.target.normalDamage,severe=s.leader.severeDamage;s.engine.restore(JSON.parse(JSON.stringify(s.engine.snapshot())));expect(s.engine.state.turnRules?.length).toBe(1);reverseScoped(s);expect(s.engine.state.turnRules??[]).toHaveLength(0);expect(s.engine.state.instances[s.target.id].normalDamage).toBe(damage);expect(s.engine.state.instances[s.leader.id].severeDamage).toBe(severe);
 });
 it.each(["owner:238","owner:931","owner:1123","owner:1500"])("%s expires and does not require its discarded source in play",id=>{
  const s=turnEventSetup(id);castTurnEvent(s);s.engine["removeInstance"](s.subject,"removed");expect(s.engine["activeTurnRules"](s.engine.state.turnRules![0].kind)).toHaveLength(1);s.engine.state.turn++;expect(s.engine["activeTurnRules"](s.engine.state.turnRules![0].kind)).toHaveLength(0);
 });
 it("Cloud's lethal sponsorship rotation neutralizes its payer without canceling the paid sponsorship",()=>{
  const s=turnEventSetup("owner:238");castTurnEvent(s);s.host.marks.doom=1;for(const c of Object.values(s.engine.state.instances))if(c.zone==="innerCircle" && c.controllerSeat===HUMAN && c.id!==s.host.id)c.rotated=true;const card=injectCard(s.engine,HUMAN,s.catalog.get(s.attacker.definitionId)!,"hand");must(chooseAction(s.engine,HUMAN,`sponsor:${card.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.host.id));expect(s.host.neutralized).toBe(true);expect(card.zone).toBe("support");expect(s.seat.appliedInfluence).toBe(4);
 });
 it("Cloud's damage protection choice replays from a snapshot without paying the rotation twice",()=>{
  const s=turnEventSetup("owner:238");castTurnEvent(s);s.attacker.loyaltyRace="Narn";s.attacker.marks.doom=2;const guard=injectCard(s.engine,HUMAN,s.catalog.get("owner:959")!,"support");must(command(s.engine,HUMAN,"setPreference",{autoDeclineOptional:false}));turnAttack(s);expect(s.engine.state.pending?.resume.flow).toBe("damage-command-protection");const saved=JSON.parse(JSON.stringify(s.engine.snapshot()));
  const finish=()=>{must(play(s.engine,HUMAN,`${guard.id}|${s.attacker.id}`));expect(s.engine.state.instances[guard.id].rotated).toBe(true);expect(s.engine.state.instances[s.attacker.id].normalDamage).toBe(6);return {attacker:s.engine.state.instances[s.attacker.id],target:s.engine.state.instances[s.target.id],applied:s.engine.state.factions.find(f=>f.seatId===HUMAN)!.appliedInfluence};};const expected=JSON.parse(JSON.stringify(finish()));s.engine.restore(saved);expect(finish()).toEqual(expected);
 });
 it("Precise Targeting does not copy prevented attack damage",()=>{const s=turnEventSetup("owner:1123");castTurnEvent(s);s.target.attackDamageResistUntilEot=20;turnAttack(s);expect(s.target.neutralized).toBe(false);expect(s.target.severeDamage).toBe(0);expect(s.leader.severeDamage).toBe(0);});
 it("Precise Targeting follows the actual redirected packet recipient",()=>{
  const s=turnEventSetup("owner:1123");castTurnEvent(s);const original=s.make("original","fleet",NARN),c=conflictFor(s.engine,original.id,"military");const packet=s.engine["attackDamageProposal"](s.attacker,original,10,"military",true,false);packet.recipientId=s.target.id;packet.recipientGeneration=s.target.entryGeneration;packet.redirected=true;s.engine.state.attackContext={attackerId:s.attacker.id,targetId:original.id,conflictId:c.id};s.engine.state.attackDamageBatch={actor:HUMAN,option:`attack:${s.attacker.id}:${original.id}:${c.id}`,forceHalfOnTarget:false,nextStage:"finish",attackerGeneration:s.attacker.entryGeneration,targetGeneration:original.entryGeneration,proposals:[packet],index:0,rotations:[]};s.engine["continueAttackDamageBatch"]();expect(original.neutralized).toBe(false);expect(s.target.severeDamage).toBe(6);expect(s.leader.severeDamage).toBe(6);
 });
 it("Opposition rejects the final payment if a pending event target becomes unaffordable",()=>{
  const s=turnEventSetup("owner:1500");castTurnEvent(s);const event=injectCard(s.engine,HUMAN,s.catalog.get("owner:1500")!,"hand");must(chooseAction(s.engine,HUMAN,`play:${event.id}`));s.seat.unrest=5;s.seat.influenceRating=s.seat.appliedInfluence+2;const paid=s.seat.appliedInfluence;expect(play(s.engine,HUMAN,s.host.id).ok).toBe(false);expect(s.engine.state.instances[event.id].zone).toBe("hand");expect(s.engine.state.factions.find(f=>f.seatId===HUMAN)!.appliedInfluence).toBe(paid);expect(s.engine.state.turnRules).toHaveLength(1);
 });

 it("Opposition also surcharges Not Meant to Be's variable reversal payment",()=>{
  const s=turnEventSetup("owner:1500");s.seat.unrest=2;castTurnEvent(s);const event=injectCard(s.engine,NARN,s.catalog.get("owner:931")!,"hand");must(chooseAction(s.engine,NARN,`play:${event.id}`));const reversal=injectCard(s.engine,HUMAN,s.catalog.get("published.not-meant-to-be")!,"hand");const target=s.engine.state.eventPlays.find(p=>p.definitionId==="owner:931")!;expect(s.engine["eventInfluenceCost"](HUMAN,reversal,target.id)).toBe(3);const before=s.seat.appliedInfluence;must(chooseAction(s.engine,HUMAN,`play:${reversal.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,target.id));expect(s.seat.appliedInfluence-before).toBe(3);
 });

 it("Precise Targeting's copied severe packet retains optional protection and survives continuation replay",()=>{
  const s=turnEventSetup("owner:1123");castTurnEvent(s);s.leader.loyaltyRace="Narn";const guard=injectCard(s.engine,NARN,s.catalog.get("owner:959")!,"support");must(command(s.engine,NARN,"setPreference",{autoDeclineOptional:false}));turnAttack(s);expect(s.engine.state.pending?.resume.flow).toBe("damage-command-protection");const saved=JSON.parse(JSON.stringify(s.engine.snapshot()));const finish=()=>{must(play(s.engine,NARN,`${guard.id}|${s.leader.id}`));expect(s.engine.state.instances[s.leader.id].severeDamage).toBe(3);expect(s.engine.state.instances[s.target.id].severeDamage).toBe(6);return JSON.parse(JSON.stringify(s.engine.state.instances));};const expected=finish();s.engine.restore(saved);expect(finish()).toEqual(expected);
 });

 it("Mob Violence does not turn two Neutral characters into members of one race (R1 Neutral)",()=>{
  const s=turnEventSetup("owner:931");castTurnEvent(s);s.attacker.loyaltyRace="Neutral";s.target.loyaltyRace="Neutral";turnAttack(s);expect(s.target.normalDamage).toBe(6);
 });

 it("Cloud reversal removes its direct triggered normal damage but retains the independent attack and rotation (R2:p83:e8)",()=>{
  const s=turnEventSetup("owner:238");castTurnEvent(s);s.attacker.marks.doom=2;turnAttack(s);expect(s.attacker.normalDamage).toBe(8);expect(s.target.normalDamage).toBe(4);reverseScoped(s);expect(s.engine.state.instances[s.attacker.id].normalDamage).toBe(6);expect(s.engine.state.instances[s.target.id].normalDamage).toBe(4);expect(s.engine.state.instances[s.attacker.id].rotated).toBe(true);
 });
 it("Cloud direct damage provenance is not adopted by a separate event that rotates its target",()=>{
  const s=turnEventSetup("owner:238");castTurnEvent(s);s.target.marks.doom=2;const event=injectCard(s.engine,HUMAN,s.catalog.get("owner:494")!,"hand");s.host.marks.shadow=1;
  // Exercise the same authoritative forced-rotation op with event recording enabled.
  const start=s.engine.state.operations.length;s.engine["recordingEventEffects"]=true;s.engine["applyOps"](HUMAN,event,[{op:"rotateTargetIfReady",record:true}],[s.target.id]);s.engine["recordingEventEffects"]=false;
  const damage=s.engine.state.operations.slice(start).find(op=>op.kind==="damage")!;expect(damage.causalRuleId).toBe(s.engine.state.turnRules![0].id);expect(s.engine.state.eventPlays.find(p=>p.definitionId==="owner:238")!.operationIds).toContain(damage.id);expect(s.target.normalDamage).toBe(2);
 });

});
