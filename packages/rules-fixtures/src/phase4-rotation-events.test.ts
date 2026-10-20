import { describe, expect, it } from "vitest";
import { HUMAN,NARN,factionOf,must,play,command } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction,conflictFor } from "./passive-wave-fixtures";
import { statPeer } from "./faction-stat-fixtures";
import { reverseScoped } from "./scoped-event-fixtures";
import { rotationEventIds,rotationCard,rotationSetup,useRotation,rotationRating,probeRotationEvent,type RotationSetup } from "./rotation-event-fixtures";
function paymentChoice(s:RotationSetup) {const alternate=statPeer(s,"Human","character",10,HUMAN);alternate.marks={...s.caster.marks};s.engine["deps"].catalog.get(alternate.definitionId)!.boldTraits=[...s.engine["deps"].catalog.get(s.caster.definitionId)!.boldTraits];must(chooseAction(s.engine,HUMAN,"play:"+s.subject.id));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.definition.id==="owner:426"||s.definition.id==="owner:1296"?s.conflict.id:s.target.id));expect(s.engine.state.pending?.resume.flow).toBe("event-rotation-cost");}
describe("Character-paid events / R1 costs, C17, D01, R2 Secret Vorlon Aid 13 Apr 1999",()=>{
 it.each(rotationEventIds)("%s implements its printed effect through commands and choices",id=>{probeRotationEvent(rotationCard(id));});
 it.each(rotationEventIds)("%s refuses an already rotated cost payer",id=>{const s=rotationSetup(id);s.caster.rotated=true;expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);});
 it.each(rotationEventIds)("%s snapshot reproduces its next action",id=>{const s=probeRotationEvent(rotationCard(id)),snap=JSON.parse(JSON.stringify(s.engine.snapshot()));const run=()=>{must(chooseAction(s.engine,NARN,"pass"));const {receipts,...rest}=s.engine.snapshot();return rest;};const before=run();s.engine.restore(snap);expect(run()).toEqual(before);});
 it.each(rotationEventIds)("%s reversal removes effects while preserving the character payment",id=>{
  const s=rotationSetup(id);useRotation(s);reverseScoped(s,NARN,id);expect(s.engine.state.instances[s.caster.id].rotated).toBe(true);
  if(id==="owner:55")expect(s.engine.state.instances[s.target.id].normalDamage).toBe(0);
  if(id==="owner:1216")expect(s.engine["markTotal"](s.engine.state.instances[s.target.id],"conspiracy")).toBe(2);
  if(id==="owner:426"){expect(s.engine.state.vorlonInfluence).toBe(9);expect(s.engine.state.conflicts[0].strengthAdjustments??[]).toHaveLength(0);}
  if(id==="owner:1296")expect(s.engine.state.conflicts[0].strengthAdjustments??[]).toHaveLength(0);
  if(id==="owner:1623"){expect(rotationRating(s)).toBe(8);expect(rotationRating(s,s.otherFleet)).toBe(8);}
 });
 it.each(["event-entry","payer-entry","target-entry","payer-rotated","payer-control","payer-neutralized","payer-blank"])("Alien Scum rechecks %s before spending or rotating",condition=>{
  const s=rotationSetup("owner:55");paymentChoice(s);if(condition==="event-entry")s.subject.entryGeneration++;else if(condition==="payer-entry")s.caster.entryGeneration++;else if(condition==="target-entry")s.target.entryGeneration++;else if(condition==="payer-rotated")s.caster.rotated=true;else if(condition==="payer-control")s.caster.controllerSeat=NARN;else if(condition==="payer-neutralized")s.caster.neutralized=true;else s.caster.suppressed=true;
  expect(play(s.engine,HUMAN,s.caster.id).ok).toBe(false);expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);expect(s.engine.state.instances[s.target.id].normalDamage).toBe(0);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
 });
 it("Rotation payment choices are public, serializable, and chooser-authorized",()=>{
  const s=rotationSetup("owner:1216");paymentChoice(s);const snap=JSON.parse(JSON.stringify(s.engine.snapshot())),decisionId=snap.pending!.decisionId;expect(snap.pending!.visibility).toBe("public");expect(command(s.engine,NARN,"submitChoice",{decisionId,optionIds:[s.caster.id]}).ok).toBe(false);s.engine.restore(snap);must(play(s.engine,HUMAN,s.caster.id));expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
 });
 it("A mark-gated payer can be supporting or Inner Circle, but needs two possessed Vorlon marks",()=>{
  const s=rotationSetup("owner:1296");s.caster.marks.vorlon=1;expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);s.engine.state.instances[s.caster.id].marks.vorlon=2;s.engine.state.instances[s.caster.id].zone="innerCircle";s.engine.state.instances[s.caster.id].neutralizedAtTurn=s.engine.state.turn;expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);
 });
 it("A different eligible character remains a meaningful rotation payment choice",()=>{
  const s=rotationSetup("owner:1296"),other=statPeer(s,"Human","character",10,HUMAN);other.marks.vorlon=2;paymentChoice(s);expect(s.engine.state.pending?.options.some(o=>o.id===other.id)).toBe(true);must(play(s.engine,HUMAN,other.id));must(play(s.engine,HUMAN,"oppose"));expect(s.caster.rotated).toBe(false);expect(other.rotated).toBe(true);expect(s.conflict.strengthAdjustments?.[0].role).toBe("oppose");
 });
 it("Secret Vorlon Aid supports a chosen noninitiator side in a multisided conflict / later R2 reversal",()=>{
  const s=rotationSetup("owner:1296");s.conflict.multiSide=true;s.conflict.commitments=[];s.conflict.initiationAutomaticSupport=3;useRotation(s,"support:"+NARN);s.engine["scoreConflict"](s.conflict);expect(s.conflict.sides[HUMAN]).toBe(3);expect(s.conflict.sides[NARN]).toBe(5);expect(s.conflict.won).toBe(false);expect(s.conflict.commitments).toHaveLength(0);
 });
 it("Secret Vorlon Aid composes with initiation support on the same side",()=>{
  const s=rotationSetup("owner:1296");s.conflict.multiSide=true;s.conflict.commitments=[];s.conflict.initiationAutomaticSupport=3;useRotation(s);s.engine["scoreConflict"](s.conflict);expect(s.conflict.sides[HUMAN]).toBe(8);expect(s.conflict.won).toBe(true);
 });
 it("The side chooser exposes no opposition for a non-opposable conflict and can resume from JSON",()=>{
  const s=rotationSetup("owner:1296");s.conflict.multiSide=true;paymentChoice(s);must(play(s.engine,HUMAN,s.caster.id));expect(s.engine.state.pending?.resume.flow).toBe("event-strength-choice");expect(s.engine.state.pending?.options.some(o=>o.id==="oppose")).toBe(false);expect(s.caster.rotated).toBe(false);const snap=JSON.parse(JSON.stringify(s.engine.snapshot()));s.engine.restore(snap);must(play(s.engine,HUMAN,"support:"+NARN));expect(s.engine.state.conflicts[0].strengthAdjustments?.[0].sideSeat).toBe(NARN);
 });
 it.each(["canceled","wrong-type","payer-entry","payer-marks"])("The saved side choice rejects %s before costs",condition=>{
  const s=rotationSetup("owner:1296");paymentChoice(s);must(play(s.engine,HUMAN,s.caster.id));if(condition==="canceled")s.conflict.status="canceled";else if(condition==="wrong-type")s.conflict.type="diplomacy";else if(condition==="payer-entry")s.caster.entryGeneration++;else s.caster.marks.vorlon=1;expect(play(s.engine,HUMAN,"support:"+HUMAN).ok).toBe(false);expect(s.engine.state.instances[s.caster.id].rotated).toBe(false);expect(s.engine.state.conflicts[0].strengthAdjustments??[]).toHaveLength(0);
 });
 it.each(["owner:426","owner:1296"])("%s excludes wrong-type and declared conflicts",id=>{const s=rotationSetup(id);s.conflict.type="military";expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);s.engine.state.conflicts[0].type="intrigue";s.engine.state.conflicts[0].status="declared";expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);});
 it("Early Warning cannot supply opposition to a non-opposable conflict",()=>{const s=rotationSetup("owner:426");s.conflict.multiSide=true;expect(chooseAction(s.engine,HUMAN,"play:"+s.subject.id).ok).toBe(false);expect(s.caster.rotated).toBe(false);});
 it("Early Warning snapshots current Vorlon influence before its gain and applies no participant",()=>{
  const s=rotationSetup("owner:426");paymentChoice(s);s.engine.state.vorlonInfluence=12;must(play(s.engine,HUMAN,s.caster.id));expect(s.conflict.strengthAdjustments?.[0].amount).toBe(12);expect(s.engine.state.vorlonInfluence).toBe(13);s.engine.state.vorlonInfluence=19;s.engine["scoreConflict"](s.conflict);expect(s.conflict.opposition).toBe(32);expect(s.conflict.commitments).toHaveLength(1);
 });
 it("Early Warning still applies its current amount when elder influence increases are locked",()=>{const s=rotationSetup("owner:426");s.engine.state.shadowVorlonInfluenceLocked=true;useRotation(s);expect(s.engine.state.vorlonInfluence).toBe(9);expect(s.conflict.strengthAdjustments?.[0].amount).toBe(9);});
 it("Applied strength persists after its payer leaves and is exposed to every seat",()=>{
  const s=rotationSetup("owner:1296");useRotation(s);s.engine["removeInstance"](s.caster,"discard");s.engine["scoreConflict"](s.conflict);expect(s.conflict.support).toBe(5);for(const seat of [HUMAN,NARN])expect(s.engine.project(seat).conflicts[0].appliedStrength?.[0].amount).toBe(5);
 });
 it("Reversal removes only its own stacked strength record and is idempotent",()=>{
  const s=rotationSetup("owner:1296");useRotation(s);const second=injectCard(s.engine,HUMAN,s.definition,"hand"),caster=statPeer(s,"Human","character",10,HUMAN);caster.marks.vorlon=2;const next={...s,subject:second,caster};useRotation(next);expect(s.conflict.strengthAdjustments).toHaveLength(2);reverseScoped(s,NARN,s.definition.id);expect(s.engine.state.conflicts[0].strengthAdjustments).toHaveLength(1);const operation=s.engine.state.operations.find(op=>op.kind==="conflictStrength"&&op.reversed)!;s.engine["reverseBenefit"](operation);expect(s.engine.state.conflicts[0].strengthAdjustments).toHaveLength(1);s.engine["scoreConflict"](s.engine.state.conflicts[0]);expect(s.engine.state.conflicts[0].support).toBe(5);
 });
 it("Redeemed may use its own recipient for the Destiny rotation cost",()=>{
  const s=rotationSetup("owner:1216");s.target.marks={};s.caster.marks={destiny:1,conspiracy:1};useRotation({...s,target:s.caster});expect(s.caster.marks.conspiracy).toBe(0);expect(s.caster.marks.destiny).toBe(1);
 });
 it("Redeemed rejects a recipient whose last Conspiracy mark disappeared before payment",()=>{const s=rotationSetup("owner:1216");paymentChoice(s);s.target.marks={};expect(play(s.engine,HUMAN,s.caster.id).ok).toBe(false);expect(s.engine.state.instances[s.caster.id].rotated).toBe(false);expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);});
 it.each(["Neutral","Human",null])("Alien Scum cannot target loyalty %s",race=>{const s=rotationSetup("owner:55");s.engine["deps"].catalog.get(s.target.definitionId)!.printedRace=race;expect(s.engine["eventAdditionalTargetLegal"](HUMAN,s.engine["behavior"](s.subject)!.event!,s.target)).toBe(false);});
 it("Alien Scum uses the actor's directed tension, ignores unrest and attack resistance, and can target an owned foreign character",()=>{
  const s=rotationSetup("owner:55");s.target.controllerSeat=HUMAN;s.target.attackDamageResistUntilEot=50;factionOf(s.engine,NARN).unrest=5;s.engine.state.tensions["Narn->Human"]=1;useRotation(s);expect(s.target.normalDamage).toBe(4);
 });
 it("Victory in My Grasp affects current fleets of every faction and snapshots the ambassador's marks",()=>{
  const s=rotationSetup("owner:1623");s.ownFleet.normalDamage=3;useRotation(s);expect(rotationRating(s)).toBe(7);s.caster.marks.destiny=5;expect(rotationRating(s)).toBe(7);const late=statPeer(s,"Human","fleet",8,HUMAN);expect(rotationRating(s,late)).toBe(8);
 });
 it("Victory in My Grasp includes neutralized fleets without unneutralizing them",()=>{const s=rotationSetup("owner:1623");s.otherFleet.neutralized=true;useRotation(s);expect(rotationRating(s,s.otherFleet)).toBe(0);s.otherFleet.neutralized=false;expect(rotationRating(s,s.otherFleet)).toBe(10);});
 it("Victory's modifier expires at end of turn",()=>{const s=rotationSetup("owner:1623");useRotation(s);for(const seat of s.engine.state.factions){seat.influenceRating=10;seat.appliedInfluence=0;seat.powerBonus=0;}s.engine["expireEndOfTurn"]();expect(s.engine.state.instances[s.ownFleet.id].continuous).toHaveLength(0);expect(rotationRating(s)).toBe(8);});
});
