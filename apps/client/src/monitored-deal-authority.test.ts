import {afterEach,describe,it,expect,vi} from "vitest";
import type {ClientMessage,LobbyView} from "@b5/protocol";
import type {CommandResult,MatchCommand,MonitoredDealIntent,MonitoredTerms} from "@b5/rules-api";
import type {ServiceSetup} from "../../../packages/rules-fixtures/src/finite-services-five-fixtures";
import {monitoredSetup,monitoredOppositionWarning,serviceRestart} from "../../../packages/rules-fixtures/src/monitored-deal-native-fixtures";
import {serviceSetup,put} from "../../../packages/rules-fixtures/src/ongoing-twenty-fixtures";
import {startLeagueAction,HUMAN,NARN,LEAGUE} from "../../../packages/rules-fixtures/src/helpers";
import {injectCard} from "../../../packages/rules-fixtures/src/power-basis-card-fixtures";
import {MatchSession} from "./match-session";
const sessions:MatchSession[]=[];
afterEach(()=>{for(const session of sessions.splice(0))session.dispose();vi.unstubAllGlobals();});
function threeSeats():ServiceSetup {
 const base=serviceSetup("owner:936"),engine=startLeagueAction(),catalog=engine["deps"].catalog;
 const source=injectCard(engine,HUMAN,catalog.get("owner:936")!,"hand"),hostId=engine.state.factions.find(f=>f.seatId===HUMAN)!.ambassadorInstanceId!;
 for(const faction of engine.state.factions){faction.influenceRating=12;faction.appliedInfluence=0;engine.state.preferences[faction.seatId]={autoDeclineOptional:false};}
 const s={...base,engine,catalog,definition:catalog.get("owner:936")!,subjectId:source.id,hostId} as ServiceSetup;
 Object.defineProperties(s,{subject:{get:()=>s.engine.state.instances[s.subjectId]},host:{get:()=>s.engine.state.instances[s.hostId]},seat:{get:()=>s.engine.state.factions.find(f=>f.seatId===HUMAN)!},other:{get:()=>s.engine.state.factions.find(f=>f.seatId===NARN)!}});
 monitoredSetup("owner:936",s);return s;
}
function bridge(s:ServiceSetup){
 vi.stubGlobal("document",{querySelectorAll:()=>[]});
 const clients=new Map<string,MatchSession>(),results:Array<{actor:string;command:MatchCommand;result:CommandResult}>=[];
 const receive=(session:MatchSession,message:unknown)=>Reflect.get(session,"onMessage").call(session,message);
 const refresh=()=>{for(const [seat,session]of clients){session.playback.reset();receive(session,{type:"projection",matchId:s.engine.state.matchId,sequence:s.engine.state.sequence,observation:s.engine.project(seat)});session.playback.jumpToLive();}};
 const client=(seat:string)=>{
  const previous=clients.get(seat);if(previous)return previous;
  const session=new MatchSession();sessions.push(session);session.lobby={matchId:s.engine.state.matchId,you:seat,seats:[],status:"playing"} as unknown as LobbyView;
  Reflect.set(session,"socket",{readyState:1,close:()=>{},send:(raw:string)=>{
   const message=JSON.parse(raw) as ClientMessage;if(message.type!=="submitCommand")throw new Error("Expected native rules command");
   const result=s.engine.apply(seat,message.command);results.push({actor:seat,command:message.command,result});
   receive(session,{type:"commandResult",commandId:message.command.commandId,ok:result.ok,error:result.error?.message,version:result.version});refresh();
  }});
  clients.set(seat,session);refresh();return session;
 };
 const intent=(seat:string,intent:MonitoredDealIntent)=>{expect(client(seat).submitMonitoredDeal(intent)).toBe(true);const result=results.at(-1)!;expect(result.result.ok,JSON.stringify(result)).toBe(true);return result;};
 return {client,refresh,results,intent};
}
async function clientOpening(s:ServiceSetup,transport:ReturnType<typeof bridge>){
 const monitorDefinition=[...s.catalog.values()].find(d=>d.name==="Lyta Alexander"&&(d.printedAbilities.psi??0)>=5&&d.coverageByRuleset["published-original-v1"]==="enabled")!;
 expect(monitorDefinition).toBeDefined();const monitor=put(s,HUMAN,monitorDefinition,"support");
 s.engine.state.pending=null;s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);transport.refresh();
 expect(transport.client(HUMAN).observation!.legalActions.some(a=>a.id===`play:${s.subjectId}`)).toBe(true);
 await transport.client(HUMAN).chooseLegalAction(`play:${s.subjectId}`);expect(transport.results.at(-1)!.result.ok).toBe(true);
 for(let n=0;n<40;n++){
  const pending=s.engine.snapshot().pending;if(pending?.resume.flow==="monitored-deal-start")break;
  if(!pending)throw new Error("Monitored card lost its native continuation");
  const option=pending.options.find(o=>o.id===monitor.id)??pending.options.find(o=>o.id==="play")??pending.options.find(o=>o.id==="decline")??pending.options[0];
  await transport.client(pending.chooserSeat).chooseLegalAction(option.id);expect(transport.results.at(-1)!.result.ok).toBe(true);
 }
 expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-deal-start");expect(s.engine.state.instances[monitor.id].rotated).toBe(true);return monitor.id;
}
function privateTerms(s:ServiceSetup,minimum=137):MonitoredTerms{return {parties:[HUMAN,NARN],clauses:[{id:"private-own-support-137",kind:"support",obligatedSeat:HUMAN,beneficiarySeat:NARN,minimum,existingContributions:false,conflict:{kind:"next",initiatorSeat:NARN,types:["diplomacy"]},until:{kind:"turn",turn:s.engine.state.turn+9}}]};}
describe("native monitored client choices and authority projections",()=>{
 it("plays the real card through MatchSession, then No retains costs without sending a draft",async()=>{
  const s=threeSeats(),transport=bridge(s),monitorId=await clientOpening(s,transport);
  expect(s.engine.state.monitoredDeals?.contexts??[]).toEqual([]);expect(s.engine.project(HUMAN).pending?.decision?.monitoredOpening).toBe(true);expect(s.engine.project(NARN).pending?.decision).toBeNull();
  await transport.client(HUMAN).chooseLegalAction("no");expect(transport.results.at(-1)!.result.ok).toBe(true);expect(s.engine.state.instances[monitorId].rotated).toBe(true);expect(s.subject.zone).toBe("discard");expect(s.engine.state.monitoredDeals?.contracts??[]).toEqual([]);expect(s.engine.state.monitoredDeals?.drafts??[]).toEqual([]);
 });
 it.each([false,true])("Yes opens only authorization, and private counteroffers survive actual snapshot reconnect (restart=%s)",async restart=>{
  const s=threeSeats();let transport=bridge(s);await clientOpening(s,transport);
  if(restart){serviceRestart(s);transport=bridge(s);}
  transport.refresh();await transport.client(HUMAN).chooseLegalAction("yes");expect(transport.results.at(-1)!.result.ok).toBe(true);
  const context=s.engine.state.monitoredDeals!.contexts[0];expect(s.engine.state.monitoredDeals!.drafts).toEqual([]);expect(s.engine.state.monitoredDeals!.contracts).toEqual([]);
  const chances=structuredClone(s.engine.state.actionChances),payment={rating:s.seat.influenceRating,applied:s.seat.appliedInfluence};
  transport.intent(HUMAN,{op:"propose",contextId:context.id,terms:privateTerms(s)});const old=structuredClone(s.engine.state.monitoredDeals!.drafts[0]);
  for(const seat of [HUMAN,NARN])expect(s.engine.project(seat).monitoredDeals!.drafts[0].terms.clauses[0]).toMatchObject({minimum:137});
  for(const seat of [LEAGUE,"spectator"]){const projection=s.engine.project(seat);expect(projection.monitoredDeals?.contexts??[]).toEqual([]);expect(projection.monitoredDeals?.drafts??[]).toEqual([]);expect(projection.monitoredDeals?.authoring).toBeUndefined();expect(JSON.stringify(projection)).not.toContain("private-own-support-137");}
  for(const seat of [HUMAN,LEAGUE]){const packet=s.engine.exportPublicReconstruction(seat);expect(packet.monitored).toBeUndefined();expect(JSON.stringify(packet)).not.toContain("private-own-support-137");}
  transport.intent(HUMAN,{op:"accept",contextId:context.id,revision:old.revision,fingerprint:old.fingerprint});
  transport.intent(NARN,{op:"counter",contextId:context.id,terms:privateTerms(s,211),expectedRevision:old.revision});const revised=structuredClone(s.engine.state.monitoredDeals!.drafts[0]);expect(revised.acceptedBy).toEqual([]);expect(revised.revision).toBe(old.revision+1);
  serviceRestart(s);transport=bridge(s);expect(transport.client(NARN).observation!.monitoredDeals!.drafts[0]).toEqual(revised);
  const before=JSON.stringify(s.engine.state.monitoredDeals);expect(transport.client(HUMAN).submitMonitoredDeal({op:"accept",contextId:context.id,revision:old.revision,fingerprint:old.fingerprint})).toBe(true);expect(transport.results.at(-1)!.result.ok).toBe(false);expect(JSON.stringify(s.engine.state.monitoredDeals)).toBe(before);
  for(const actor of [HUMAN,NARN])transport.intent(actor,{op:"accept",contextId:context.id,revision:revised.revision,fingerprint:revised.fingerprint});
  for(const seat of [HUMAN,NARN,LEAGUE,"spectator"])expect(s.engine.project(seat).monitoredDeals!.contracts[0].terms.clauses[0]).toMatchObject({minimum:211});
  const packet=s.engine.exportPublicReconstruction(LEAGUE);expect(packet.monitored!.contracts[0].terms.clauses[0]).toMatchObject({minimum:211});expect(JSON.stringify(packet.monitored)).not.toContain('"drafts"');expect(JSON.stringify(packet.monitored)).not.toContain('"acceptedBy"');
  expect(s.engine.state.actionChances).toEqual(chances);expect({rating:s.seat.influenceRating,applied:s.seat.appliedInfluence}).toEqual(payment);
 });
 it.each([false,true])("warning intent and exact key stay owner-only across native restart (restart=%s)",async restart=>{
  const source=monitoredOppositionWarning(restart,threeSeats()),s=source.s,transport=bridge(s),own=s.engine.project(HUMAN).monitoredDeals!.warning!,originalPending=structuredClone(s.engine.state.monitoredBreach!.root.checkpoint.pending);
  expect(own.key).toBeTruthy();for(const seat of [NARN,LEAGUE,"spectator"]){expect(s.engine.project(seat).monitoredDeals!.warning).toBeUndefined();if(seat!=="spectator")expect(JSON.stringify(s.engine.exportPublicReconstruction(seat))).not.toContain(own.key);}
  expect(transport.client(HUMAN).submitMonitoredDeal({op:"confirm-breach",key:"forged-warning"})).toBe(true);expect(transport.results.at(-1)!.result.ok).toBe(false);expect({rotated:s.host.rotated,applied:s.seat.appliedInfluence,rating:s.seat.influenceRating}).toEqual(source.before);
  transport.intent(HUMAN,{op:"cancel-breach",key:own.key});expect(s.engine.state.pending).toEqual(originalPending);expect({rotated:s.host.rotated,applied:s.seat.appliedInfluence,rating:s.seat.influenceRating}).toEqual(source.before);expect(s.engine.project(HUMAN).monitoredDeals!.warning).toBeUndefined();
  await transport.client(HUMAN).chooseLegalAction(source.option);expect(transport.results.at(-1)!.result.ok).toBe(true);const next=s.engine.project(HUMAN).monitoredDeals!.warning!;
  transport.intent(HUMAN,{op:"confirm-breach",key:next.key});expect(s.seat.influenceRating).toBe(source.before.rating-2);expect(s.host.rotated).toBe(true);expect(s.engine.state.monitoredDeals!.contracts.find(c=>c.id===source.contractId)!.status).toBe("ended");expect(transport.results.at(-1)!.command.args).toEqual({op:"confirm-breach",key:next.key});
 });
});
