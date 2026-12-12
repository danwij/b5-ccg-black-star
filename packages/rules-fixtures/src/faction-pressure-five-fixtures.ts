import {homeworldConflict} from "./homeworld-fixtures";
import {expect} from "vitest";
import type {CardDefinition,CardType} from "@b5/rules-api";
import {currentAbility} from "../../engine-kernel/src/stats";
import {powerSetup,HUMAN,NARN,must,injectCard,conflictFor} from "./power-basis-card-fixtures";
export {HUMAN,NARN,must,injectCard,currentAbility};
export const pressureRefs:Record<string,string>={"owner:697":"enhancement.information-overload","owner:699":"enhancement.insurrection","owner:721":"enhancement.isolationism","owner:1024":"enhancement.nowhere-to-hide","owner:1115":"enhancement.power-block"};
export const pressureIds=Object.keys(pressureRefs);
export function pressureSetup(id:string,peer?:CardDefinition){
 const s=powerSetup(id,"hand");for(const [key,ref]of Object.entries(pressureRefs))s.catalog.set(key,{...s.catalog.get(key)!,behaviorRefsByRuleset:{"published-original-v1":ref}});s.definition=s.catalog.get(id)!;s.subject.marks={};s.seat.influenceRating=100;s.other.influenceRating=100;s.seat.unrest=1;s.other.unrest=1;
 for(const f of s.engine.state.factions)s.engine.state.preferences[f.seatId].autoDeclineOptional=false;
 const create=(key:string,type:CardType,ref?:string,race:string|null=null):CardDefinition=>{const d:CardDefinition={...s.catalog.get("fixture.human.diplomat")!,id:key,name:key,primaryType:type,subtypes:[],printedRace:race,personalityKey:null,identityKey:key,identityClass:"multiple",printedCost:3,printedAbilities:type==="character"?{diplomacy:4,intrigue:2,leadership:1}:{},printedMarks:{},boldTraits:[],printedText:"",effectiveTextByRuleset:{"published-original-v1":""},behaviorRefsByRuleset:ref?{"published-original-v1":ref}:{}};s.catalog.set(key,d);return d;};
 const event=injectCard(s.engine,HUMAN,create("pressure-unrest","event","event.unrest-plus-1"),"hand"),rotator=injectCard(s.engine,HUMAN,create("pressure-tension","character","character.tension-signed-1"),"support");
 const peerCard=peer?injectCard(s.engine,HUMAN,peer,id==="owner:1115"?"support":"hand"):undefined;
 const draw=peerCard&&id==="owner:697"?peerCard:injectCard(s.engine,HUMAN,create("pressure-draw","event"),"deck");if(draw.zone!=="deck"){s.engine["moveZone"](draw,"deck");s.engine.state.deckOrder[HUMAN].unshift(draw.id);}else{s.engine.state.deckOrder[HUMAN]=[draw.id,...s.engine.state.deckOrder[HUMAN].filter(k=>k!==draw.id)];}
 const homeDef=[...s.catalog.values()].find(d=>d.primaryType==="location"&&d.printedRace==="Human"&&d.boldTraits.some(t=>/Homeworld/i.test(t)))!;
 let home=injectCard(s.engine,NARN,homeDef,"support");s.other.race="Human";
 if(peerCard&&id==="owner:1115"&&peer?.primaryType==="location"&&peer.printedRace==="Human"&&peer.boldTraits.some(t=>/Homeworld/i.test(t))){s.engine["removeInstance"](home,"removed");home=peerCard;home.controllerSeat=NARN;}
 const foreign=peerCard&&id==="owner:721"&&peer?.primaryType==="character"?peerCard:injectCard(s.engine,NARN,create("pressure-foreign","character",undefined,"Human"),"hand");if(id==="owner:721"){s.other.race="Narn";foreign.ownerSeat=NARN;foreign.controllerSeat=NARN;}
 return {...s,event,rotator,draw,home,foreign,peerCard,create};
}
export type PressureSetup=ReturnType<typeof pressureSetup>;
export function refreshPressure(s:PressureSetup){for(const key of ["subject","host","event","rotator","draw","home","foreign","peerCard"] as const){const c=s[key];if(c)(s as any)[key]=s.engine.state.instances[c.id];}s.seat=s.engine.state.factions.find(f=>f.seatId===HUMAN)!;s.other=s.engine.state.factions.find(f=>f.seatId===NARN)!;}
export function pressureSubmit(s:PressureSetup,ids:string|string[]){const p=s.engine.state.pending!;const r=s.engine.apply(p.chooserSeat,{matchId:s.engine.state.matchId,commandId:`pressure-${s.engine.state.nextSerial}-${p.decisionId}-${Object.keys(s.engine.state.receipts).length}`,expectedVersion:s.engine.state.version,kind:"submitChoice",args:{decisionId:p.decisionId,optionIds:typeof ids==="string"?[ids]:ids}});refreshPressure(s);if(r.ok)for(let i=0;i<12 && s.engine.state.pending?.kind==="response";i++)must(pressureSubmit(s,"decline"));return r;}
export function pressureAction(s:PressureSetup,option:string,actor=HUMAN){s.engine.state.pending={decisionId:`pressure-action-${s.engine.state.nextSerial++}`,chooserSeat:actor,kind:"action",optional:false,visibility:"public",prompt:"Action",publicPrompt:"Action",options:[{id:option,label:option}],min:1,max:1,resume:{flow:"action"}};s.engine.state.actionOpportunitySeat=actor;return pressureSubmit(s,option);}
export function sponsorOtherPressure(s:PressureSetup,card:typeof s.subject,actor:string){must(pressureAction(s,`sponsor:${card.id}`,actor));for(let i=0;i<8;i++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(pressureSubmit(s,s.engine.state.factions.find(f=>f.seatId===actor)!.ambassadorInstanceId!));else if(p?.resume.flow==="sponsor-faction" || p?.resume.flow==="sponsor-faction-target")must(pressureSubmit(s,actor));else break;}expect(card.zone).toBe("support");}
export function sponsorPressure(s:PressureSetup,destination=HUMAN){must(pressureAction(s,`sponsor:${s.subject.id}`));for(let i=0;i<8;i++){const p=s.engine.state.pending;if(p?.resume.flow==="sponsor-pick")must(pressureSubmit(s,s.host.id));else if(p?.resume.flow==="enhance-faction")must(pressureSubmit(s,destination));else if(p?.resume.flow==="faction-enhancement-destination")must(pressureSubmit(s,destination.startsWith("relay:")?destination:`faction:${destination}`));else break;}expect(s.subject.zone).toBe("support");s.host.rotated=false;}
export function unrestPressure(s:PressureSetup,target=s.host.id){must(pressureAction(s,`play:${s.event.id}`));if(s.engine.state.pending?.resume.flow==="target")must(pressureSubmit(s,target));}
export function tensionPressure(s:PressureSetup){must(pressureAction(s,`activate:${s.rotator.id}`));for(let i=0;i<5;i++){const p=s.engine.state.pending;if(p?.resume.flow==="activate-target"||p?.resume.flow==="activated-target")must(pressureSubmit(s,`seat:${NARN}`));else if(p?.options.some(o=>o.id==="increase"))must(pressureSubmit(s,"increase"));else if(p?.kind==="signed-delta")must(pressureSubmit(s,"delta:+1"));else break;}}
export function runPressure(s:PressureSetup){
 const id=s.definition.id;
 if(id==="owner:721" && s.peerCard && s.catalog.get(s.peerCard.definitionId)!.printedRace==="Centauri")s.seat.race="Centauri";
 if(id==="owner:1115" && s.peerCard){const peer=s.peerCard,d=s.catalog.get(peer.definitionId)!,home=s.home;s.engine["removeInstance"](home,"removed");peer.controllerSeat=NARN;
   if(d.id==="owner:121"){s.engine["moveZone"](peer,"hand");peer.ownerSeat=NARN;sponsorOtherPressure(s,peer,NARN);s.home=peer;expect(peer.racialHomeworldRace).toBe("Human");}
   else if(d.id==="owner:219"){s.seat.race="Centauri";s.other.race="Centauri";s.home=peer;}
   else {expect(pressureAction(s,`sponsor:${s.subject.id}`).ok).toBe(false);expect(s.subject.zone).toBe("hand");s.home=s.engine.state.instances[home.id];s.engine["moveZone"](s.home,"support");}
 }
 const printed=s.definition.printedCost!;sponsorPressure(s);expect(s.seat.appliedInfluence).toBe(printed);
 if(id==="owner:697"){
  for(let i=0;i<12;i++)injectCard(s.engine,HUMAN,s.create(`pressure-spare-${i}`,"event"),"hand");
  s.engine["beginDraw"]();expect(s.engine.state.drawRoundStart!.handSizes[HUMAN]).toBeGreaterThan(s.engine.state.drawRoundStart!.handSizes[NARN]);
  must(pressureSubmit(s,"none"));must(pressureSubmit(s,"none"));const source=s.peerCard??s.draw;expect(source.zone).toBe("discard");expect(s.engine.state.drawHistory!.some(d=>d.instanceId===source.id && d.kind==="free")).toBe(true);
 }else if(id==="owner:699"){
  s.seat.unrest=5;const before=s.seat.influenceRating;unrestPressure(s);expect(s.seat.unrest).toBe(5);expect(s.seat.influenceRating).toBe(before-2);expect(s.event.zone).toBe("discard");
 }else if(id==="owner:721"){
  const d=s.catalog.get(s.foreign.definitionId)!,protectedRace=s.seat.race;s.engine.state.tensions[`${protectedRace}->Narn`]=4;
  if(d.id==="owner:1607"||d.id==="owner:343"||d.id==="owner:344"||d.id==="owner:345"){const before=s.other.appliedInfluence;expect(s.engine["sponsorCost"](s.other,d)).toBe("illegal");expect(pressureAction(s,`sponsor:${s.foreign.id}`,NARN).ok).toBe(false);expect(s.other.appliedInfluence).toBe(before);expect(s.foreign.zone).toBe("hand");}else{
  const surcharge=d.printedRace===protectedRace?4:0;
  s.subject.suppressed=true;const unprotected=s.engine["sponsorCost"](s.other,d);s.subject.suppressed=false;expect(typeof unprotected).toBe("number");expect(s.engine["sponsorCost"](s.other,d)).toBe((unprotected as number)+surcharge);
  const reviewed=s.peerCard?["owner:1012","owner:1028","owner:1197","owner:1573","owner:33","owner:1582","owner:326","owner:1585","owner:332","owner:34"]:[];
  if(s.peerCard){expect(reviewed).toContain(d.id);if(d.id==="owner:1012"){expect(pressureAction(s,`sponsor:${s.foreign.id}`,NARN).ok).toBe(false);expect(s.foreign.zone).toBe("hand");}else{if(d.id==="owner:34")s.engine.state.instances[s.other.ambassadorInstanceId!].marks.conspiracy=4;if(d.id==="owner:1573")s.engine.state.instances[s.other.ambassadorInstanceId!].marks.vorlon=1;if(d.id==="owner:332")s.engine.state.instances[s.other.ambassadorInstanceId!].marks.conspiracy=1;const before=s.other.appliedInfluence;sponsorOtherPressure(s,s.foreign,NARN);const paid:Record<string,number>={"owner:1028":10,"owner:1197":6,"owner:1573":6,"owner:33":14,"owner:1582":10,"owner:326":6,"owner:1585":9,"owner:332":12,"owner:34":24};expect(s.other.appliedInfluence-before).toBe(paid[d.id]);if(d.id==="owner:326")expect(s.foreign.loyaltyRace).toBe("Narn");}}
  }
  // Every negative/neutral peer also retains a positive, paid neighboring use.
  const fallback=injectCard(s.engine,NARN,s.create("pressure-legal-sponsored","character",undefined,protectedRace),"hand");s.engine.state.instances[s.other.ambassadorInstanceId!].rotated=false;const before=s.other.appliedInfluence;sponsorOtherPressure(s,fallback,NARN);expect(s.other.appliedInfluence-before).toBe(10);
 }else if(id==="owner:1024"){
  const before=currentAbility(s.engine.state,s.host,s.catalog.get(s.host.definitionId)!,"diplomacy",s.catalog);expect(before).toBe((s.catalog.get(s.host.definitionId)!.printedAbilities.diplomacy??0)+2);
  expect(s.engine["markTotal"](s.host,"destiny")).toBe(1);s.other.race="Narn";s.engine.state.tensions["Human->Narn"]=5;tensionPressure(s);expect(s.engine.state.pending?.resume.flow).toBe("pressure-hand-discard");const discarded=s.peerCard??s.event;must(pressureSubmit(s,discarded.id));expect(discarded.zone).toBe("discard");expect(s.rotator.rotated).toBe(true);expect(s.engine.state.tensions["Human->Narn"]).toBe(5);
 }else{
  if(s.peerCard){const d=s.catalog.get(s.peerCard.definitionId)!;expect(s.engine["isHomeworld"](s.peerCard)).toBe(d.id==="owner:121" || d.boldTraits.some(t=>/Homeworld/i.test(t))||/Homeworld/i.test(d.name));}
  const c=homeworldConflict({engine:s.engine,sponsor:s.host} as any,s.catalog.get("owner:384")!);s.engine.state.pending=null;s.engine.state.resumeStack=[];s.engine.state.passMarks=[];s.engine.state.cursor=0;
  const before=s.seat.influenceRating;must(pressureAction(s,"pass"));must(pressureSubmit(s,"pass"));
  const pending=s.engine.snapshot().pending;expect(pending?.resume.flow).toBe("homeworld-bonus");expect(pending!.options.some(o=>o.id===s.subject.id)).toBe(true);expect(s.seat.influenceRating).toBe(before+1);must(pressureSubmit(s,s.subject.id));expect(s.subject.rotated).toBe(true);expect(s.seat.influenceRating).toBe(before+2);
 }
 return s;
}
export function probePressure(definition:CardDefinition,peer?:CardDefinition){return runPressure(pressureSetup(definition.id,peer));}
export function probePressureProperty(definition:CardDefinition){const s=pressureSetup(definition.id),snap=structuredClone(s.engine.snapshot());runPressure(s);const after={state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)};expect(after.state).not.toEqual(snap);s.engine.restore(snap);refreshPressure(s);runPressure(s);expect({state:s.engine.snapshot(),human:s.engine.project(HUMAN),narn:s.engine.project(NARN)}).toEqual(after);}
