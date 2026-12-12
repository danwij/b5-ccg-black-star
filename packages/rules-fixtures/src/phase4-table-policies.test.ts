import {describe,it,expect} from "vitest";
import {activeFreeTrade,effectiveInfluenceRating,shadowWarThreshold,tableCharacterResistance} from "../../engine-kernel/src/stats";
import {command} from "./helpers";
import {getBehavior} from "@b5/card-behaviors";
import {readyEconomySetup,playReadyEconomy,nextEconomyReady} from "./ready-economy-fixtures";
import {conflictFor} from "./passive-wave-fixtures";
import {tablePolicyIds,tablePolicySetup,enterTablePolicy,probeTablePolicy,policyAbility,policyPower,policyAgendaBonus,type TablePolicySetup,HUMAN,NARN,must,play,factionOf,chooseAction,injectCard,statPeer,catalogMap} from "./table-policy-fixtures";
const wire=(v:unknown)=>JSON.parse(JSON.stringify(v));
function value(s:TablePolicySetup){
 if(s.definition.id==="owner:751")return policyAbility(s);
 if(s.definition.id==="owner:1032" || s.definition.id==="owner:1730")return policyPower(s);
 if(s.definition.id==="owner:1517")return shadowWarThreshold(s.engine.state,s.catalog);
 return activeFreeTrade(s.engine.state,s.trade,s.catalog);
}
function prepare(s:TablePolicySetup){
 if(s.definition.id==="owner:1730")injectCard(s.engine,HUMAN,s.catalog.get(s.agenda.definitionId)!,"agenda");
 if(s.definition.id==="owner:1112")s.engine.state.tensions["Human->Narn"]=4;
}
function reverseRemoval(s:TablePolicySetup){
 const eventDef=[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.eliminate-threats")!;
 const event=injectCard(s.engine,HUMAN,eventDef,"hand");must(chooseAction(s.engine,HUMAN,`play:${event.id}`));
 if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,HUMAN,s.subject.id));
 expect(s.subject.zone).toBe("discard");
 const rec=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===event.id)!,counter=injectCard(s.engine,NARN,[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="event.not-meant-to-be")!,"hand");
 factionOf(s.engine,NARN).influenceRating=50;must(chooseAction(s.engine,NARN,`play:${counter.id}`));if(s.engine.state.pending?.resume.flow==="target")must(play(s.engine,NARN,rec.id));expect(rec.reversed).toBe(true);
 expect(s.engine.state.instances[s.subject.id].zone).toBe("support");
}

