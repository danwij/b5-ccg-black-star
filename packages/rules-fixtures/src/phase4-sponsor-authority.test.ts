import {describe,it,expect} from "vitest";
import {catalogMap} from "@b5/card-catalog";
import {spendable,powerOf} from "../../engine-kernel/src/stats";
import {command} from "./helpers";
import {authoritySetup,enterAuthority,probeSponsorAuthority,sponsorTarget,sponsorAuthorityIds,type AuthoritySetup,HUMAN,NARN,must,play,factionOf,chooseAction,injectCard,statPeer} from "./sponsor-authority-fixtures";
const wire=(v:unknown)=>JSON.parse(JSON.stringify(v));
function reconcile(s:AuthoritySetup){must(command(s.engine,HUMAN,"setPreference",{autoDeclineOptional:true}));}
function policyValue(s:AuthoritySetup){
 if(s.definition.id==="owner:750"){reconcile(s);return factionOf(s.engine,HUMAN).influenceRating;}
 if(s.definition.id==="owner:175"){s.sponsor.marks.destiny=1;return s.engine["sponsorshipConspiracy"](s.seat,s.targetDef);}
 if(s.definition.id==="owner:1461")return s.engine["sponsorshipSponsors"](s.seat,s.target).some(c=>c.id===s.subject.id);
 return s.engine["sponsorCost"](s.seat,s.targetDef,undefined,s.definition.id==="owner:1292"?s.matchSponsor.id:s.sponsor.id);
}
function reverseEnhancementRemoval(s:AuthoritySetup){
 const eventDef=[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.eliminate-threats")!,event=injectCard(s.engine,HUMAN,eventDef,"hand");
 must(chooseAction(s.engine,HUMAN,`play:${event.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.subject.id));expect(s.subject.zone).toBe("discard");
 const rec=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===event.id)!,counter=injectCard(s.engine,NARN,[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,"hand");factionOf(s.engine,NARN).influenceRating=50;
 must(chooseAction(s.engine,NARN,`play:${counter.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,rec.id));expect(rec.reversed).toBe(true);
}
describe("Sponsorship authority / R1 sponsorship, Psi Corps; R2 Build Bridges and direct rating",()=>{
 for(const id of sponsorAuthorityIds){
  it(`${id}: complete command path and distinguishing behavior`,()=>{probeSponsorAuthority(id);});
  it(`${id}: insufficient payment cannot enter or rotate a sponsor`,()=>{
   const s=authoritySetup(id);s.seat.appliedInfluence=s.seat.influenceRating;expect(enterAuthority(s).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(false);
  });
  it(`${id}: serialized authoritative command repeats identically with both seat views`,()=>{
   const s=authoritySetup(id);s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);const p=s.engine.state.pending!;
   const snap=wire(s.engine.snapshot()),cmd={matchId:s.engine.state.matchId,commandId:`authority-replay-${id}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[`sponsor:${s.subject.id}`]}};
   must(s.engine.apply(HUMAN,cmd));const result=wire({state:s.engine.snapshot(),views:[HUMAN,NARN].map(seat=>s.engine.project(seat))});s.engine.restore(snap);must(s.engine.apply(HUMAN,cmd));expect(wire({state:s.engine.snapshot(),views:[HUMAN,NARN].map(seat=>s.engine.project(seat))})).toEqual(result);
  });
  for(const off of ["blank","remove"])it(`${id}: ${off} suspends the source-dependent authority`,()=>{
   const s=authoritySetup(id);s.sponsor.rotated=false;s.matchSponsor.rotated=false;const before=policyValue(s);must(enterAuthority(s));const active=policyValue(s);expect(active).not.toEqual(before);
   if(off==="blank")s.subject.suppressed=true;else s.engine["removeInstance"](s.subject,"discard");expect(policyValue(s)).toEqual(before);
  });
 }
 for(const id of ["owner:175","owner:1292","owner:1703"])it(`${id}: reversing source removal restores the exact live authority`,()=>{
  const s=authoritySetup(id);must(enterAuthority(s));const before=policyValue(s);reverseEnhancementRemoval(s);expect(policyValue(s)).toEqual(before);
 });
 it("Build Bridges: Destiny and Conspiracy are cumulative, are not consumed, and never become actual Conspiracy [R2:p14:e11]",()=>{
  const s=authoritySetup("owner:175");s.sponsor.marks={conspiracy:1,destiny:1};must(enterAuthority(s));s.sponsor.rotated=false;
  const first=injectCard(s.engine,HUMAN,s.targetDef,"support");expect(s.engine["canSponsor"](s.seat,s.target)).toBe(true);must(sponsorTarget(s));expect(s.sponsor.marks).toEqual({conspiracy:1,destiny:1});expect(s.engine["factionMarkTotal"](s.seat,"conspiracy")).toBe(1);
  first.zone="discard";s.sponsor.rotated=false;const next=injectCard(s.engine,HUMAN,s.targetDef,"hand");expect(s.engine["canSponsor"](s.seat,next)).toBe(true);
 });
 it("Build Bridges: equal admission count rejects the next Psi Corps card; removing a Corp card restores admission",()=>{
  const s=authoritySetup("owner:175");s.sponsor.marks={destiny:1};must(enterAuthority(s));s.sponsor.rotated=false;const owned=injectCard(s.engine,HUMAN,s.targetDef,"support");expect(s.engine["canSponsor"](s.seat,s.target)).toBe(false);owned.zone="discard";expect(s.engine["canSponsor"](s.seat,s.target)).toBe(true);
 });
 it("Build Bridges: a Psi Corps faction cannot use Destiny to admit non-Corps racial cards",()=>{
  const s=authoritySetup("owner:175");s.seat.psiCorps=true;s.sponsor.marks={destiny:8};must(enterAuthority(s));s.sponsor.rotated=false;
  const non=statPeer(s,"Human","character",3,HUMAN);non.zone="hand";expect(s.engine["sponsorshipConspiracy"](s.seat,s.catalog.get(non.definitionId)!)).toBe(0);expect(s.engine["canSponsor"](s.seat,non)).toBe(false);expect(s.engine["canSponsor"](s.seat,s.target)).toBe(true);
 });
 it("Psi Corps minority admission counts real Conspiracy anywhere in the faction, and never substituted Destiny",()=>{
  const s=authoritySetup("owner:175");s.seat.psiCorps=true;must(enterAuthority(s));s.sponsor.rotated=false;s.sponsor.marks={destiny:20};
  const holder=statPeer(s,"Neutral","character",3,HUMAN),non=statPeer(s,"Human","character",3,HUMAN);non.zone="hand";const needed=s.engine["restrictedCount"](s.seat)+1;
  expect(s.engine["canSponsor"](s.seat,non)).toBe(false);holder.marks.conspiracy=needed;expect(s.engine["canSponsor"](s.seat,non)).toBe(true);must(chooseAction(s.engine,HUMAN,`sponsor:${non.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));expect(non.zone).toBe("support");
 });
 it("Build Bridges: Alfred Bester remains a replacement, not a sponsorship [R2:p14:e10]",()=>{
  const s=authoritySetup("owner:175");must(enterAuthority(s));s.sponsor.rotated=false;s.sponsor.marks.destiny=20;
  const def=[...s.catalog.values()].find(d=>d.name==="Alfred Bester")!;expect(def).toBeDefined();expect(def.coverageByRuleset["published-original-v1"]).toBe("blocked");const replacementOnly=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="character.commander-ivanova")!;expect(replacementOnly).toBeDefined();const card=injectCard(s.engine,HUMAN,replacementOnly,"hand");expect(s.engine["canSponsor"](s.seat,card)).toBe(false);
 });
 it("Build Bridges: non-Human Psi Corps characters still pay foreign-character cost",()=>{
  const s=authoritySetup("owner:175");s.seat.race="Narn";must(enterAuthority(s));s.sponsor.rotated=false;s.sponsor.marks={destiny:1};const before=s.seat.appliedInfluence;must(sponsorTarget(s));expect(s.seat.appliedInfluence-before).toBe(6);
 });
 it("Build Bridges: a non-Corps Conspiracy requirement is not paid with Destiny",()=>{
  const s=authoritySetup("owner:175");must(enterAuthority(s));s.sponsor.marks={destiny:10};s.sponsor.rotated=false;
  const def=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="character.administrator-drake")!;
  const withoutCorps={...def,id:"fixture.noncorps-conspiracy-requirement",identityKey:"fixture.noncorps-conspiracy-requirement",boldTraits:[],printedRace:"Human"};s.catalog.set(withoutCorps.id,withoutCorps);const target=injectCard(s.engine,HUMAN,withoutCorps,"hand");expect(s.engine["canSponsor"](s.seat,target)).toBe(false);
 });
 it("Build Bridges: additional Corps mark requirements use the same cumulative admission count",()=>{
  const s=authoritySetup("owner:175"),def=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="character.administrator-drake")!;must(enterAuthority(s));s.sponsor.rotated=false;s.sponsor.marks={conspiracy:1,destiny:3};const target=injectCard(s.engine,HUMAN,def,"hand");
  expect(s.engine["canSponsor"](s.seat,target)).toBe(true);s.sponsor.marks.destiny=2;expect(s.engine["canSponsor"](s.seat,target)).toBe(false);
 });
 it("Secondary Control: only the matching racial character appears as sponsor; double cost is paid",()=>{
  const s=authoritySetup("owner:1292");must(enterAuthority(s));s.sponsor.rotated=false;s.matchSponsor.rotated=false;const before=s.seat.appliedInfluence;
  must(chooseAction(s.engine,HUMAN,`sponsor:${s.target.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick"){expect(s.engine.state.pending.options.some(o=>o.id===s.sponsor.id)).toBe(false);must(play(s.engine,HUMAN,s.matchSponsor.id));}
  expect(s.target.zone).toBe("support");expect(s.matchSponsor.rotated).toBe(true);expect(s.sponsor.rotated).toBe(false);expect(s.seat.appliedInfluence-before).toBe(8);
 });
 it("Secondary Control: no matching sponsor or not enough for doubled cost rejects without entry",()=>{
  for(const fail of ["sponsor","cost"]){const s=authoritySetup("owner:1292");must(enterAuthority(s));s.sponsor.rotated=false;s.matchSponsor.rotated=fail==="sponsor";if(fail==="cost")s.seat.appliedInfluence=43;expect(s.engine["canSponsor"](s.seat,s.target)).toBe(false);expect(s.target.zone).toBe("hand");}
 });
 it("Secondary Control: self-only faction target and same-race groups retain ordinary costs",()=>{
  const s=authoritySetup("owner:1292");expect(s.engine["legalFactionEnhancementTargets"](s.subject)).toEqual([HUMAN]);must(enterAuthority(s));const same={...s.targetDef,id:"fixture.same-authority-group",identityKey:"fixture.same-authority-group",printedRace:"Human"};s.catalog.set(same.id,same);expect(s.engine["sponsorCost"](s.seat,same,undefined,s.sponsor.id)).toBe(4);
 });
 it("Secondary Control: Recruiters acts as an Inner Circle sponsor of its own race, without granting that role to ordinary groups",()=>{
  const s=authoritySetup("owner:1292");must(enterAuthority(s));const group=injectCard(s.engine,HUMAN,catalogMap().get("owner:1461")!,"support");s.catalog.set(s.targetDef.id,{...s.targetDef,printedRace:"Human"});s.seat.race="Narn";
  expect(s.engine["sponsorCost"](s.seat,s.catalog.get(s.targetDef.id)!,undefined,group.id)).toBe(8);group.suppressed=true;expect(s.engine["sponsorCost"](s.seat,s.catalog.get(s.targetDef.id)!,undefined,group.id)).toBe("illegal");
 });
 it("Secondary Control and Recruiters: a foreign Human group is sponsored through the explicit as-if authority and pays double",()=>{
  const s=authoritySetup("owner:1292");must(enterAuthority(s));s.seat.race="Narn";const group=injectCard(s.engine,HUMAN,catalogMap().get("owner:1461")!,"support");s.catalog.set(s.targetDef.id,{...s.targetDef,printedRace:"Human"});s.sponsor.rotated=true;s.matchSponsor.rotated=true;
  const before=s.seat.appliedInfluence;must(sponsorTarget(s,group));expect(s.target.zone).toBe("support");expect(group.rotated).toBe(true);expect(s.seat.appliedInfluence-before).toBe(8);
 });
 it("Recruiters: its actual Human race can sponsor a Human enhancement in a foreign faction",()=>{
  const s=authoritySetup("owner:1461");must(enterAuthority(s));s.seat.race="Narn";s.sponsor.rotated=true;
  const base=s.catalog.get("owner:1703")!,def={...base,id:"fixture.human-authority-enhancement",identityKey:"fixture.human-authority-enhancement",printedRace:"Human",raceRestricted:true,printedCost:2,behaviorRefsByRuleset:{},subtypes:[]};s.catalog.set(def.id,def);const target=injectCard(s.engine,HUMAN,def,"hand");
  must(chooseAction(s.engine,HUMAN,`sponsor:${target.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.subject.id));expect(target.zone).toBe("support");expect(s.subject.rotated).toBe(true);
 });
 it("Working Relationship: other races, other sponsors and promotion receive no discount",()=>{
  const s=probeSponsorAuthority("owner:1703");const promotion=s.engine["promotionCost"](s.seat,s.target);s.subject.suppressed=true;expect(s.engine["promotionCost"](s.seat,s.target)).toBe(promotion);s.subject.suppressed=false;
  const foreign={...s.targetDef,printedRace:"Minbari"};expect(s.engine["sponsorCost"](s.seat,foreign,undefined,s.sponsor.id)).toBe(6);
 });
 it("Working Relationship: one live copy per chosen foreign race; copies for different races remain meaningful",()=>{
  const s=authoritySetup("owner:1703");must(enterAuthority(s));const second=injectCard(s.engine,HUMAN,s.definition,"hand");s.sponsor.rotated=false;
  const t={...s,subject:second};must(enterAuthority(t,"Minbari"));expect(second.chosenSponsorshipRace).toBe("Minbari");const choices=s.engine["workingRaceChoices"](injectCard(s.engine,HUMAN,s.definition,"hand"),s.sponsor);expect(choices).not.toContain("Human");expect(choices).not.toContain("Narn");expect(choices).not.toContain("Minbari");
 });
 it("Working Relationship: race choice rejects changed host generations and resumes identically from snapshot",()=>{
  const s=authoritySetup("owner:1703");must(chooseAction(s.engine,HUMAN,`sponsor:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));if(s.engine.state.pending?.resume.flow==="attach-enhancement")must(play(s.engine,HUMAN,s.sponsor.id));expect(s.engine.state.pending?.resume.flow).toBe("sponsorship-race");
  const snap=wire(s.engine.snapshot());s.sponsor.entryGeneration++;expect(play(s.engine,HUMAN,"Narn").ok).toBe(false);s.engine.restore(snap);must(play(s.engine,HUMAN,"Narn"));expect(s.engine.state.instances[s.subject.id].chosenSponsorshipRace).toBe("Narn");
 });
 it("Working Relationship: host departure tears down attachment and a replacement entry does not inherit it",()=>{
  const s=authoritySetup("owner:1703");must(enterAuthority(s));s.engine["removeInstance"](s.sponsor,"discard");expect(s.subject.zone).toBe("discard");s.sponsor.zone="innerCircle";s.sponsor.entryGeneration++;expect(s.engine["workingSponsorDiscount"](s.seat,s.targetDef,s.sponsor.id)).toBe(0);
 });
 it("Working Relationship: a faction-sponsored entry cannot borrow the ambassador-only quote",()=>{
  const s=authoritySetup("owner:1703");must(enterAuthority(s));const agendaDef=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="agenda.build-infrastructure")!;injectCard(s.engine,HUMAN,agendaDef,"agenda");
  s.seat.appliedInfluence=46;s.sponsor.rotated=true;s.matchSponsor.rotated=true;expect(s.engine["sponsorCost"](s.seat,s.targetDef,undefined,"faction")).toBe(6);expect(s.engine["canSponsor"](s.seat,s.target)).toBe(false);
 });
 for(const id of ["owner:175","owner:1292","owner:1703"])it(`${id}: changing source control preserves the original faction/host target`,()=>{
  const s=authoritySetup(id);must(enterAuthority(s));const before=policyValue(s);s.subject.controllerSeat=NARN;expect(policyValue(s)).toEqual(before);
 });
 it("Telepath Recruiters: group rotates to promote a character and cannot build influence",()=>{
  const s=authoritySetup("owner:1461");must(enterAuthority(s));s.sponsor.rotated=true;s.matchSponsor.rotated=true;s.target.zone="support";const before=s.seat.appliedInfluence;
  must(chooseAction(s.engine,HUMAN,`promote:${s.target.id}`));expect(s.target.zone).toBe("innerCircle");expect(s.subject.rotated).toBe(true);expect(s.seat.appliedInfluence-before).toBe(5);s.subject.rotated=false;s.seat.influenceRating=8;expect(s.engine["canBuild"](s.seat)).toBe(false);
 });
 it("Telepath Recruiters: a second action cannot reuse the rotated group",()=>{
  const s=authoritySetup("owner:1461");must(enterAuthority(s));must(sponsorTarget(s,s.subject));const next=statPeer(s,"Human","character",3,HUMAN);next.zone="hand";expect(chooseAction(s.engine,HUMAN,`sponsor:${next.id}`).ok).toBe(false);
 });
 for(const off of ["rotated","neutralized","suppressed"])it(`Telepath Recruiters: ${off} group supplies no sponsor or promotion authority`,()=>{
  const s=authoritySetup("owner:1461");must(enterAuthority(s));s.subject[off as "rotated"|"neutralized"|"suppressed"]=true;expect(s.engine["sponsorshipSponsors"](s.seat,s.target).some(c=>c.id===s.subject.id)).toBe(false);expect(s.engine["legalSponsors"](s.seat,"promote").some(c=>c.id===s.subject.id)).toBe(false);
 });
 it("Kha'Mak: actual rating, available influence and power increase without a gain operation [R2:p30:e8,p50:e6]",()=>{
  const s=authoritySetup("owner:750"),ops=s.engine.state.operations.length;must(enterAuthority(s));expect(s.seat.influenceRating).toBe(51);expect(spendable(s.seat)).toBe(40);expect(powerOf(s.seat,s.engine.state,s.catalog)).toBe(51);expect(s.engine.state.operations.slice(ops).some(op=>op.kind==="gainInfluence"||op.kind==="loseInfluence")).toBe(false);
  s.subject.neutralized=true;reconcile(s);expect(s.seat.influenceRating).toBe(51);s.subject.suppressed=true;reconcile(s);expect(s.seat.influenceRating).toBe(50);
 });
 it("Kha'Mak: direct rating follows control, is idempotent, respects the floor and never leaves over-applied counters",()=>{
  const s=authoritySetup("owner:750");must(enterAuthority(s));const base=s.other.influenceRating;s.subject.controllerSeat=NARN;reconcile(s);expect(s.seat.influenceRating).toBe(50);expect(s.other.influenceRating).toBe(base+1);reconcile(s);expect(s.other.influenceRating).toBe(base+1);
  s.other.influenceRating=3;s.other.appliedInfluence=3;s.engine["removeInstance"](s.subject,"discard");reconcile(s);expect(s.other.influenceRating).toBe(3);expect(s.other.appliedInfluence).toBe(3);
 });
 it("Kha'Mak: the real rating participates in build eligibility and spent capacity is bounded on source loss",()=>{
  const s=authoritySetup("owner:750");must(enterAuthority(s));s.subject.suppressed=true;reconcile(s);s.seat.influenceRating=9;s.seat.appliedInfluence=0;s.sponsor.rotated=false;expect(s.engine["canBuild"](s.seat)).toBe(true);
  s.subject.suppressed=false;reconcile(s);expect(s.seat.influenceRating).toBe(10);expect(s.engine["canBuild"](s.seat)).toBe(false);s.seat.appliedInfluence=10;s.subject.suppressed=true;reconcile(s);expect(s.seat.influenceRating).toBe(9);expect(s.seat.appliedInfluence).toBe(9);expect(spendable(s.seat)).toBe(0);
 });
 it("Kha'Mak: foreign/non-character sponsorship and failed payments preserve the Narn bank",()=>{
  const s=authoritySetup("owner:750");must(enterAuthority(s));must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));s.sponsor.rotated=false;
  const other=statPeer(s,"Neutral","character",3,HUMAN);other.zone="hand";must(chooseAction(s.engine,HUMAN,`sponsor:${other.id}`));if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));expect(s.seat.typedSponsorshipDiscounts).toHaveLength(1);
  s.sponsor.rotated=false;s.seat.appliedInfluence=s.seat.influenceRating;expect(sponsorTarget(s).ok).toBe(false);expect(factionOf(s.engine,HUMAN).typedSponsorshipDiscounts).toHaveLength(1);
 });
 it("Kha'Mak: the bank survives source loss, is used only by a Narn character sponsorship, and expires at turn end",()=>{
  const s=authoritySetup("owner:750");must(enterAuthority(s));must(chooseAction(s.engine,HUMAN,`activate:${s.subject.id}`));s.engine["removeInstance"](s.subject,"discard");reconcile(s);s.sponsor.rotated=false;const before=s.seat.appliedInfluence;must(sponsorTarget(s));expect(s.seat.appliedInfluence-before).toBe(1);expect(s.seat.typedSponsorshipDiscounts).toEqual([]);
  s.seat.typedSponsorshipDiscounts=[{race:"Narn",amount:2,turn:s.engine.state.turn}];s.engine["expireEndOfTurn"]();expect(s.seat.typedSponsorshipDiscounts).toEqual([]);
 });
 it("Telepath Recruiters sponsors Seat of Power with its required legal location link",()=>{const definition=[...catalogMap().values()].find(card=>card.name==="Seat of Power")!,s=probeSponsorAuthority("owner:1461",definition);expect(s.target.zone).toBe("support");expect(s.engine.state.instances[s.target.attachedTo!].definitionId).toBe(s.matchSponsor.definitionId);const linked=s.engine.state.instances[s.target.linkedInstanceId!];expect(s.catalog.get(linked.definitionId)!.primaryType).toBe("location");expect(linked.controllerSeat).toBe(HUMAN);expect(linked.zone).toBe("support");});

});
