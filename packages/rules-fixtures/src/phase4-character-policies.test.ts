import { reverseScoped } from "./scoped-event-fixtures";
import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play, command } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import { statPeer } from "./faction-stat-fixtures";
import { characterPolicyIds, characterPolicyCard, characterPolicySetup, characterRating, probeCharacterPolicy, lennierInHand, sponsorLennier, equipWeapon, weaponFor, nightwatchConflict, pierceContribution } from "./character-policy-fixtures";
describe("Character policies / R1 Effects and R2 Londo, Pierce, Delenn",()=>{
 it.each(characterPolicyIds)("%s full behavior through semantic actions",id=>{probeCharacterPolicy(characterPolicyCard(id));});
 it.each(characterPolicyIds)("%s snapshot preserves live behavior and next action",id=>{
  const s=probeCharacterPolicy(characterPolicyCard(id)), snapshot=JSON.parse(JSON.stringify(s.engine.snapshot()));
  const run=()=>{must(chooseAction(s.engine,NARN,"pass"));const {receipts,...rest}=s.engine.snapshot();return rest;};
  const first=run();s.engine.restore(snapshot);expect(run()).toEqual(first);
 });
 it.each(["owner:769","owner:1098"])("%s cannot be sponsored without funds",id=>{const s=characterPolicySetup(id);s.engine["removeInstance"](s.subject,"discard");const copy=injectCard(s.engine,HUMAN,s.definition,"hand");factionOf(s.engine,HUMAN).influenceRating=0;expect(chooseAction(s.engine,HUMAN,"sponsor:"+copy.id).ok).toBe(false);expect(s.engine.state.instances[copy.id].zone).toBe("hand");});
 it("Delenn offers a specific sponsor choice, pays four less and does not rotate",()=>{
  const s=characterPolicySetup("owner:344"), other=s.sponsor;const lennier=lennierInHand(s);
  must(chooseAction(s.engine,HUMAN,"sponsor:"+lennier.id));expect(s.engine.state.pending?.options.find(o=>o.id===s.subject.id)?.label).toContain("0 influence");expect(s.engine.state.pending?.options.find(o=>o.id===other.id)?.label).toContain("4 influence");
  must(play(s.engine,HUMAN,s.subject.id));expect(s.subject.rotated).toBe(false);expect(other.rotated).toBe(false);expect(s.seat.appliedInfluence).toBe(0);
 });
 it("Delenn can sponsor Lennier while rotated but another sponsor pays normal cost",()=>{
  const s=characterPolicySetup("owner:344");s.subject.rotated=true;sponsorLennier(s);expect(s.subject.rotated).toBe(true);
  const t=characterPolicySetup("owner:344"), card=lennierInHand(t);must(chooseAction(t.engine,HUMAN,"sponsor:"+card.id));must(play(t.engine,HUMAN,t.sponsor.id));expect(t.seat.appliedInfluence).toBe(4);expect(t.sponsor.rotated).toBe(true);
 });
 it("Delenn does not discount Ranger Lennier, promotion, or another sponsor",()=>{
  const s=characterPolicySetup("owner:344"), peer=statPeer(s,"Minbari","character",5,HUMAN), def=s.engine["deps"].catalog.get(peer.definitionId)!;def.name="Ranger Lennier";def.printedCost=8;
  expect(s.engine["sponsorCost"](s.seat,def,undefined,s.subject.id)).toBe(8);def.name="Lennier";expect(s.engine["sponsorCost"](s.seat,def,undefined,s.subject.id)).toBe(4);expect(s.engine["sponsorCost"](s.seat,def,undefined,s.sponsor.id)).toBe(8);expect(s.engine["factionCostDelta"](s.seat,def,true)).toBe(0);
 });
 it.each(["blank","neutralized","left","new-generation"])("Delenn rechecks %s at the sponsor choice",condition=>{
  const s=characterPolicySetup("owner:344"), card=lennierInHand(s);must(chooseAction(s.engine,HUMAN,"sponsor:"+card.id));s.seat.influenceRating=1;
  if(condition==="blank")s.subject.suppressed=true;else if(condition==="neutralized")s.subject.neutralized=true;else if(condition==="left")s.engine["removeInstance"](s.subject,"discard");else s.subject.entryGeneration++;
  expect(play(s.engine,HUMAN,s.subject.id).ok).toBe(false);expect(s.engine.state.instances[card.id].zone).toBe("hand");expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);
 });
 it("Delenn's pending choice survives serialization and rejects the wrong seat",()=>{
  const s=characterPolicySetup("owner:344"), card=lennierInHand(s);must(chooseAction(s.engine,HUMAN,"sponsor:"+card.id));const snap=s.engine.snapshot(),decisionId=snap.pending!.decisionId;
  expect(command(s.engine,NARN,"submitChoice",{decisionId,optionIds:[s.subject.id]}).ok).toBe(false);s.engine.restore(snap);must(play(s.engine,HUMAN,s.subject.id));expect(s.engine.state.instances[card.id].zone).toBe("support");
 });
 it.each([0,50])("Build Infrastructure exposes only affordable sponsors with %s influence",funds=>{
  const s=characterPolicySetup("owner:344");for(const c of Object.values(s.engine.state.instances))if(c.zone==="agenda"&&c.controllerSeat===HUMAN)s.engine["removeInstance"](c,"discard");injectCard(s.engine,HUMAN,characterPolicyCard("owner:176"),"agenda");s.seat.influenceRating=funds;const card=lennierInHand(s);must(chooseAction(s.engine,HUMAN,"sponsor:"+card.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick"){expect(s.engine.state.pending.options.some(o=>o.id==="faction")).toBe(funds>=4);must(play(s.engine,HUMAN,s.subject.id));}expect(s.engine.state.instances[card.id].zone).toBe("support");expect(s.seat.appliedInfluence).toBe(0);
 });
 it("Lady Daggair counts both rows, neutralized wives, and foreign wives with opposite signs",()=>{
  const s=characterPolicySetup("owner:769"), own=statPeer(s,"Centauri","character",10,HUMAN),foreign=statPeer(s,"Centauri");for(const c of [own,foreign])s.engine["deps"].catalog.get(c.definitionId)!.boldTraits=["Wife of Londo."];
  own.neutralized=true;expect(characterRating(s)).toBe(3);expect(characterRating(s,"intrigue")).toBe(4);foreign.zone="discard";expect(characterRating(s)).toBe(4);own.zone="innerCircle";expect(characterRating(s)).toBe(4);own.controllerSeat=NARN;expect(characterRating(s)).toBe(2);own.suppressed=true;expect(characterRating(s)).toBe(2);own.suppressedBoldTraits=["Wife of Londo."];expect(characterRating(s)).toBe(3);
 });
 it("R1 Boldface: Lady Daggair loses her effect when blanked but retains Wife; fleet wives never count",()=>{
  const s=characterPolicySetup("owner:769"), fleet=statPeer(s,"Centauri","fleet",5,HUMAN);s.engine["deps"].catalog.get(fleet.definitionId)!.boldTraits=["Wife of Londo."];expect(characterRating(s)).toBe(3);s.subject.suppressed=true;expect(characterRating(s)).toBe(2);expect(s.engine["effectiveBoldTraits"](s.subject)).toContain("Wife of Londo.");s.subject.suppressed=false;expect(characterRating(s)).toBe(3);
 });
 it("Lady Daggair losing a wife rechecks the damage threshold",()=>{
  const s=characterPolicySetup("owner:769"),wife=statPeer(s,"Centauri","character",10,HUMAN);s.engine["deps"].catalog.get(wife.definitionId)!.boldTraits=["Wife of Londo."];s.engine["damage"](s.subject,4,false);expect(s.subject.neutralized).toBe(false);s.engine["removeInstance"](wife,"discard");must(chooseAction(s.engine,NARN,"pass"));expect(s.engine.state.instances[s.subject.id].neutralized).toBe(true);
 });
 it("Londo Diplomat recalculates each two Babylon 5 influence, including continuous influence",()=>{
  const s=characterPolicySetup("owner:818");for(const [influence,expected] of [[1,4],[2,5],[7,7],[4,6],[0,4]]){s.engine.state.babylon5Influence=influence;expect(characterRating(s)).toBe(expected);}s.subject.suppressed=true;s.engine.state.babylon5Influence=10;expect(characterRating(s)).toBe(4);s.subject.suppressed=false;expect(characterRating(s)).toBe(9);const source=injectCard(s.engine,NARN,characterPolicyCard("owner:1606"),"support");expect(characterRating(s)).toBe(11);source.suppressed=true;expect(characterRating(s)).toBe(9);
 });
 it("Londo blocks new Shadow marks, not other marks or marks gained while blanked",()=>{
  const s=characterPolicySetup("owner:818"), source=statPeer(s);s.engine["applyOps"](HUMAN,source,[{op:"addMark",mark:"shadow",amount:1}],[s.subject.id]);expect(s.subject.marks.shadow??0).toBe(0);
  s.engine["applyOps"](HUMAN,source,[{op:"addMark",mark:"doom",amount:1}],[s.subject.id]);expect(s.subject.marks.doom).toBe(1);s.subject.suppressed=true;s.engine["applyOps"](HUMAN,source,[{op:"addMark",mark:"shadow",amount:1}],[s.subject.id]);s.subject.suppressed=false;expect(s.subject.marks.shadow).toBe(1);
 });
 it("Londo's prohibition does not prevent another character in his faction gaining Shadow marks",()=>{
  const s=characterPolicySetup("owner:818"),peer=statPeer(s,"Centauri","character",10,HUMAN);s.engine["applyOps"](HUMAN,s.subject,[{op:"addMark",mark:"shadow",amount:1}],[peer.id]);expect(peer.marks.shadow).toBe(1);
 });
 it("Londo refuses a bestowed Shadow mark attachment while his text is active",()=>{
  const s=characterPolicySetup("owner:818"), def={...characterPolicyCard("owner:258"),id:"fixture.shadow-weapon",identityKey:"fixture.shadow-weapon",printedMarks:{shadow:1},raceRestricted:false};s.engine["deps"].catalog.set(def.id,def);const weapon=injectCard(s.engine,HUMAN,def,"support");expect(s.engine["enhancementAttachmentLegal"](weapon,s.subject)).toBe(false);s.subject.suppressed=true;expect(s.engine["enhancementAttachmentLegal"](weapon,s.subject)).toBe(true);
 });
 it("Londo keeps his personal Strife after losing a weapon, and a later first weapon triggers again",()=>{
  const s=characterPolicySetup("owner:820"),weapon=equipWeapon(s);expect(s.engine["markTotal"](s.subject,"strife")).toBe(2);s.engine["removeInstance"](weapon,"discard");expect(s.engine["markTotal"](s.subject,"strife")).toBe(1);s.sponsor.rotated=false;equipWeapon(s);expect(s.subject.marks.strife).toBe(2);
 });
 it("Londo gains no bonus for a second weapon or reattaching the same weapon",()=>{
  const s=characterPolicySetup("owner:820"),first=equipWeapon(s);s.engine["applyAttachEnhancement"](HUMAN,first.id,s.subject.id,false);expect(s.subject.marks.strife).toBe(1);
  const def={...characterPolicyCard("owner:258"),id:"fixture.nonexclusive-weapon",identityKey:"fixture.nonexclusive-weapon",behaviorRefsByRuleset:{"published-original-v1":"enhancement.armor-1"}};s.engine["deps"].catalog.set(def.id,def);const second=injectCard(s.engine,HUMAN,def,"support");s.engine["applyAttachEnhancement"](HUMAN,second.id,s.subject.id,false);expect(s.subject.marks.strife).toBe(1);
 });
 it("Londo's weapon trigger is suppressed by blanking",()=>{
  const s=characterPolicySetup("owner:820");s.subject.suppressed=true;equipWeapon(s);expect(s.subject.marks.strife??0).toBe(0);
 });
 it("Pierce doubles the current contribution after bonuses and damage only in resolution support / D01",()=>{
  const s=characterPolicySetup("owner:1098"),c=nightwatchConflict(s);s.subject.printedDelta.diplomacy=1;s.subject.continuous.push({sourceId:s.subject.id,createsPsi:false,ability:"diplomacy",amount:2,until:"endOfTurn"});s.subject.normalDamage=1;expect(pierceContribution(s)).toBe(12);expect(characterRating(s)).toBe(6);s.subject.resolutionDouble=true;expect(pierceContribution(s)).toBe(24);s.subject.resolutionDouble=false;s.engine.state.phase="action";expect(pierceContribution(s)).toBe(6);s.engine.state.phase="resolution";c.commitments.find(e=>e.instanceId===s.subject.id)!.role="oppose";expect(pierceContribution(s)).toBe(6);
 });
 it.each(["blank","neutralized","new-generation","not-nightwatch"])("Pierce does not double when %s",condition=>{
  const s=characterPolicySetup("owner:1098"),c=nightwatchConflict(s);if(condition==="blank")s.subject.suppressed=true;else if(condition==="neutralized")s.subject.neutralized=true;else if(condition==="new-generation") {const entry=c.commitments.find(e=>e.instanceId===s.subject.id)!;entry.entryGeneration=s.subject.entryGeneration;s.subject.entryGeneration++;}else c.initiatingCardTraits=[];expect(pierceContribution(s)).toBe(condition==="neutralized"||condition==="new-generation"?0:4);
 });
 it("Pierce recognizes the generating Nightwatch card even after it leaves or loses its trait",()=>{
  const s=characterPolicySetup("owner:1098"),source=statPeer(s,"Human","character",10,HUMAN);s.engine["deps"].catalog.get(source.definitionId)!.boldTraits=["Nightwatch."];s.engine.state.conflicts=[];s.engine["applyOps"](HUMAN,source,[{op:"generateConflict",conflictType:"diplomacy"}],[]);const c=s.engine.state.conflicts[0];must(chooseAction(s.engine,HUMAN,`support:${s.subject.id}:${c.id}`));s.engine["removeInstance"](source,"discard");s.engine.state.phase="resolution";expect(pierceContribution(s)).toBe(8);expect(characterRating(s)).toBe(4);expect(c.initiatingCardTraits).toEqual(["Nightwatch."]);
 });
 it("Contact with Shadows records no forbidden mark and reversal only removes actual effects",()=>{
  const s=characterPolicySetup("owner:818"),source=injectCard(s.engine,HUMAN,characterPolicyCard("owner:273"),"hand"),before=s.engine.state.shadowInfluence;
  must(chooseAction(s.engine,HUMAN,"play:"+source.id));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.subject.id));
  expect(s.subject.marks.shadow??0).toBe(0);expect(s.engine.state.shadowInfluence).toBe(before+1);
  reverseScoped(s,NARN,"owner:273");expect(s.engine.state.shadowInfluence).toBe(before);expect(s.engine.state.instances[s.subject.id].marks.shadow??0).toBe(0);
 });
 it("A Shadow mark gained while Londo is blank can be reversed after his text returns",()=>{
  const s=characterPolicySetup("owner:818");s.subject.suppressed=true;const source=injectCard(s.engine,HUMAN,characterPolicyCard("owner:273"),"hand");must(chooseAction(s.engine,HUMAN,"play:"+source.id));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.subject.id));expect(s.subject.marks.shadow).toBe(1);s.subject.suppressed=false;reverseScoped(s,NARN,"owner:273");expect(s.engine.state.instances[s.subject.id].marks.shadow??0).toBe(0);
 });
 it("Londo also forbids temporary marks, conversion choices and source-bestowed marks",()=>{
  const s=characterPolicySetup("owner:818"),peer=statPeer(s);s.engine["applyOps"](HUMAN,peer,[{op:"temporaryMark",mark:"shadow",amount:1}],[s.subject.id]);expect(s.subject.temporaryMarkGrants??[]).toHaveLength(0);s.engine["giveMarks"](s.seat,{shadow:1},peer.id,true);expect(s.subject.marks.shadow??0).toBe(0);
  const event=injectCard(s.engine,HUMAN,characterPolicyCard("owner:325"),"hand");must(chooseAction(s.engine,HUMAN,"play:"+event.id));expect(s.engine.state.pending?.options.some(option=>option.id==="1:shadow")).toBe(false);expect(s.engine.state.pending?.options.some(option=>option.id==="1:vorlon")).toBe(true);
 });
 it("Pierce's bonus applies to the scored conflict alone and never to ordinary attack abilities",()=>{
  const s=characterPolicySetup("owner:1098"),c=nightwatchConflict(s);expect(characterRating(s)).toBe(4);s.engine["scoreConflict"](c);expect(c.support).toBe(8);
  const other={...c,id:"other",initiatingCardTraits:[]};expect(pierceContribution(s,other)).toBe(4);s.subject.normalDamage=4;s.engine["checkNeutralization"](s.subject);expect(s.subject.neutralized).toBe(true);
 });
 it("Delenn charges the live affordable price after her discount is blanked",()=>{
  const s=characterPolicySetup("owner:344"),card=lennierInHand(s);must(chooseAction(s.engine,HUMAN,"sponsor:"+card.id));s.subject.suppressed=true;must(play(s.engine,HUMAN,s.subject.id));expect(s.engine.state.instances[card.id].zone).toBe("support");expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);expect(s.engine.state.factions.find(f=>f.seatId===HUMAN)!.appliedInfluence).toBe(4);
 });

});