describe("Live table policies / R1 power, states, Shadow War and damage resistance",()=>{
 for(const id of tablePolicyIds){
  it(`${id}: real sponsorship, complete printed behavior and illegal neighbor`,()=>{probeTablePolicy(id);});
  it(`${id}: unavailable sponsorship rejects without rotation or source entry`,()=>{
   const s=tablePolicySetup(id);s.seat.influenceRating=Math.max(0,s.definition.printedCost!-1);if(!s.definition.printedCost)s.sponsor.neutralized=true;
   expect(enterTablePolicy(s).ok).toBe(false);expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(false);expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(0);
  });
  it(`${id}: save/resume at sponsorship and recipient views reproduce exactly`,()=>{
   const s=tablePolicySetup(id);prepare(s);s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);
   const p=s.engine.state.pending!,option=`sponsor:${s.subject.id}`;
   const snapshot=wire(s.engine.snapshot()),cmd={matchId:s.engine.state.matchId,commandId:`policy-replay-${id}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:[option]}};
   must(s.engine.apply(p.chooserSeat,cmd));const settled=wire(s.engine.snapshot()),views=[HUMAN,NARN].map(seat=>wire(s.engine.project(seat)));
   s.engine.restore(snapshot);must(s.engine.apply(p.chooserSeat,cmd));expect(wire(s.engine.snapshot())).toEqual(settled);expect([HUMAN,NARN].map(seat=>wire(s.engine.project(seat)))).toEqual(views);
  });
  for(const off of ["blanking","departure"])it(`${id}: ${off} removes only the source-dependent policy`,()=>{
   const s=tablePolicySetup(id);prepare(s);const baseline=value(s);must(enterTablePolicy(s));expect(value(s)).not.toBe(baseline);
   if(off==="blanking")s.subject.suppressed=true;else s.engine["removeInstance"](s.subject,"discard");
   expect(value(s)).toBe(baseline);
   if(off==="blanking"){s.subject.suppressed=false;expect(value(s)).not.toBe(baseline);}
  });
  it(`${id}: Not Meant to Be reverses enhancement removal and restores its live policy`,()=>{
   const s=tablePolicySetup(id);prepare(s);must(enterTablePolicy(s));const active=value(s);reverseRemoval(s);expect(value(s)).toBe(active);
  });
 }
 it("Obstacles: continuous power is rounded up; rating, permanent power and other agenda abilities survive [R2:p84:e9]",()=>{
  const s=tablePolicySetup("owner:1032");s.engine.state.babylon5Influence=20;s.other.powerBonus=7;const before=policyPower(s);
  must(enterTablePolicy(s));expect(policyPower(s)).toBe(before-2);expect(policyAgendaBonus(s)).toBe(3);expect(s.other.powerBonus).toBe(7);
  const peerBefore=policyAbility(s);s.subject.suppressed=true;expect(policyAbility(s)).toBe(peerBefore);
  s.subject.suppressed=false;s.engine.state.babylon5Influence=24;expect(policyAgendaBonus(s)).toBe(3);
 });
 it("Obstacles: target an opponent's agenda, never a character, and reject duplicate ordinary enhancements on that host",()=>{
  const s=tablePolicySetup("owner:1032");expect(s.engine["enhancementAttachmentLegal"](s.subject,s.peer)).toBe(false);expect(s.engine["enhancementAttachmentLegal"](s.subject,s.agenda)).toBe(true);must(enterTablePolicy(s));
  const copy=injectCard(s.engine,HUMAN,s.definition,"hand");expect(s.engine["enhancementAttachmentLegal"](copy,s.agenda)).toBe(false);
 });
 it("Obstacles: host departure tears down attachment, and a new agenda entry inherits no reduction",()=>{
  const s=probeTablePolicy("owner:1032");s.engine["removeInstance"](s.agenda,"discard");expect(s.subject.zone).toBe("discard");s.agenda.zone="agenda";s.agenda.faceDown=false;s.agenda.entryGeneration++;expect(policyAgendaBonus(s)).toBe(4);
 });
 it("Zero Sum: hidden copies do not count; a revealed blanked copy does count; other agenda text remains active",()=>{
  const s=tablePolicySetup("owner:1730"),copy=injectCard(s.engine,HUMAN,s.catalog.get(s.agenda.definitionId)!,"agenda");copy.faceDown=true;must(enterTablePolicy(s));expect(policyAgendaBonus(s)).toBe(4);
  copy.faceDown=false;copy.suppressed=true;expect(policyAgendaBonus(s)).toBe(0);expect(policyAbility(s)).toBe(11);copy.zone="discard";expect(policyAgendaBonus(s)).toBe(4);
 });
 it("Zero Sum: different agenda identities do not suppress one another, and permanent power is untouched",()=>{
  const s=tablePolicySetup("owner:1730"),different=[...s.catalog.values()].find(c=>c.behaviorRefsByRuleset["published-original-v1"]==="agenda.leading-the-races")!;
  injectCard(s.engine,HUMAN,different,"agenda");s.other.powerBonus=5;const before=policyPower(s);must(enterTablePolicy(s));expect(policyPower(s)).toBe(before);expect(s.other.powerBonus).toBe(5);
 });
 it("Zero Sum: the real reveal-agenda command immediately removes both copies' continuous power",()=>{
  const s=tablePolicySetup("owner:1730"),copy=injectCard(s.engine,HUMAN,s.catalog.get(s.agenda.definitionId)!,"agenda");copy.faceDown=true;must(enterTablePolicy(s));expect(policyAgendaBonus(s)).toBe(4);
  must(chooseAction(s.engine,HUMAN,`reveal-agenda:${copy.id}`));expect(copy.faceDown).toBe(false);expect(policyAgendaBonus(s)).toBe(0);
 });
 it("Zero Sum and Obstacles compose without blanking non-power bonuses",()=>{
  const s=tablePolicySetup("owner:1032");must(enterTablePolicy(s));const zero=catalogMap().get("owner:1730")!;injectCard(s.engine,HUMAN,zero,"support");const copy=injectCard(s.engine,HUMAN,s.catalog.get(s.agenda.definitionId)!,"agenda");expect(policyAgendaBonus(s)).toBe(0);expect(policyAbility(s)).toBe(11);copy.zone="discard";expect(policyAgendaBonus(s)).toBe(2);
 });
 it("Citadel: advisors and representatives gain all three bonuses, but only Members gain counted resistance [R2:p58:e11]",()=>{
  const s=tablePolicySetup("owner:751");s.catalog.set(s.peer.definitionId,{...s.catalog.get(s.peer.definitionId)!,boldTraits:["Representative of the Kha'Ri."]});must(enterTablePolicy(s));
  for(const ability of ["diplomacy","intrigue","leadership"] as const)expect(policyAbility(s,ability)).toBe(ability==="diplomacy"?12:11);
  expect(policyAbility(s,"psi")).toBe(10);expect(tableCharacterResistance(s.engine.state,s.peer,s.catalog)).toBe(0);
  expect(tableCharacterResistance(s.engine.state,s.member,s.catalog)).toBe(0);
 });
 it("Citadel: count Members across controllers, neutralization and blanked text; each completed pair grants one resistance",()=>{
  const s=probeTablePolicy("owner:751");expect(tableCharacterResistance(s.engine.state,s.peer,s.catalog)).toBe(1);s.member.neutralized=true;s.member.suppressed=true;expect(tableCharacterResistance(s.engine.state,s.peer,s.catalog)).toBe(1);
  const third=statPeer(s,"Narn","character",3,NARN);s.catalog.set(third.definitionId,{...s.catalog.get(third.definitionId)!,boldTraits:["Member of the Kha'Ri."]});expect(tableCharacterResistance(s.engine.state,s.peer,s.catalog)).toBe(1);
  const fourth=injectCard(s.engine,NARN,s.catalog.get(third.definitionId)!,"support");expect(tableCharacterResistance(s.engine.state,s.peer,s.catalog)).toBe(2);fourth.zone="discard";s.member.zone="discard";third.zone="discard";expect(tableCharacterResistance(s.engine.state,s.peer,s.catalog)).toBe(0);
 });
 it("Citadel: normal attack uses resistance after halving; direct card damage is unaffected [R1 Damage Resistance]",()=>{
  const s=probeTablePolicy("owner:751"),attacker=statPeer(s,"Human","character",5,HUMAN),conflict=conflictFor(s.engine,s.peer.id,"intrigue");attacker.marks={};s.peer.marks={};
  s.peer.halfDamageWhenAttackedUntilEot=true;must(chooseAction(s.engine,HUMAN,`attack:${attacker.id}:${s.peer.id}:${conflict.id}`));expect(s.peer.normalDamage).toBe(2);
  s.engine["applyOps"](HUMAN,s.subject,[{op:"dealDamage",amount:3,attack:false}],[s.peer.id]);expect(s.peer.normalDamage).toBe(5);
 });
 it("Citadel: title loss removes bonus; character blanking preserves bold titles; source blanking removes all bonuses",()=>{
  const s=probeTablePolicy("owner:751");s.peer.suppressed=true;expect(policyAbility(s)).toBe(12);s.peer.suppressedBoldTraits=["Member of the Kha'Ri."];expect(policyAbility(s)).toBe(11);s.peer.suppressedBoldTraits=[];s.subject.suppressed=true;expect(policyAbility(s)).toBe(11);
 });
 it("Citadel: Limited blocks a second copy and title text on a fleet never qualifies",()=>{
  const s=probeTablePolicy("owner:751"),copy=injectCard(s.engine,HUMAN,s.definition,"hand"),fleet=statPeer(s,"Narn","fleet",5,NARN);s.catalog.set(fleet.definitionId,{...s.catalog.get(fleet.definitionId)!,boldTraits:["Member of the Kha'Ri."]});
  expect(chooseAction(s.engine,HUMAN,`sponsor:${copy.id}`).ok).toBe(false);expect(tableCharacterResistance(s.engine.state,fleet,s.catalog)).toBe(0);
 });
 it("Citadel: losing the aura can neutralize a damaged character; restoring it does not heal secondary damage",()=>{
  const s=probeTablePolicy("owner:751");s.peer.normalDamage=11;expect(s.peer.neutralized).toBe(false);
  s.subject.suppressed=true;must(command(s.engine,HUMAN,"setPreference",{autoDeclineOptional:true}));
  expect(s.peer.neutralized).toBe(true);const severe=s.peer.severeDamage;
  s.subject.suppressed=false;must(command(s.engine,HUMAN,"setPreference",{autoDeclineOptional:true}));expect(s.peer.neutralized).toBe(true);expect(s.peer.severeDamage).toBe(severe);
 });
 it("Citadel: Nowhere But Down blocks the increase, rather than bypassing its prohibition",()=>{
  const s=tablePolicySetup("owner:751"),def=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="aftermath.nowhere-but-down")!;
  expect(def).toBeDefined();const prohibition=injectCard(s.engine,NARN,def,"support");prohibition.attachedTo=s.peer.id;
  const before=policyAbility(s);must(enterTablePolicy(s));expect(policyAbility(s)).toBe(before);expect(tableCharacterResistance(s.engine.state,s.peer,s.catalog)).toBe(1);
 });
 it("Popular Tariffs: either directed tension suspends, reduction restores, and war destroys the actual treaty",()=>{
  const s=tablePolicySetup("owner:1112");must(enterTablePolicy(s));s.engine.state.tensions["Narn->Human"]=4;expect(activeFreeTrade(s.engine.state,s.trade,s.catalog)).toBe(false);s.engine.state.tensions["Narn->Human"]=3;expect(activeFreeTrade(s.engine.state,s.trade,s.catalog)).toBe(true);
  s.engine.state.tensions["Human->Narn"]=5;s.engine["declareWar"](HUMAN,NARN,"self");expect(s.engine.state.relations.some(r=>r.kind==="free-trade")).toBe(false);s.subject.suppressed=true;s.engine.state.tensions["Human->Narn"]=2;expect(s.engine.state.relations.some(r=>r.kind==="free-trade")).toBe(false);
 });
 it("Popular Tariffs: a civil-war faction endpoint uses its faction-specific tension",()=>{
  const s=tablePolicySetup("owner:1112");s.other.race="Human";s.engine.state.tensions["Human->Human"]=2;s.engine.state.tensions[`${s.seat.factionId}->${s.other.factionId}`]=4;must(enterTablePolicy(s));expect(activeFreeTrade(s.engine.state,s.trade,s.catalog)).toBe(false);
  s.engine.state.tensions[`${s.seat.factionId}->${s.other.factionId}`]=3;expect(activeFreeTrade(s.engine.state,s.trade,s.catalog)).toBe(true);
 });
 it("Popular Tariffs: suspended trade supplies neither location rating nor event qualification",()=>{
  const s=tablePolicySetup("owner:1112"),defs=[...s.catalog.values()];
  const locDef=defs.find(d=>getBehavior(d.behaviorRefsByRuleset["published-original-v1"])?.location?.controllerInfluenceWhileFreeTrade===1)!;
  expect(locDef).toBeDefined();injectCard(s.engine,HUMAN,locDef,"support");
  expect(effectiveInfluenceRating(s.engine.state,s.seat,s.catalog)).toBe(51);must(enterTablePolicy(s));s.engine.state.tensions["Human->Narn"]=4;
  expect(effectiveInfluenceRating(s.engine.state,s.seat,s.catalog)).toBe(50);
  const eventDef=defs.find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.trade-windfall")!;
  const event=injectCard(s.engine,HUMAN,eventDef,"hand");expect(chooseAction(s.engine,HUMAN,`play:${event.id}`).ok).toBe(false);
  s.engine.state.tensions["Human->Narn"]=3;expect(effectiveInfluenceRating(s.engine.state,s.seat,s.catalog)).toBe(51);must(chooseAction(s.engine,HUMAN,`play:${event.id}`));expect(effectiveInfluenceRating(s.engine.state,factionOf(s.engine,HUMAN),s.catalog)).toBe(52);
 });
 it("Popular Tariffs: Trade War counts only effective Free Trade at collection, not suspended treaty records",()=>{
  const s=readyEconomySetup("owner:1555");playReadyEconomy(s);injectCard(s.engine,HUMAN,catalogMap().get("owner:1112")!,"support");s.engine.state.tensions["Human->Narn"]=4;
  nextEconomyReady(s);expect(s.seat.appliedInfluence).toBe(0);expect(s.other.appliedInfluence).toBe(0);expect(s.engine.state.relations.some(r=>r.kind==="free-trade")).toBe(true);
 });
 for(const elder of ["shadowInfluence","vorlonInfluence"] as const)it(`Young Races: ${elder} must reach the raised threshold; later decreases never end war [C44]`,()=>{
  const s=tablePolicySetup("owner:1517");s.engine.state[elder]=20;must(enterTablePolicy(s));expect(s.engine.state.shadowWar).toBe(false);s.engine["applyOps"](HUMAN,s.subject,[{op:elder==="shadowInfluence"?"gainShadowInfluence":"gainVorlonInfluence",amount:3}],[]);expect(s.engine.state.shadowWar).toBe(true);s.engine.state[elder]=0;s.engine["checkShadowWarThreshold"]();expect(s.engine.state.shadowWar).toBe(true);
 });
 it("Young Races: completed five-influence groups, live source stacking and blanking",()=>{
  const s=tablePolicySetup("owner:1517");must(enterTablePolicy(s));for(const [b5,threshold] of [[0,20],[4,20],[5,21],[9,21],[10,22],[19,23],[20,24]]){s.engine.state.babylon5Influence=b5;expect(shadowWarThreshold(s.engine.state,s.catalog)).toBe(threshold);}
  injectCard(s.engine,NARN,s.definition,"support");expect(shadowWarThreshold(s.engine.state,s.catalog)).toBe(28);s.subject.suppressed=true;expect(shadowWarThreshold(s.engine.state,s.catalog)).toBe(24);
 });
 it("Young Races: removing/blanking the source or lowering Babylon influence can start war immediately",()=>{
  for(const change of ["remove","blank","babylon"]){const s=tablePolicySetup("owner:1517");s.engine.state.shadowInfluence=22;must(enterTablePolicy(s));expect(s.engine.state.shadowWar).toBe(false);
   if(change==="remove")s.engine["removeInstance"](s.subject,"discard");else if(change==="blank")s.subject.suppressed=true;else s.engine.state.babylon5Influence=9;
   must(command(s.engine,HUMAN,"setPreference",{autoDeclineOptional:true}));expect(s.engine.state.shadowWar).toBe(true);
  }
 });
 it("The ordinary twenty-influence trigger also runs without Young Races",()=>{
  const s=tablePolicySetup("owner:1517");s.engine.state.vorlonInfluence=19;s.engine["applyOps"](HUMAN,s.subject,[{op:"gainVorlonInfluence",amount:1}],[]);expect(s.engine.state.shadowWar).toBe(true);
 });
 it("Young Races: reversing its removal restores the threshold but cannot undo a Shadow War already started",()=>{
  const s=tablePolicySetup("owner:1517");s.engine.state.shadowInfluence=22;must(enterTablePolicy(s));expect(s.engine.state.shadowWar).toBe(false);
  reverseRemoval(s);expect(shadowWarThreshold(s.engine.state,s.catalog)).toBe(23);expect(s.engine.state.shadowWar).toBe(true);
 });
});
