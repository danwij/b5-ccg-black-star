import {expect} from "vitest";
import {nativeAcclaimCounterpart,nativeCombatExperienceCounterpart} from "./native-acclaim-counterpart";
import {getBehavior} from "@b5/card-behaviors";
import {Engine} from "@b5/engine-kernel";
import {injectCard} from "./power-basis-card-fixtures";
import type {ZoneName,CardDefinition} from "@b5/rules-api";
import {targetedSetup,refreshTargeted,submitTargeted,actionTargeted,settleTargeted,beginTargeted,joinTargeted,resolveTargeted,HUMAN,NARN,must} from "./targeted-conflicts-five-fixtures";
export {HUMAN,NARN,must};
export const conversionIds=["owner:268","owner:495","owner:1082","owner:1213","owner:1222"];
export function conversionSetup(id:string,peer?:CardDefinition){
 const s=targetedSetup(id);s.seat.unrest=1;s.seat.beginningTurnRating={turn:s.engine.state.turn,rating:80};
 const trait=id==="owner:495"?"Techno-mage":id==="owner:1213"?"Corporate":undefined;
 for(const c of [s.member,s.inner]){const d=s.catalog.get(c.definitionId)!;s.catalog.set(d.id,{...d,printedRace:"Human",boldTraits:trait?[trait+"."]:[]});}
 const thirdDef={...s.create("third-mage"),boldTraits:["Techno-mage."]};s.catalog.set(thirdDef.id,thirdDef);const third=s.add(thirdDef);
 if(id==="owner:1082")s.host.marks.shadow=2;
 const actual=peer?injectCard(s.engine,HUMAN,peer,peer.primaryType==="aftermath"?"hand":"support"):undefined;if(actual)actual.marks={};
 if(actual?.definitionId && peer?.primaryType==="character")actual.printedDelta[id==="owner:495"||id==="owner:1082"?"intrigue":"diplomacy"]=30;
 if(peer?.primaryType==="fleet" && actual){s.engine["removeInstance"](s.fleet,"removed");s.fleet=actual;}
 const table={...s,third,actual,peer,add:undefined! as (d:CardDefinition,seat?:string,zone?:ZoneName)=>ReturnType<typeof injectCard>};table.add=(d,seat=HUMAN,zone="support")=>{const c=injectCard(table.engine,seat,d,zone);c.marks={};return c;};return table;
}
export type ConversionSetup=ReturnType<typeof conversionSetup>;
export function submit(s:ConversionSetup,ids:string|string[]){const r=submitTargeted(s,ids);refreshTargeted(s);s.third=s.engine.state.instances[s.third.id];if(s.actual)s.actual=s.engine.state.instances[s.actual.id];return r;}
export function restart(s:ConversionSetup){s.engine=new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot())));refreshTargeted(s);s.third=s.engine.state.instances[s.third.id];if(s.actual)s.actual=s.engine.state.instances[s.actual.id];}
export function begin(s:ConversionSetup){return beginTargeted(s);}
export function declare(s:ConversionSetup){must(begin(s));for(let i=0;i<40&&s.engine.state.phase!=="action";i++){const p=s.engine.state.pending;if(!p)break;if(p.resume.flow==="conversion-initiation-rotation")must(submit(s,s.inner.id));else if(p.kind==="declare")must(submit(s,"decline"));else if(p.kind==="conflict")must(submit(s,"pass"));else if(p.kind==="response")must(submit(s,"decline"));else throw new Error(`Unexpected declaration ${p.resume.flow}`);}s.conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)!;expect(s.conflict.status).toBe("initiated");}
export function support(s:ConversionSetup,card=s.member,actor=HUMAN,role="support"){joinTargeted(s,card,actor,role);}
export function settle(s:ConversionSetup){for(let i=0;i<40;i++){const p=s.engine.state.pending;if(p?.kind==="response")must(submit(s,"decline"));else if(p?.kind==="aftermath")must(submit(s,"pass"));else break;}}
export function win(s:ConversionSetup){declare(s);support(s,s.definition.id==="owner:1222"?s.fleet:s.member);const beforeHand=Object.values(s.engine.state.instances).filter(c=>c.zone==="hand"&&c.ownerSeat===HUMAN).length;resolveTargeted(s);settle(s);if(s.definition.id==="owner:1222")expect(Object.values(s.engine.state.instances).filter(c=>c.zone==="hand"&&c.ownerSeat===HUMAN)).toHaveLength(beforeHand+2);expect(s.conflict.won).toBe(true);expect(s.subject.convertedCardType).toBe(s.definition.id==="owner:268"||s.definition.id==="owner:1222"?"aftermath":"enhancement");return s;}
export function aftermathWindow(s:ConversionSetup,actor=HUMAN){s.engine.state.phase="resolution";s.engine.state.resolvingConflictId=s.conflict.id;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(actor);s.engine.state.aftermathMarks=[];s.engine.state.pending=null;s.engine["promptAftermath"]();}
export function protection(s:ConversionSetup){
 const third="conversion-third";if(!s.engine.state.factions.some(f=>f.seatId===third)){const f={...structuredClone(s.other),seatId:third,race:"Minbari",originalRace:"Minbari",factionId:"minbari",displayName:"Third faction",ambassadorInstanceId:null as string|null};s.engine.state.factions.push(f);s.engine.state.preferences[third]=structuredClone(s.engine.state.preferences[NARN]);s.engine.state.initiative.push(third);const ambassador=s.add(s.create("third-ambassador","character",{diplomacy:5},"Minbari"),third,"innerCircle");f.ambassadorInstanceId=ambassador.id;}const af=s.add(s.catalog.get("owner:101")!,NARN,"hand");s.conflict.status="resolved";s.conflict.won=false;s.conflict.rewardThresholdMet=false;s.conflict.type="diplomacy";
 aftermathWindow(s,NARN);must(submit(s,`aftermath:${af.id}`));expect(s.engine.state.pending?.options.some(o=>o.id===s.host.id)).toBe(false);expect(submit(s,s.host.id).ok).toBe(false);
 s.subject.suppressed=true;aftermathWindow(s,NARN);must(submit(s,`aftermath:${af.id}`));expect(s.engine.state.pending?.options.some(o=>o.id===s.host.id)).toBe(true);must(submit(s,s.host.id));expect(s.engine.state.instances[af.id].attachedTo).toBe(s.host.id);s.subject.suppressed=false;
}
export function usePeerAftermath(s:ConversionSetup){
 const af=s.actual!,peer=s.peer!;
 const nativeChoice=(id:string)=>{const pending=structuredClone(s.engine.state.pending),r=submit(s,id);if(!r.ok)throw new Error(JSON.stringify({peer:peer.id,id,error:r.error,pending}));};
 if(peer.id==="owner:247"){nativeCombatExperienceCounterpart(s.engine,af,s.member);expect(s.engine.state.instances[af.id]).toMatchObject({zone:"support",attachedTo:s.member.id});return;}
 if(peer.id==="owner:27"){nativeAcclaimCounterpart(s.engine,af,s.member);expect(s.engine.state.instances[af.id].attachedTo).toBe(s.member.id);return;}
 if(peer.id==="owner:1229"){
  // The actual Consolidated Position history is Diplomacy, never a Military victory.
  expect(s.conflict.type).toBe("diplomacy");
  const pause={...s.catalog.get("fixture.aftermath.destined")!,id:"fixture.consolidated-renown-pause",identityKey:"fixture.consolidated-renown-pause",behaviorRefsByRuleset:{"published-original-v1":"fixture.services.pause-aftermath"}};
  s.catalog.set(pause.id,pause);s.add(pause,HUMAN,"hand");
  aftermathWindow(s);
  expect(s.engine.state.pending!.options.some(option=>option.id===`aftermath:${af.id}`)).toBe(false);
  expect(submit(s,`aftermath:${af.id}`).ok).toBe(false);
  expect(s.engine.state.instances[af.id].zone).toBe("hand");
  return;
 }
 if(peer.id==="owner:1551"){
  // Reconstitute the actual supporter history cleared by the earlier cleanup.
  const target=s.member;
  expect(s.catalog.get(target.definitionId)!.printedAbilities.psi).toBeGreaterThanOrEqual(13);
  expect(s.engine["factionMarkTotal"](s.seat,"shadow")).toBe(0);
  s.conflict.commitments=[{instanceId:target.id,entryGeneration:target.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"}];
  const vorlon=s.engine["markTotal"](target,"vorlon"),strife=s.engine["markTotal"](target,"strife");
  aftermathWindow(s);nativeChoice(`aftermath:${af.id}`);
  if(s.engine.state.pending?.resume.flow==="aftermath-target")nativeChoice(target.id);
  expect(s.engine.state.instances[af.id].attachedTo).toBe(target.id);
  expect(s.engine["markTotal"](s.engine.state.instances[target.id],"vorlon")).toBe(vorlon+1);
  expect(s.engine["markTotal"](s.engine.state.instances[target.id],"strife")).toBe(strife+1);
  return;
 }

 if(peer.id==="owner:1544"){
  // Actual printed Shadow requirement is absent; a discard-after-play printing is
  // never fabricated as a character attachment merely to exercise protection.
  expect(s.engine["factionMarkTotal"](s.seat,"shadow")).toBeLessThan(3);expect(s.engine["aftermathLegal"](HUMAN,af,s.conflict)).toBe(false);aftermathWindow(s);expect(s.engine.state.pending?.options.some(o=>o.id===`aftermath:${af.id}`)??false).toBe(false);expect(submit(s,`aftermath:${af.id}`).ok).toBe(false);expect(s.engine.state.instances[af.id].zone).toBe("hand");return;
 }
 if(peer.id==="owner:1221"){
  s.conflict.status="resolved";s.conflict.won=true;s.conflict.rewardThresholdMet=true;s.conflict.resolvedTurn=s.engine.state.turn;
  aftermathWindow(s);nativeChoice(`aftermath:${af.id}`);if(s.engine.state.pending?.resume.flow==="aftermath-target")nativeChoice(`seat:${HUMAN}`);
  expect(s.engine.state.instances[af.id].zone).toBe("support");
  if(s.engine.state.pending?.resume.flow!=="resolution-service")s.engine["promptResolutionService"]();
  expect(s.engine.state.pending?.resume.flow).toBe("resolution-service");nativeChoice(s.inner.id);expect(s.engine.state.instances[s.inner.id].zone).toBe("discard");expect(s.engine.state.shadowWarBans).toContain(s.engine.state.turn+1);return;
 }
 if(peer.id==="owner:1545"){
  s.conflict.status="resolved";s.conflict.won=true;s.conflict.rewardThresholdMet=true;s.member.rotated=true;s.member.neutralized=false;s.victim.rotated=true;s.victim.neutralized=false;
  s.conflict.commitments=[{instanceId:s.member.id,entryGeneration:s.member.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"},{instanceId:s.victim.id,entryGeneration:s.victim.entryGeneration,seatId:NARN,sideSeat:NARN,role:"oppose",sourceAbility:"intrigue",asAbility:"intrigue"}];
  s.engine["withConflictBenefit"](s.conflict,()=>{s.engine["applyOps"](HUMAN,s.subject,[{op:"gainInfluence",amount:1}],[]);s.engine["applyOps"](NARN,s.subject,[{op:"gainInfluence",amount:1}],[]);});
  aftermathWindow(s);nativeChoice(`aftermath:${af.id}`);if(s.engine.state.pending?.resume.kind==="toast-seats")nativeChoice(`${HUMAN}|${NARN}`);if(s.engine.state.pending?.resume.kind==="toast-character")nativeChoice(s.victim.id);if(s.engine.state.pending?.resume.kind==="toast-character")nativeChoice(s.member.id);expect(s.engine.state.instances[s.member.id].zone).toBe("innerCircle");expect(s.engine.state.instances[s.victim.id].zone).toBe("innerCircle");return;
 }
 if(peer.id==="owner:271"){
  s.conflict.status="resolved";s.conflict.won=false;s.conflict.rewardThresholdMet=false;s.host.marks.shadow=5;s.member.marks.shadow=2;s.engine.state.shadowInfluence=200;const rating=s.seat.influenceRating;
  aftermathWindow(s);nativeChoice(`aftermath:${af.id}`);if(s.engine.state.pending?.resume.flow==="aftermath-target")nativeChoice(`seat:${HUMAN}`);
  if(s.engine.state.pending?.resume.flow==="consumed-choice"&&s.engine.state.pending.resume.stage==="character")nativeChoice(s.member.id);
  if(s.engine.state.pending?.resume.flow==="consumed-choice")nativeChoice("purge");
  expect(s.engine.state.instances[s.fleet.id].zone).toBe("discard");expect(s.engine.state.instances[s.member.id].zone).toBe("discard");expect(s.seat.influenceRating).toBe(rating-3);expect(s.engine.state.shadowInfluence).toBe(201);expect(s.engine.state.instances[af.id].zone).toBe("discard");return;
 }

 if(peer.id==="owner:1220"){
  s.conflict.type="military";s.conflict.status="resolved";s.conflict.won=true;s.conflict.rewardThresholdMet=true;s.conflict.war=true;
  const rating=s.other.influenceRating,babylon=s.engine.state.babylon5Influence;
  aftermathWindow(s);must(submit(s,`aftermath:${af.id}`));must(submit(s,`seat:${NARN}`));
  expect(s.other.influenceRating).toBe(rating-1);expect(s.engine.state.babylon5Influence).toBe(babylon+1);expect(s.engine.state.instances[af.id].zone).toBe("discard");return;
 }
 if(peer.id==="owner:221"){
  s.conflict.type="military";s.conflict.status="resolved";s.conflict.won=false;s.conflict.rewardThresholdMet=false;
  aftermathWindow(s);must(submit(s,`aftermath:${af.id}`));expect(s.engine.state.pending!.options.some(o=>o.id===s.host.id)).toBe(true);
  must(submit(s,s.host.id));expect(s.engine.state.instances[af.id].attachedTo).toBe(s.host.id);expect(s.engine.state.instances[af.id].zone).toBe("support");return;
 }
 if(peer.id==="owner:122"){
  s.conflict.type="military";s.conflict.status="resolved";s.conflict.won=true;s.conflict.rewardThresholdMet=true;s.conflict.commitments=[{instanceId:s.fleet.id,entryGeneration:s.fleet.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"}];s.fleet.normalDamage=1;s.fleet.normalDamageTaken={turn:s.engine.state.turn,amount:1};const before=s.fleet.printedDelta.military??0;aftermathWindow(s);must(submit(s,`aftermath:${af.id}`));if(s.engine.state.pending?.resume.flow==="aftermath-target")must(submit(s,s.fleet.id));expect(s.engine.state.instances[s.fleet.id].printedDelta.military).toBe(before+2);expect(s.engine.state.instances[af.id].zone).toBe("discard");expect(s.engine.state.instances[af.id].attachedTo).toBeNull();return;
 }
 if(["owner:1219","owner:1540","owner:208"].includes(peer.id)){
  s.conflict.status="resolved";s.conflict.won=true;s.conflict.rewardThresholdMet=true;s.conflict.type="military";s.conflict.commitments=[];
  const target=peer.id==="owner:208"?s.fleet:s.member;
  if(peer.id==="owner:1219"){const explorer=[...s.catalog.values()].find(d=>d.primaryType==="conflict"&&d.boldTraits.some(t=>/^Explorer\.?$/i.test(t)))!;s.conflict.cardInstanceId=s.add(explorer).id;s.conflict.initiatingCardTraits=[...explorer.boldTraits];s.catalog.set(target.definitionId,{...s.catalog.get(target.definitionId)!,boldTraits:["Explorer."]});}
  else{s.conflict.commitments=[{instanceId:target.id,entryGeneration:target.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:peer.id==="owner:208"?"military":"leadership",asAbility:"military"}];if(peer.id==="owner:208")target.normalDamage=3;}
  const promotion=s.engine["promotionCost"](s.seat,target);aftermathWindow(s);must(submit(s,`aftermath:${af.id}`));if(s.engine.snapshot().pending?.resume.flow==="aftermath-target")must(submit(s,target.id));expect(af.zone).toBe("support");
  if(peer.id==="owner:1219"){s.engine.state.phase="action";must(actionTargeted(s,`activate:${af.id}`));if(s.engine.snapshot().pending?.resume.flow==="activate-target")must(submit(s,target.id));expect(target.combatRestrictions?.some(r=>r.kind==="no-being-attacked")).toBe(true);}
  else if(peer.id==="owner:1540"){expect(af.attachedTo).toBe(target.id);expect(target.continuous.some(m=>m.sourceId===af.id&&m.ability==="military"&&m.amount===1)).toBe(true);expect(s.engine["promotionCost"](s.seat,target)).toBe(Math.max(0,promotion-2));}
  else{expect(af.attachedTo).toBe(target.id);s.engine["applyOps"](HUMAN,af,[{op:"removeDamage",kind:"normal",amount:3,repair:true}],[target.id]);expect(target.normalDamage).toBe(2);}
  return;
 }
 s.conflict.type="military";s.conflict.status="resolved";s.conflict.won=true;s.conflict.rewardThresholdMet=true;s.conflict.targetFactionSeat=NARN;s.conflict.commitments=[];
 const target=s.member;target.zone=peer.id==="owner:1522"?"innerCircle":"support";
 if(["owner:1215","owner:1520","owner:206"].includes(peer.id)){
  s.conflict.won=peer.id==="owner:1520";s.conflict.rewardThresholdMet=s.conflict.won;
  s.conflict.alternateParticipationAbilities=["leadership"];s.conflict.commitments=[{instanceId:target.id,entryGeneration:target.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"leadership",asAbility:"military"}];
  if(peer.id==="owner:206")target.marks.doom=3;const before=target.normalDamage;
  aftermathWindow(s);must(submit(s,`aftermath:${af.id}`));if(s.engine.state.pending?.resume.flow==="aftermath-target")must(submit(s,peer.id==="owner:1215"?`seat:${HUMAN}`:target.id));
  if(peer.id==="owner:1215"){must(submit(s,"influence"));expect(s.engine.state.instances[af.id].zone).toBe("hand");const count=Object.values(s.engine.state.instances).filter(c=>c.ownerSeat===HUMAN&&c.zone==="hand").length;s.engine.state.phase="draw";s.engine["requiredDraw"](HUMAN);expect(Object.values(s.engine.state.instances).filter(c=>c.ownerSeat===HUMAN&&c.zone==="hand")).toHaveLength(count);}
  else if(peer.id==="owner:206"){expect(s.engine.state.instances[target.id].normalDamage-before).toBe(3);expect(s.engine.state.instances[af.id].zone).toBe("discard");}
  else{expect(s.engine.state.instances[af.id].attachedTo).toBe(target.id);const next={...structuredClone(s.conflict),id:`learned-${s.engine.state.nextSerial++}`,status:"initiated" as const,won:null,rewardThresholdMet:null,commitments:[],alternateParticipationAbilities:[]};s.engine.state.conflicts.push(next);target.rotated=false;s.engine.state.phase="action";must(actionTargeted(s,`support:${target.id}:${next.id}`));if(s.engine.state.pending?.resume.flow==="participation-ability")must(submit(s,s.engine.state.pending.options.find(o=>o.id.startsWith("leadership:"))!.id));settleTargeted(s);expect(next.commitments.some((e:typeof s.conflict.commitments[number])=>e.instanceId===target.id&&e.sourceAbility==="leadership")).toBe(true);}
  return;
 }
 if(peer.id==="owner:1003"){s.fleet.normalDamage=2;s.fleet.normalDamageTaken={turn:s.engine.state.turn,amount:2};s.conflict.commitments.push({instanceId:s.fleet.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"});}
 if(peer.id==="owner:1203"){target.neutralized=true;s.conflict.behaviorId="conflict.dogfight";s.conflict.cardInstanceId=s.add(s.catalog.get("owner:393")!).id;s.conflict.commitments.push({instanceId:target.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"intrigue",asAbility:"intrigue"});}
 if(peer.id==="owner:1522"){s.seat.factionId="psi-corps";s.seat.designations.push("psi-corps");s.catalog.set(target.definitionId,{...s.catalog.get(target.definitionId)!,printedAbilities:{diplomacy:5},printedRace:"Human"});s.conflict.commitments.push({instanceId:target.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});}
 if(peer.id==="owner:207"){target.leaderOf=s.fleet.id;s.conflict.commitments.push({instanceId:s.fleet.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"},{instanceId:target.id,seatId:HUMAN,sideSeat:HUMAN,role:"leader",sourceAbility:"leadership",asAbility:"military",leadingFleetId:s.fleet.id});}
 if(peer.id==="owner:1004"){s.conflict.commitments.push({instanceId:s.fleet.id,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"});(s.conflict.attacks??=[]).push({attackerSeat:NARN,targetSeat:HUMAN,targetType:"fleet",attackerId:s.victim.id,targetId:s.fleet.id} as any);}
 aftermathWindow(s);must(submit(s,`aftermath:${af.id}`));for(let i=0;i<12;i++){const p=s.engine.state.pending;if(!p || p.kind==="aftermath" || s.engine.state.phase!=="resolution")break;if(p.kind==="response")must(submit(s,"decline"));else {const choice=peer.id==="owner:1003"?s.fleet.id:peer.id==="owner:1004"?p.options.find(o=>o.id.includes(NARN))?.id??s.host.id:target.id;must(submit(s,choice));}}
 if(peer.id==="owner:1004")expect(s.engine.state.instances[af.id].attachedTo).toBe(s.host.id);else expect(s.engine.state.instances[peer.id==="owner:1003"?s.fleet.id:target.id].zone).toBe("discard");
}
export function discardHalf(s:ConversionSetup,target=NARN){
 const hand=()=>Object.values(s.engine.state.instances).filter(c=>c.ownerSeat===target&&c.zone==="hand");const count=hand().length;
 must(actionTargeted(s,`activate:${s.subject.id}`));if(s.engine.state.pending?.resume.flow==="activate-target")must(submit(s,`seat:${target}`));
 if(s.engine.state.pending?.resume.flow==="half-hand-discard"){expect(s.engine.state.pending.chooserSeat).toBe(target);restart(s);must(submit(s,s.engine.state.pending!.options.slice(0,Math.ceil(count/2)).map(o=>o.id)));}else expect(count).toBeLessThanOrEqual(1);
 expect(hand()).toHaveLength(Math.floor(count/2));expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
}
export function extraWar(s:ConversionSetup){
 s.engine.state.turn++;s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);for(const f of s.engine.state.factions){f.conflictDeclared=false;f.appliedInfluence=0;}s.engine.state.conflicts=[];
 s.engine["addRelation"]("war",[HUMAN,NARN]);const card=s.add(s.catalog.get("owner:39")!,HUMAN,"hand"); // untargeted Diplomacy declaration
 s.engine["promptConflict"]();const choice=s.engine.state.pending!.options.find(o=>o.id===`declare:${card.id}`);expect(choice).toBeTruthy();must(submit(s,choice!.id));
 expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN);const option=s.engine.state.pending!.options.find(o=>o.id.startsWith("declare-perpetual-war:"));expect(option).toBeTruthy();restart(s);must(submit(s,option!.id));if(s.engine.state.pending?.resume.flow==="war-target"){restart(s);must(submit(s,`war-seat:${NARN}`));}
 for(let i=0;i<20&&s.engine.snapshot().phase!=="action";i++){const p=s.engine.state.pending!;must(submit(s,p.kind==="declare"?"decline":p.kind==="response"?"decline":"pass"));}
 const war=s.engine.state.conflicts.find(c=>c.war)!;expect(war).toBeTruthy();expect(war.initiatorSeat).toBe(HUMAN);expect(war.targetFactionSeat).toBe(NARN);expect(s.seat.appliedInfluence).toBe(0);
 s.conflict=war;if(s.actual?.definitionId && s.peer?.primaryType==="fleet"){s.actual.rotated=false;s.actual.neutralized=false;s.actual.neutralizedAtTurn=null;support(s,s.actual);expect(war.commitments.some(c=>c.instanceId===s.actual!.id&&c.role==="support")).toBe(true);}
}
export function counterReign(s:ConversionSetup){
 s.engine.state.turn++;s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);s.other.conflictDeclared=false;s.seat.conflictDeclared=false;s.engine.state.conflicts=[];s.engine["promptConflict"]();
 const option=s.engine.state.pending!.options.find(o=>o.id===`declare-discard:${s.subject.id}:${s.subject.entryGeneration}`);expect(option).toBeTruthy();restart(s);must(submit(s,option!.id));if(s.engine.state.pending?.resume.flow==="generated-discard-type")must(submit(s,"military"));for(let i=0;i<20&&s.engine.snapshot().phase!=="action";i++){const p=s.engine.state.pending!;must(submit(s,p.kind==="declare"?"decline":p.kind==="response"?"decline":"pass"));}
 s.conflict=s.engine.state.conflicts.find(c=>!!c.discardSourceOnWin)!;const fleet=s.actual&&s.peer?.primaryType==="fleet"?s.actual:s.fleet;fleet.rotated=false;fleet.neutralized=false;fleet.neutralizedAtTurn=null;
 support(s,fleet,HUMAN);resolveTargeted(s);settle(s);expect(s.subject.zone).toBe("discard");
}
export function probeConversion(d:CardDefinition,peer?:CardDefinition){const s=conversionSetup(d.id,peer);win(s);
 if(d.id==="owner:268"){expect(s.subject.attachedTo).toBe(s.host.id);if(peer?.primaryType==="aftermath")usePeerAftermath(s);protection(s);}
 if(d.id==="owner:495"){for(let i=0;i<5;i++)s.add(s.catalog.get("owner:100")!,NARN,"hand");discardHalf(s);}
 if(d.id==="owner:1082")extraWar(s);
 if(d.id==="owner:1213"){expect(s.inner.rotated).toBe(true);expect(s.seat.temporaryInfluence).toBe(40);s.seat.influenceRating=100;s.engine["pump"]();expect(s.seat.temporaryInfluence).toBe(40);}
 if(d.id==="owner:1222")counterReign(s);
 if(peer?.primaryType==="character"){const separate=conversionSetup(d.id,peer);declare(separate);const target=separate.actual!;const expected=d.id==="owner:268"?peer.printedRace==="Human":d.id==="owner:495"?peer.boldTraits.some(t=>/^Techno-mage\.?$/i.test(t)):d.id==="owner:1213"?peer.boldTraits.some(t=>/^Corporate\.?$/i.test(t)):true;const r=actionTargeted(separate,`support:${target.id}:${separate.conflict.id}`);expect(r.ok).toBe(expected);if(expected){settleTargeted(separate);expect(separate.conflict.commitments.some(c=>c.instanceId===target.id&&c.role==="support")).toBe(true);}else expect(target.rotated).toBe(false);}
 return s;
}
export function probeConversionProperty(d:CardDefinition){const s=conversionSetup(d.id),before=s.engine.snapshot();const run=()=>{win(s);if(d.id==="owner:495")discardHalf(s);if(d.id==="owner:1082")extraWar(s);if(d.id==="owner:1222")counterReign(s);};run();const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};expect(after.state).not.toEqual(before);s.engine.restore(before);refreshTargeted(s);s.third=s.engine.state.instances[s.third.id];run();expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(after);restart(s);for(const id of [HUMAN,NARN,"spectator"])expect(s.engine.project(id)).toEqual(new Engine(s.engine.state.matchId,s.engine.state.manifest,[],1,{catalog:s.catalog},JSON.parse(JSON.stringify(s.engine.snapshot()))).project(id));}

export function nativeCasualty(s:ConversionSetup,innerCircle=false){
 const c=s.engine["addConflict"]({origin:"agenda",initiatorSeat:HUMAN,type:"military",cardInstanceId:null,behaviorId:"conflict.military",faceDown:false,status:"initiated",resolveFirst:false,rewardMargin:null,multiSide:false,war:false,automaticOpposition:0});c.targetFactionSeat=NARN;s.conflict=c;
 s.engine.state.phase="action";s.member.zone=innerCircle?"innerCircle":"support";s.member.rotated=false;s.member.neutralized=false;s.fleet.rotated=false;s.fleet.neutralized=false;
 const af=s.add(s.catalog.get("owner:207")!,HUMAN,"hand");must(actionTargeted(s,`lead:${s.member.id}:${s.fleet.id}`));support(s,s.fleet);expect(c.commitments.some(e=>e.instanceId===s.member.id&&e.role==="leader")).toBe(true);resolveTargeted(s);
 aftermathWindow(s);expect(s.engine.state.pending!.options.some(o=>o.id===`aftermath:${af.id}`)).toBe(true);must(submit(s,`aftermath:${af.id}`));expect(s.member.zone).toBe(innerCircle?"innerCircle":"discard");
}

export function convertedConflictException(s:ConversionSetup){
 s.engine.state.turn++;s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(NARN);s.engine.state.conflicts=[];s.other.conflictDeclared=false;s.seat.conflictDeclared=true;
 const card=s.add(s.catalog.get("owner:381")!,NARN,"hand"),member=s.add(s.create("narn-supporter","character",{intrigue:30},"Narn"),NARN);s.engine["promptConflict"]();must(submit(s,`declare:${card.id}`));
 for(let i=0;i<30&&s.engine.snapshot().phase!=="action";i++){const p=s.engine.state.pending!;must(submit(s,p.resume.flow==="character-conflict-target"?`char-target:${s.host.id}`:p.kind==="declare"?"decline":p.kind==="response"?"decline":"pass"));}
 s.conflict=s.engine.state.conflicts.find(c=>c.cardInstanceId===card.id)!;expect(s.conflict.targetCardId).toBe(s.host.id);support(s,member,NARN);resolveTargeted(s);settle(s);expect(s.engine.state.instances[card.id].convertedCardType).toBe("aftermath");expect(s.engine.state.instances[card.id].attachedTo).toBe(s.host.id);
}
