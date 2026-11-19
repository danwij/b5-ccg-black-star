import {describe,it,expect} from "vitest";
import {monitoredSetup,monitoredPlay,monitoredAccept,monitoredCommand,HUMAN,NARN} from "./monitored-deal-native-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
import {tensionKey} from "../../engine-kernel/src/model";
import {put,action,pick,settle} from "./ongoing-twenty-fixtures";
describe("Monitored event intents precede independent negation choices",()=>{
 for(const restart of [false,true]) {
  for(const negate of [false,true])it(`Hidden Pressures cancellation restores the director's role choice before Ja'Doc responds restart=${restart} negate=${negate}`,()=>{
   const s=monitoredSetup(),conflict=serviceConflict(s,"diplomacy"),target=put(s,NARN,s.make("intent-target","character",{diplomacy:2}),"support"),rotator=put(s,HUMAN,s.make("intent-rotator","character",{diplomacy:5}),"support");
   action(s,`support:${target.id}:${conflict.id}`,NARN);monitoredPlay(s,true,restart);
   monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"peace",kind:"no-opposition",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}}]});
   const negator=put(s,NARN,s.catalog.get("owner:725")!,"support"),event=put(s,HUMAN,s.catalog.get("owner:637")!,"hand");
   const before={applied:s.seat.appliedInfluence,rating:s.seat.influenceRating,other:s.other.appliedInfluence};
   action(s,`play:${event.id}`);
   for(let n=0;n<20&&s.engine.snapshot().pending?.resume.flow!=="monitored-breach";n++){
    const pending=s.engine.snapshot().pending!,chosen=pending.options.find(option=>option.id===target.id||option.id===`flip:${rotator.id}:${conflict.id}:oppose`)??pending.options.find(option=>option.id==="decline")??pending.options[0];pick(s,chosen.id,restart);
   }
   const warning=s.engine.state.monitoredBreach!;
   expect(warning.actor).toBe(HUMAN);expect(warning.root.actor).toBe(HUMAN);expect(warning.root.checkpoint.pending).toMatchObject({chooserSeat:HUMAN,resume:{flow:"directed-participation"}});
   expect(s.engine.state.cardPlayWindow).toBeUndefined();expect(s.engine.state.instances[negator.id].zone).toBe("support");
   const cancel=monitoredCommand(s,HUMAN,{op:"cancel-breach",key:warning.key});expect(cancel.ok,JSON.stringify(cancel)).toBe(true);
   expect(s.engine.snapshot().pending).toMatchObject({chooserSeat:HUMAN,resume:{flow:"directed-participation"}});
   expect({applied:s.seat.appliedInfluence,rating:s.seat.influenceRating,other:s.other.appliedInfluence}).toEqual(before);
   pick(s,`flip:${rotator.id}:${conflict.id}:support`,restart);
   for(let n=0;n<20&&!(s.engine.snapshot().pending?.chooserSeat===NARN&&s.engine.snapshot().pending?.resume.flow==="card-play-negation");n++)pick(s,"decline",restart);
   expect(s.engine.snapshot().pending?.options.some(option=>option.id===`${negator.id}|jadoc`)).toBe(true);
   expect(s.seat.appliedInfluence).toBe(before.applied);
   pick(s,negate?`${negator.id}|jadoc`:"decline",restart);settle(s,restart);
   expect(s.seat.appliedInfluence-before.applied).toBe(5);expect(s.seat.influenceRating).toBe(before.rating);expect(s.engine.state.instances[rotator.id].rotated).toBe(!negate);
   expect(s.engine.state.instances[negator.id].zone).toBe(negate?"discard":"support");
   expect(s.engine.state.conflicts.find(item=>item.id===conflict.id)!.commitments.find(entry=>entry.instanceId===target.id)!.role).toBe("support");
   expect(s.engine.state.monitoredDeals!.contracts[0].penalties).toEqual([]);expect(s.engine.state.instances[event.id].directedEventPlan).toBeUndefined();
  });
  it(`foreign Popular Decree retains Human director and actual Narn declaration endpoints restart=${restart}`,()=>{
   const {s}=monitoredPlay(undefined,true,restart);
   monitoredAccept(s,{parties:[HUMAN,NARN],clauses:[{id:"peace",kind:"no-war",obligatedSeat:HUMAN,beneficiarySeat:NARN,until:{kind:"match"}}]});
   s.other.unrest=3;s.engine.state.tensions[tensionKey("Narn","Human")]=5;
   const negator=put(s,NARN,s.catalog.get("owner:725")!,"support"),event=put(s,HUMAN,s.catalog.get("owner:1657")!,"hand");
   const rating=s.seat.influenceRating,other=s.other.influenceRating,applied=s.seat.appliedInfluence;
   action(s,`play:${event.id}`);
   for(let n=0;n<20&&s.engine.snapshot().pending?.resume.flow!=="monitored-breach";n++){
    const pending=s.engine.snapshot().pending!,chosen=pending.options.find(option=>option.id===`pair:${NARN}|${HUMAN}`)??pending.options.find(option=>option.id==="decline")??pending.options[0];pick(s,chosen.id,restart);
   }
   const warning=s.engine.state.monitoredBreach!;
   expect(warning.actor).toBe(HUMAN);expect(warning.action).toMatchObject({kind:"war",actor:HUMAN,actionFaction:NARN});
   expect(warning.action.kind==="war"&&warning.action.affectedSeats).toEqual(expect.arrayContaining([HUMAN,NARN]));
   expect(warning.root.actor).toBe(HUMAN);expect(warning.root.checkpoint.pending?.chooserSeat).toBe(HUMAN);expect(s.engine.state.cardPlayWindow).toBeUndefined();
   const confirm=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:warning.key});expect(confirm.ok,JSON.stringify(confirm)).toBe(true);
   for(let n=0;n<20&&!(s.engine.snapshot().pending?.chooserSeat===NARN&&s.engine.snapshot().pending?.resume.flow==="card-play-negation");n++)pick(s,"decline",restart);
   expect(s.engine.snapshot().pending?.options.some(option=>option.id===`${negator.id}|jadoc`)).toBe(true);expect(s.seat.appliedInfluence).toBe(applied);
   pick(s,"decline",restart);settle(s,restart);
   expect(s.seat.influenceRating).toBe(rating-2);expect(s.other.influenceRating).toBe(other);expect(s.seat.appliedInfluence-applied).toBe(5);
   expect(s.engine.state.relations.some(relation=>relation.kind==="war"&&relation.parties[0]===NARN&&relation.parties[1]===HUMAN)).toBe(true);
  });
 }
});
for(const restart of [false,true])it(`third-party war keeps exact declaring faction and target separate from director restart=${restart}`,()=>{
 const s=monitoredSetup(),third=structuredClone(s.other),thirdId="seat-monitored-third";
 Object.assign(third,{seatId:thirdId,factionId:"monitored-centauri",displayName:"Centauri",race:"Centauri",ambassadorInstanceId:null});
 s.engine.state.factions.push(third);s.engine.state.initiative.push(thirdId);s.engine.state.preferences[thirdId]={autoDeclineOptional:false};
 const ambassador=put(s,thirdId,[...s.catalog.values()].find(card=>card.primaryType==="character"&&card.startingAmbassador&&card.printedRace==="Centauri")!,"innerCircle");third.ambassadorInstanceId=ambassador.id;
 monitoredPlay(s,true,restart);
 monitoredAccept(s,{parties:[HUMAN,thirdId],clauses:[{id:"peace",kind:"no-war",obligatedSeat:HUMAN,beneficiarySeat:thirdId,until:{kind:"match"}}]});
 s.other.unrest=3;s.engine.state.tensions[tensionKey("Narn","Centauri")]=5;
 const event=put(s,HUMAN,s.catalog.get("owner:1657")!,"hand"),rating=s.seat.influenceRating;
 action(s,`play:${event.id}`);
 for(let n=0;n<20&&s.engine.snapshot().pending?.resume.flow!=="monitored-breach";n++){
  const pending=s.engine.snapshot().pending!,chosen=pending.options.find(option=>option.id===`pair:${NARN}|${thirdId}`)??pending.options.find(option=>option.id==="decline")??pending.options[0];pick(s,chosen.id,restart);
 }
 const warning=s.engine.state.monitoredBreach!;
 expect(warning.actor).toBe(HUMAN);expect(warning.action).toMatchObject({kind:"war",actor:HUMAN,actionFaction:NARN});
 expect(warning.action.kind==="war"&&warning.action.affectedSeats).toEqual(expect.arrayContaining([NARN,thirdId]));
 expect(warning.action.kind==="war"&&warning.action.affectedSeats.includes(HUMAN)).toBe(false);
 const result=monitoredCommand(s,HUMAN,{op:"confirm-breach",key:warning.key});expect(result.ok,JSON.stringify(result)).toBe(true);settle(s,restart);
 expect(s.seat.influenceRating).toBe(rating-2);
 expect(s.engine.state.relations.some(relation=>relation.kind==="war"&&relation.parties[0]===NARN&&relation.parties[1]===thirdId)).toBe(true);
});
