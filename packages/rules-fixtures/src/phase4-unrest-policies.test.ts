import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { conditionalAttachedMarkTotal } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, factionOf, must, play, command } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { statPeer } from "./faction-stat-fixtures";
import { reverseScoped } from "./scoped-event-fixtures";
import { unrestPolicyIds, unrestCard, unrestSetup, enterUnrest, policyRating, policyConflict, probeUnrestPolicy } from "./unrest-policy-fixtures";
describe("Unrest policies, sponsorship and conditional attached marks / R1 enhancements, C49, D01",()=>{
 it.each(unrestPolicyIds)("%s full printed behavior through sponsorship and choices",id=>{probeUnrestPolicy(unrestCard(id));});
 it.each(unrestPolicyIds)("%s rejects unaffordable entry before rotation",id=>{const s=unrestSetup(id);s.seat.influenceRating=0;expect(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(false);});
 it.each(unrestPolicyIds)("%s JSON snapshot reproduces the next action",id=>{const s=probeUnrestPolicy(unrestCard(id)),snap=JSON.parse(JSON.stringify(s.engine.snapshot()));const run=()=>{must(chooseAction(s.engine,NARN,"pass"));const {receipts,...rest}=s.engine.snapshot();return rest;};const first=run();s.engine.restore(snap);expect(run()).toEqual(first);});
 it.each(["owner:597","owner:740","owner:1127"])("%s preserves the faction choice through serialization and rechecks entry",id=>{
  const s=unrestSetup(id);must(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));expect(s.engine.state.pending?.resume.flow).toBe("enhance-faction");const snap=s.engine.snapshot(),decisionId=snap.pending!.decisionId;
  expect(command(s.engine,NARN,"submitChoice",{decisionId,optionIds:[NARN]}).ok).toBe(false);s.engine.restore(snap);s.engine.state.instances[s.subject.id].entryGeneration++;expect(play(s.engine,HUMAN,NARN).ok).toBe(false);s.engine.restore(snap);must(play(s.engine,HUMAN,NARN));expect(s.engine.state.instances[s.subject.id].enhancedFactionSeat).toBe(NARN);
 });
 it.each(["intrigue","diplomacy","military","psi","leadership"] as const)("Government Hostility evaluates current unrest at %s resolution",ability=>{
  const s=unrestSetup("owner:597");enterUnrest(s);const opponent=statPeer(s,"Narn",ability==="military"?"fleet":"character",10),c=conflictFor(s.engine,opponent.id,ability);s.seat.unrest=4;s.engine["scoreConflict"](c);expect(c.opposition).toBe(14);s.seat.unrest=2;s.engine["scoreConflict"](c);expect(c.opposition).toBe(12);c.initiatorSeat=NARN;s.engine["scoreConflict"](c);expect(c.opposition).toBe(10);
 });
 it("Government Hostility applies opposition without making an uncontested war contested / R2 31 Aug 1999",()=>{
  const s=unrestSetup("owner:597");enterUnrest(s);const c=policyConflict(s);c.type="military";c.war=true;c.commitments=[];c.initiationAutomaticSupport=50;c.targetFactionSeat=null;s.engine["scoreConflict"](c);expect(c.opposition).toBe(3);expect(c.contested).toBe(false);expect(c.won).toBe(true);expect(c.commitments).toHaveLength(0);
 });
 it("Government Hostility does not override the non-opposable multisided result",()=>{
  const s=unrestSetup("owner:597");enterUnrest(s);const c=policyConflict(s);c.multiSide=true;c.initiationAutomaticSupport=5;c.commitments=[];s.engine["scoreConflict"](c);expect(c.opposition).toBe(3);expect(c.won).toBe(true);
 });
 it.each(["blank","gone"])("Government Hostility ends opposition when %s",condition=>{const s=unrestSetup("owner:597");enterUnrest(s);const c=policyConflict(s);if(condition==="blank")s.subject.suppressed=true;else s.engine["removeInstance"](s.subject,"discard");expect(s.engine["unrestOpposition"](c)).toBe(0);});
 it("Government Hostility discards at unrest one, while blanking suspends the discard",()=>{
  const s=unrestSetup("owner:597");enterUnrest(s);s.subject.suppressed=true;s.seat.unrest=1;must(chooseAction(s.engine,NARN,"pass"));expect(s.engine.state.instances[s.subject.id].zone).toBe("support");s.engine.state.instances[s.subject.id].suppressed=false;must(chooseAction(s.engine,HUMAN,"pass"));expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
 });
 it("Ivory Towers draws on sponsorship and never on put/return entry",()=>{
  const s=unrestSetup("owner:724"),known=injectCard(s.engine,HUMAN,catalogMap().get("fixture.event.gain-one")!,"deck");s.engine.state.deckOrder[HUMAN].unshift(known.id);enterUnrest(s);expect(s.engine.state.instances[known.id].zone).toBe("hand");s.engine["removeInstance"](s.subject,"discard");const before=s.engine.state.deckOrder[HUMAN].length;s.engine["enterPlay"](s.subject,"support",HUMAN,"returnToPlay");expect(s.engine.state.deckOrder[HUMAN]).toHaveLength(before);
 });
 it("Ivory Towers blocks location abilities and repair before rotation or payment",()=>{
  const s=unrestSetup("owner:724");enterUnrest(s);const def={...catalogMap().get("fixture.human.outpost")!,id:"fixture.ivory-location",identityKey:"fixture.ivory-location",behaviorRefsByRuleset:{"published-original-v1":"location.balus"}};s.engine["deps"].catalog.set(def.id,def);const loc=injectCard(s.engine,HUMAN,def,"support");loc.normalDamage=1;
  expect(s.engine["actionOptions"](HUMAN).some(o=>o.id==="activate:"+loc.id||o.id==="repair:"+loc.id)).toBe(false);const paid=s.seat.appliedInfluence;expect(chooseAction(s.engine,HUMAN,"activate:"+loc.id).ok).toBe(false);expect(chooseAction(s.engine,HUMAN,"repair:"+loc.id).ok).toBe(false);expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(paid);expect(s.engine.state.instances[loc.id].rotated).toBe(false);
 });
 it("Ivory Towers' threshold is three, remains global after source control changes, and respects foreign rotation",()=>{
  const s=unrestSetup("owner:724");enterUnrest(s);const loc=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.outpost")!,"support");s.subject.controllerSeat=NARN;s.seat.unrest=2;expect(s.engine["canRotateCard"](loc)).toBe(true);s.seat.unrest=3;expect(s.engine["canRotateCard"](loc)).toBe(false);expect(()=>s.engine["rotateCard"](loc,HUMAN)).toThrow();s.engine["rotateCard"](loc,NARN);expect(loc.rotated).toBe(true);
 });
 it("Ivory Towers blocks participation but not maintaining an already rotated location",()=>{
  const s=unrestSetup("owner:724");enterUnrest(s);const loc=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.outpost")!,"support"),c=conflictFor(s.engine,s.host.id,"military");c.targetLocationId=loc.id;expect(s.engine["canParticipate"](loc,c,"oppose")).toBe(false);s.seat.unrest=2;expect(s.engine["canRotateCard"](loc)).toBe(true);loc.rotated=true;s.seat.unrest=4;expect(()=>s.engine["rotateCard"](loc)).not.toThrow();
 });
 it("Ivory Towers cannot be sponsored twice globally, including while the first copy is blank",()=>{const s=unrestSetup("owner:724");enterUnrest(s);s.subject.suppressed=true;s.sponsor.rotated=false;const copy=injectCard(s.engine,HUMAN,s.definition,"hand");expect(chooseAction(s.engine,HUMAN,"sponsor:"+copy.id).ok).toBe(false);});
 it.each([true,false])("Judgement by Success changes initiator unrest for outcome %s once, independently of rewards",won=>{
  const s=unrestSetup("owner:740");enterUnrest(s);const c=policyConflict(s);c.commitments=[];c.initiationAutomaticSupport=won?1:0;c.rewardMargin=20;s.engine["scoreConflict"](c);expect(c.won).toBe(won);expect(c.rewardThresholdMet).toBe(false);expect(s.seat.unrest).toBe(won?2:4);s.engine["scoreConflict"](c);expect(s.seat.unrest).toBe(won?2:4);
 });
 it("Judgement ignores helper victories and canceled conflicts; blanking and source removal end future triggers",()=>{
  const s=unrestSetup("owner:740");enterUnrest(s);const c=policyConflict(s);c.initiatorSeat=NARN;c.won=true;s.engine["applyOutcomeUnrest"](c);expect(s.seat.unrest).toBe(3);const other=policyConflict(s);other.won=false;other.status="canceled";s.engine["applyOutcomeUnrest"](other);expect(s.seat.unrest).toBe(3);for(const mode of ["blank","gone"]){const next=policyConflict(s);next.won=false;if(mode==="blank")s.subject.suppressed=true;else s.engine["removeInstance"](s.subject,"discard");s.engine["applyOutcomeUnrest"](next);expect(s.seat.unrest).toBe(3);}
 });
 it("Judgement clamps unrest and uses multisided initiator outcome",()=>{
  const s=unrestSetup("owner:740");enterUnrest(s);const c=policyConflict(s);c.multiSide=true;c.commitments=[];c.initiationAutomaticSupport=1;s.seat.unrest=1;s.engine["scoreConflict"](c);expect(s.seat.unrest).toBe(1);const next=policyConflict(s);next.commitments=[];s.seat.unrest=5;s.engine["scoreConflict"](next);expect(s.seat.unrest).toBe(5);
 });
 it("Judgement reducing unrest to one discards Government Hostility",()=>{
  const s=unrestSetup("owner:740");enterUnrest(s);const gov=injectCard(s.engine,HUMAN,unrestCard("owner:597"),"support");gov.enhancedFactionSeat=HUMAN;s.seat.unrest=2;const c=policyConflict(s);c.commitments=[];c.initiationAutomaticSupport=3;s.engine["scoreConflict"](c);must(chooseAction(s.engine,NARN,"pass"));expect(s.engine.state.instances[gov.id].zone).toBe("discard");
 });
 it.each(["Human","Neutral",null,"Narn"])("Prejudice Grows checks sponsorship loyalty %s",race=>{
  const s=unrestSetup("owner:1127");enterUnrest(s);const peer=statPeer(s,race??"Neutral","character",10,HUMAN),def=s.engine["deps"].catalog.get(peer.definitionId)!;def.printedRace=race;peer.zone="hand";s.sponsor.rotated=false;must(chooseAction(s.engine,HUMAN,"sponsor:"+peer.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));expect(s.seat.unrest).toBe(race==="Narn"?4:3);
 });
 it("Prejudice does not trigger on promotion, replacement, put or return entry",()=>{
  const s=unrestSetup("owner:1127");enterUnrest(s);for(const method of ["putIntoPlay","returnToPlay","replace"] as const){const peer=statPeer(s,"Narn","character",10,HUMAN);s.engine["enterPlay"](peer,"support",HUMAN,method);expect(s.seat.unrest).toBe(3);}const peer=statPeer(s,"Narn","character",10,HUMAN);s.sponsor.rotated=false;must(chooseAction(s.engine,HUMAN,"promote:"+peer.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));expect(s.seat.unrest).toBe(3);
 });
 it("Prejudice targets the sponsoring player rather than a different destination controller",()=>{
  const s=unrestSetup("owner:1127");enterUnrest(s);const peer=statPeer(s,"Narn","character",10,NARN),def=s.engine["deps"].catalog.get(peer.definitionId)!;s.engine["foreignCharacterSponsored"](HUMAN,peer);expect(s.seat.unrest).toBe(4);expect(factionOf(s.engine,NARN).unrest).toBe(3);s.engine["foreignCharacterSponsored"](NARN,peer);expect(s.seat.unrest).toBe(4);
 });
 it("Prejudice's actual unrest change remains after source departure; blanking prevents new triggers",()=>{
  const s=unrestSetup("owner:1127");enterUnrest(s);const peer=injectCard(s.engine,HUMAN,catalogMap().get("fixture.narn.diplomat")!,"support");s.subject.suppressed=true;s.engine["foreignCharacterSponsored"](HUMAN,peer);expect(s.seat.unrest).toBe(3);s.subject.suppressed=false;s.engine["foreignCharacterSponsored"](HUMAN,peer);expect(s.seat.unrest).toBe(4);s.engine["removeInstance"](s.subject,"discard");s.engine["foreignCharacterSponsored"](HUMAN,peer);expect(s.seat.unrest).toBe(4);expect(s.engine.state.changeLog.some(change=>change.kind==="unrest"&&change.unrestSeatId===HUMAN&&change.amount===1)).toBe(true);
 });
 it("Hacker's Intrigue bonus needs a targeted Intrigue conflict, not host participation",()=>{
  const s=unrestSetup("owner:615");enterUnrest(s);const c=policyConflict(s);c.commitments=[];expect(policyRating(s)).toBe(12);expect(s.engine["markTotal"](s.host,"strife")).toBe(0);c.targetFactionSeat=NARN;expect(policyRating(s)).toBe(10);c.targetCardId=s.host.id;expect(policyRating(s)).toBe(12);c.type="diplomacy";expect(policyRating(s)).toBe(10);c.type="intrigue";c.status="canceled";expect(policyRating(s)).toBe(10);
 });
 it("Hacker's mark follows the effective participation ability, not printed conflict type or source ability",()=>{
  const s=unrestSetup("owner:615");enterUnrest(s);const c=policyConflict(s);c.type="psi";c.commitments[0].sourceAbility="intrigue";c.commitments[0].asAbility="psi";expect(s.engine["markTotal"](s.host,"strife")).toBe(0);c.commitments[0].sourceAbility="psi";c.commitments[0].asAbility="intrigue";expect(s.engine["markTotal"](s.host,"strife")).toBe(1);
 });
 it("Hacker adds Strife damage in a real Intrigue attack and does not increase ordinary damage resistance",()=>{
  const s=unrestSetup("owner:615");enterUnrest(s);const peer=statPeer(s,"Narn","character",20),c=conflictFor(s.engine,peer.id,"intrigue");c.targetFactionSeat=HUMAN;must(chooseAction(s.engine,HUMAN,`attack:${s.host.id}:${peer.id}:${c.id}`));expect(s.engine.state.instances[peer.id].normalDamage).toBe(14);expect(s.engine.state.instances[s.host.id].neutralized).toBe(true);
 });
 it("Hacker's conditional Strife is purgable, stays purged while active, and returns after blank/unblank",()=>{
  const s=unrestSetup("owner:615");enterUnrest(s);policyConflict(s);expect(s.engine["markTotal"](s.host,"strife")).toBe(1);s.engine["applyOps"](HUMAN,s.subject,[{op:"purgeMark",mark:"strife",amount:1}],[s.host.id]);expect(s.engine["markTotal"](s.host,"strife")).toBe(0);s.engine["reconcileAttachedMarkPurges"]();expect(s.engine["markTotal"](s.host,"strife")).toBe(0);s.subject.suppressed=true;s.engine["reconcileAttachedMarkPurges"]();s.subject.suppressed=false;expect(s.engine["markTotal"](s.host,"strife")).toBe(1);expect(s.host.marks.strife??0).toBe(0);
 });
 it("Hacker's mark is visible and counted for the host's faction without double counting",()=>{
  const s=unrestSetup("owner:615");enterUnrest(s);policyConflict(s);expect(s.engine["visibleAppliedMarks"](s.host).strife).toBe(1);expect(s.engine["factionMarkTotal"](s.seat,"strife")).toBe(1);expect(conditionalAttachedMarkTotal(s.engine.state,s.host,"strife",s.engine["deps"].catalog)).toBe(1);s.host.controllerSeat=NARN;expect(s.engine["factionMarkTotal"](s.seat,"strife")).toBe(0);expect(s.engine["factionMarkTotal"](factionOf(s.engine,NARN),"strife")).toBe(1);
 });
 it.each(["blank","source-left","host-left","reentry"])("Hacker removes conditional effects when %s",condition=>{
  const s=unrestSetup("owner:615");enterUnrest(s);const c=policyConflict(s);c.commitments[0].entryGeneration=s.host.entryGeneration;
  if(condition==="blank")s.subject.suppressed=true;else if(condition==="source-left")s.engine["removeInstance"](s.subject,"discard");else if(condition==="host-left")s.engine["removeInstance"](s.host,"discard");else s.host.entryGeneration++;
  expect(s.engine["markTotal"](s.host,"strife")).toBe(0);if(condition!=="reentry")expect(policyRating(s)).toBe(10);
 });
 it("Hacker rechecks duplicate and hidden-zone hosts before attachment",()=>{const s=unrestSetup("owner:615");enterUnrest(s);const copy=injectCard(s.engine,HUMAN,s.definition,"support");expect(s.engine["enhancementAttachmentLegal"](copy,s.host)).toBe(false);s.host.zone="hand";expect(s.engine["enhancementAttachmentLegal"](copy,s.host)).toBe(false);});
 it("Reversing Glitch restores Hacker's live bonuses without inventing permanent marks",()=>{
  const s=unrestSetup("owner:615");enterUnrest(s);policyConflict(s);const glitch=injectCard(s.engine,NARN,unrestCard("owner:590"),"hand");must(chooseAction(s.engine,NARN,"play:"+glitch.id));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,s.subject.id));expect(policyRating(s)).toBe(10);expect(s.engine["markTotal"](s.host,"strife")).toBe(0);reverseScoped(s,HUMAN,"owner:590");expect(policyRating(s)).toBe(12);expect(s.engine["markTotal"](s.host,"strife")).toBe(1);
 });
 it("Hacker reads your faction from the enhancement controller, even on a foreign host / R1 You and Your",()=>{
  const s=unrestSetup("owner:615");enterUnrest(s);s.host.controllerSeat=NARN;const c=policyConflict(s);expect(policyRating(s)).toBe(12);c.targetFactionSeat=NARN;expect(policyRating(s)).toBe(10);s.subject.controllerSeat=NARN;expect(policyRating(s)).toBe(12);
 });

 it("Ivory Towers rechecks unrest when a location's saved target choice resumes",()=>{
  const s=unrestSetup("owner:724");enterUnrest(s);s.seat.unrest=2;const location=injectCard(s.engine,HUMAN,unrestCard("owner:214"),"support"),hostDef=s.engine["deps"].catalog.get(s.host.definitionId)!;hostDef.printedRace="Centauri";hostDef.printedAbilities={...hostDef.printedAbilities,leadership:0};const second=statPeer(s,"Centauri","character",10,HUMAN);const secondDef=s.engine["deps"].catalog.get(second.definitionId)!;secondDef.printedAbilities={...secondDef.printedAbilities,leadership:0};
  must(chooseAction(s.engine,HUMAN,"activate:"+location.id));expect(s.engine.state.pending?.options.some(option=>option.id===s.host.id)).toBe(true);const paid=s.seat.appliedInfluence;s.engine.restore(JSON.parse(JSON.stringify(s.engine.snapshot())));factionOf(s.engine,HUMAN).unrest=3;expect(play(s.engine,HUMAN,s.host.id).ok).toBe(false);expect(s.engine.state.instances[location.id].rotated).toBe(false);expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(paid);expect(s.engine.state.instances[s.host.id].continuous).toHaveLength(0);
 });

 it("Ivory Towers ends its rotation ban while blanked and after departure",()=>{
  const s=unrestSetup("owner:724");enterUnrest(s);const location=injectCard(s.engine,HUMAN,catalogMap().get("fixture.human.outpost")!,"support");expect(s.engine["canRotateCard"](location)).toBe(false);s.subject.suppressed=true;expect(s.engine["canRotateCard"](location)).toBe(true);s.subject.suppressed=false;expect(s.engine["canRotateCard"](location)).toBe(false);s.engine["removeInstance"](s.subject,"discard");expect(s.engine["canRotateCard"](location)).toBe(true);
 });

});
