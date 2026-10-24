import {describe,expect,it} from "vitest";
import {HUMAN,NARN,factionOf,must,play} from "./helpers";
import {injectCard} from "./card-matrix/inject";
import {chooseAction,conflictFor} from "./passive-wave-fixtures";
import {factionStatIds,factionStatCard,factionStatSetup,enterFactionStat,statPeer,statRating,statPower,probeFactionStat} from "./faction-stat-fixtures";
describe("Live faction stats, agenda power and attack modifiers",()=>{
 it.each(factionStatIds)("%s complete legal entry and mechanism",id=>{probeFactionStat(factionStatCard(id));});
 it.each(factionStatIds)("%s unaffordable entry does not rotate or enter",id=>{const s=factionStatSetup(id);s.seat.influenceRating=0;if(s.definition.primaryType==="agenda")s.sponsor.rotated=true;expect(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(s.definition.primaryType==="agenda");});
 it.each(factionStatIds)("%s saved state replays identically",id=>{const s=probeFactionStat(factionStatCard(id)),snap=JSON.parse(JSON.stringify(s.engine.snapshot()));const run=()=>{must(chooseAction(s.engine,NARN,"pass"));const{receipts,...rest}=s.engine.snapshot();return rest;};const first=run();s.engine.restore(snap);expect(run()).toEqual(first);});
 it("Leading the Races counts racial types once, including Neutral and one Non-Aligned category",()=>{
  const s=factionStatSetup("owner:782");enterFactionStat(s);const before=statPower(s);
  const neutral=statPeer(s,"Neutral","character",10,HUMAN);neutral.zone="innerCircle";expect(statPower(s)).toBe(before+1);
  const neutral2=statPeer(s,"Neutral","character",10,HUMAN);neutral2.zone="innerCircle";expect(statPower(s)).toBe(before+1);
  const na=statPeer(s,"Non-Aligned","character",10,HUMAN);na.zone="innerCircle";const na2=statPeer(s,"Non-Aligned","character",10,HUMAN);na2.zone="innerCircle";expect(statPower(s)).toBe(before+2);na.neutralized=true;neutral.rotated=true;expect(statPower(s)).toBe(before+2);na.controllerSeat=NARN;na2.zone="support";expect(statPower(s)).toBe(before+1);
 });
 it("Leading the Races uses only the current ambassador's possessed Destiny, not faction marks or promotion",()=>{
  const s=factionStatSetup("owner:782");enterFactionStat(s);s.sponsor.rotated=false;const peer=statPeer(s,"Neutral","character",10,HUMAN),def=s.engine["deps"].catalog.get(peer.definitionId)!;peer.marks.destiny=10;
  expect(s.engine["sponsorCost"](s.seat,def)).toBe(3);s.sponsor.marks.destiny=2;expect(s.engine["sponsorCost"](s.seat,def)).toBe(1);
  const promote=s.engine["promotionCost"](s.seat,peer);s.subject.suppressed=true;expect(s.engine["promotionCost"](s.seat,peer)).toBe(promote);s.subject.suppressed=false;peer.zone="hand";const paid=s.seat.appliedInfluence;must(chooseAction(s.engine,HUMAN,"sponsor:"+peer.id));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));expect(s.seat.appliedInfluence-paid).toBe(1);
 });
 it.each(["blank","hidden","gone"])("Leading the Races loses its live power and discounts when %s",condition=>{const s=factionStatSetup("owner:782");enterFactionStat(s);s.sponsor.marks.destiny=2;const peer=statPeer(s,"Neutral","character",10,HUMAN),def=s.engine["deps"].catalog.get(peer.definitionId)!;if(condition==="blank")s.subject.suppressed=true;else if(condition==="hidden")s.subject.faceDown=true;else s.engine["removeInstance"](s.subject,"discard");expect(statPower(s)).toBe(s.seat.influenceRating+s.seat.powerBonus);expect(s.engine["sponsorCost"](s.seat,def)).toBe(3);});
 it("Never Again counts ready fleets of every race using unmodified Military, ignoring leadership, damage and boosts",()=>{
  const s=factionStatSetup("owner:987");enterFactionStat(s);const before=statPower(s),big=statPeer(s,"Human","fleet",5,HUMAN),small=statPeer(s,"Neutral","fleet",4,HUMAN);small.printedDelta.military=20;big.normalDamage=2;expect(statPower(s)).toBe(before+1);big.rotated=true;expect(statPower(s)).toBe(before);big.rotated=false;big.neutralized=true;expect(statPower(s)).toBe(before);big.neutralized=false;big.controllerSeat=NARN;expect(statPower(s)).toBe(before);
 });
 it("Never Again benefits all controlled fleets without requiring participation and does not stack per conflict",()=>{
  const s=factionStatSetup("owner:987");enterFactionStat(s);const fleet=statPeer(s,"Human","fleet",6,HUMAN),target=statPeer(s,"Human","character",10,HUMAN),c=conflictFor(s.engine,target.id,"military");c.targetCardId=target.id;expect(statRating(s,fleet,"military")).toBe(8);s.engine.state.conflicts.push({...c,id:c.id+"-two"});expect(statRating(s,fleet,"military")).toBe(8);c.type="intrigue";s.engine.state.conflicts.pop();expect(statRating(s,fleet,"military")).toBe(6);c.type="military";c.status="canceled";expect(statRating(s,fleet,"military")).toBe(6);
 });
 it("Never Again removal checks damage against the lost defense bonus",()=>{
  const s=factionStatSetup("owner:987");enterFactionStat(s);const fleet=statPeer(s,"Human","fleet",5,HUMAN),c=conflictFor(s.engine,fleet.id,"military");c.targetFactionSeat=HUMAN;s.engine["damage"](fleet,5,false);expect(fleet.neutralized).toBe(false);s.engine["removeInstance"](s.subject,"discard");must(chooseAction(s.engine,NARN,"pass"));expect(s.engine.state.instances[fleet.id].neutralized).toBe(true);
 });
 it("Welles counts Human Nightwatch IC characters, including himself, and all non-Human controlled characters",()=>{
  const s=factionStatSetup("owner:929");enterFactionStat(s);const peer=statPeer(s,"Human","character",10,HUMAN),def=s.engine["deps"].catalog.get(peer.definitionId)!;def.boldTraits=["Nightwatch."];peer.zone="innerCircle";peer.neutralized=true;expect(statRating(s)).toBe(5);expect(statRating(s,s.subject,"intrigue")).toBe(2);peer.zone="support";expect(statRating(s)).toBe(4);peer.zone="innerCircle";peer.suppressed=true;expect(statRating(s)).toBe(5);peer.suppressedBoldTraits=["Nightwatch."];expect(statRating(s)).toBe(4);peer.suppressedBoldTraits=[];peer.suppressed=false;peer.controllerSeat=NARN;expect(statRating(s)).toBe(4);
  const alien=statPeer(s,"Neutral","character",10,HUMAN);alien.neutralized=true;expect(statRating(s)).toBe(1);const fleet=statPeer(s,"Narn","fleet",10,HUMAN);expect(statRating(s)).toBe(1);alien.zone="discard";expect(statRating(s)).toBe(4);void fleet;
 });
 it("Welles does not count a Nightwatch fleet or a foreign IC member",()=>{const s=factionStatSetup("owner:929");enterFactionStat(s);const fleet=statPeer(s,"Human","fleet",10,HUMAN),foreign=statPeer(s);for(const c of [fleet,foreign]){s.engine["deps"].catalog.get(c.definitionId)!.boldTraits=["Nightwatch."];c.zone="innerCircle";}expect(statRating(s)).toBe(4);});
 it.each(["owner:1012","owner:946"])("%s bonus is applied in an actual attack exchange",id=>{
  const s=factionStatSetup(id);enterFactionStat(s);const ability=id==="owner:946"?"psi":"intrigue",peer=statPeer(s,id==="owner:946"?"Human":"Non-Aligned","character",10),c=conflictFor(s.engine,peer.id,ability);s.subject.printedDelta[ability]=10;
  must(chooseAction(s.engine,HUMAN,`attack:${s.subject.id}:${peer.id}:${c.id}`));expect(peer.neutralized).toBe(true);expect(s.subject.normalDamage).toBe(id==="owner:946"?8:10);
 });
 it("Mr Jones receives the Psi outgoing bonus and resistance when defending too",()=>{
  const s=factionStatSetup("owner:946");enterFactionStat(s);s.subject.printedDelta.psi=10;const peer=statPeer(s,"Narn","character",10),c=conflictFor(s.engine,s.subject.id,"psi");c.initiatorSeat=NARN;must(chooseAction(s.engine,NARN,`attack:${peer.id}:${s.subject.id}:${c.id}`));expect(s.subject.normalDamage).toBe(8);expect(peer.neutralized).toBe(true);
 });
 it("Non-Aligned Fanatic gets no bonus while defending or against fleets and non-NA characters",()=>{
  const s=factionStatSetup("owner:1012");enterFactionStat(s);for(const peer of [statPeer(s,"Human"),statPeer(s,"Non-Aligned","fleet")])expect(s.engine["characterAttackModifier"](s.subject,peer,"intrigue",true,"outgoing")).toBe(0);
  const peer=statPeer(s,"Non-Aligned");expect(s.engine["characterAttackModifier"](s.subject,peer,"intrigue",false,"outgoing")).toBe(0);s.subject.suppressed=true;expect(s.engine["characterAttackModifier"](s.subject,peer,"intrigue",true,"outgoing")).toBe(0);
 });
 it("Fanatic requires two actual Non-Aligned factions and rechecks the current faction roster",()=>{
  const s=factionStatSetup("owner:1012");factionOf(s.engine,NARN).race="Narn";expect(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id).ok).toBe(false);factionOf(s.engine,NARN).race="Non-Aligned";factionOf(s.engine,HUMAN).race="Human";expect(chooseAction(s.engine,HUMAN,"sponsor:"+s.subject.id).ok).toBe(false);
  factionOf(s.engine,HUMAN).race="Non-Aligned";enterFactionStat(s);
 });
 it("Mr Jones grants ISA members normal cost but preserves ordinary Human and foreign nonmember sponsorship",()=>{
  const s=factionStatSetup("owner:946");s.seat.race="Narn";expect(s.engine["sponsorCost"](s.seat,s.definition)).toBe(18);s.engine.state.isa.exists=true;s.engine.state.isa.members=[HUMAN];expect(s.engine["sponsorCost"](s.seat,s.definition)).toBe(9);enterFactionStat(s);expect(s.seat.appliedInfluence).toBe(9);
 });
 it("Mr Jones has no bonus or resistance outside Psi attacks; resistance follows halving",()=>{
  const s=factionStatSetup("owner:946");enterFactionStat(s);const peer=statPeer(s);expect(s.engine["resist"](s.subject,7,"intrigue",false,peer,true)).toBe(7);expect(s.engine["resist"](s.subject,7,"psi",true,peer,true)).toBe(2);s.engine["damage"](s.subject,3,false);expect(s.subject.normalDamage).toBe(3);s.subject.suppressed=true;expect(s.engine["resist"](s.subject,7,"psi",false,peer,true)).toBe(7);
 });
 it.each(["blank","hidden","gone"])("Never Again ends live fleet and power bonuses when %s",condition=>{
  const s=factionStatSetup("owner:987");enterFactionStat(s);s.seat.powerBonus=3;const fleet=statPeer(s,"Human","fleet",5,HUMAN),c=conflictFor(s.engine,fleet.id,"military");c.targetFactionSeat=HUMAN;expect(statRating(s,fleet,"military")).toBe(7);
  if(condition==="blank")s.subject.suppressed=true;else if(condition==="hidden")s.subject.faceDown=true;else s.engine["removeInstance"](s.subject,"discard");expect(statRating(s,fleet,"military")).toBe(5);expect(statPower(s)).toBe(53);
 });
 it("Leading the Races reads attached Destiny marks and switches to the current ambassador",()=>{
  const s=factionStatSetup("owner:782");enterFactionStat(s);const peer=statPeer(s,"Neutral","character",10,HUMAN),def=s.engine["deps"].catalog.get(peer.definitionId)!,attachment=statPeer(s,"Human","character",1,HUMAN);attachment.attachedTo=s.sponsor.id;attachment.marks.destiny=2;
  expect(s.engine["sponsorCost"](s.seat,def)).toBe(1);s.seat.ambassadorInstanceId=peer.id;expect(s.engine["sponsorCost"](s.seat,def)).toBe(3);
 });
 it("Welles' live Nightwatch bonus follows control, removal and blanking of his own text",()=>{
  const s=factionStatSetup("owner:929");enterFactionStat(s);const peer=statPeer(s,"Human","character",10,HUMAN);s.engine["deps"].catalog.get(peer.definitionId)!.boldTraits=["Nightwatch."];peer.zone="innerCircle";expect(statRating(s)).toBe(5);s.engine["removeInstance"](peer,"discard");expect(statRating(s)).toBe(4);const alien=statPeer(s,"Neutral","character",10,HUMAN);expect(statRating(s)).toBe(1);s.subject.suppressed=true;expect(statRating(s)).toBe(4);alien.zone="discard";
 });
 it("The Psi attack bonus composes with Strife without increasing the character's Psi",()=>{
  const s=factionStatSetup("owner:946");enterFactionStat(s);s.subject.marks.strife=1;const peer=statPeer(s,"Human","character",12),c=conflictFor(s.engine,peer.id,"psi");expect(statRating(s,s.subject,"psi")).toBe(7);
  must(chooseAction(s.engine,HUMAN,`attack:${s.subject.id}:${peer.id}:${c.id}`));expect(peer.normalDamage).toBe(11);expect(s.subject.neutralized).toBe(true);
 });

});
