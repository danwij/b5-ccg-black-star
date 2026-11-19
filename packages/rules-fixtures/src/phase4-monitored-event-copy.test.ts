import {describe,it,expect} from "vitest";
import {paymentsCopySetup,sponsorPremonition,command,choosePayment} from "./final-payments-copy-fixtures";
import {monitoredSetup,HUMAN,NARN} from "./monitored-deal-native-fixtures";
import {put,pick,settle} from "./ongoing-twenty-fixtures";
import type {ServiceSetup} from "./finite-services-five-fixtures";
function monitor(s:ServiceSetup,actor:string) {
  const definition=[...s.catalog.values()].find(card=>card.primaryType==="character"&&(card.printedAbilities.psi??0)>=5&&card.coverageByRuleset["published-original-v1"]==="enabled")!;
  return put(s,actor,definition,"support");
}
function opening(s:ServiceSetup,monitorId:string,restart:boolean) {
  for(let n=0;n<40;n++){
    const pending=s.engine.snapshot().pending;if(pending?.resume.flow==="monitored-deal-start")return;
    if(!pending)throw new Error("Copied Monitored Deal lost its native opening.");
    const option=pending.options.find(item=>item.id===monitorId)??pending.options.find(item=>item.id==="play")??pending.options.find(item=>item.id==="decline")??pending.options[0];pick(s,option.id,restart);
  }
  throw new Error("Unfinished copied Monitored Deal.");
}
describe("Monitored Deal composes with real event copies",()=>{
 for(const restart of [false,true]) {
  it(`Coincidence pays premium and rotates its own qualified monitor restart=${restart}`,()=>{
    const s=monitoredSetup("owner:240",paymentsCopySetup("owner:240")),originalMonitor=monitor(s,NARN),copyMonitor=monitor(s,HUMAN);
    const original=put(s,NARN,s.catalog.get("owner:936")!,"hand");
    command(s,`play:${original.id}`,NARN);opening(s,originalMonitor.id,restart);pick(s,"yes",restart);
    const donor=s.engine.state.eventPlays.find(play=>play.sourceInstanceId===original.id)!;
    expect(donor.influencePaid).toBe(0);
    const applied=s.seat.appliedInfluence;
    command(s,`play:${s.subjectId}`);if(s.engine.snapshot().pending?.options.some(option=>option.id===donor.id))choosePayment(s,donor.id,restart);opening(s,copyMonitor.id,restart);pick(s,"yes",restart);
    expect(s.seat.appliedInfluence-applied).toBe(3);
    expect(s.engine.state.instances[copyMonitor.id].rotated).toBe(true);
    expect(s.engine.state.instances[originalMonitor.id].rotated).toBe(true);
    const source=s.engine.state.eventPlays.find(play=>play.sourceInstanceId===s.subjectId)!;
    expect(source.effectiveDefinition?.effectiveTextByRuleset["published-original-v1"]).toContain("Rotate a character with Psi of 5 or more");
    expect(source.effectiveDefinition?.name).toBe("Coincidence");
    expect(s.engine.state.monitoredDeals!.contexts.at(-1)!.source.sourcePlayId).toBe(source.id);
    expect(s.engine.state.monitoredDeals!.contexts.at(-1)!.source.monitor.id).toBe(copyMonitor.id);
  });
  it(`Premonition waits for the copied Monitored opening before resuming the original action restart=${restart}`,()=>{
    const s=monitoredSetup("owner:1128",paymentsCopySetup("owner:1128"));
    const stored=sponsorPremonition(s,restart,true,s.catalog.get("owner:936")!),copyMonitor=monitor(s,HUMAN);
    const originalMonitor=monitor(s,NARN),original=put(s,NARN,s.catalog.get("owner:936")!,"hand");
    command(s,`play:${original.id}`,NARN);
    for(let n=0;n<20;n++){const pending=s.engine.snapshot().pending!;if(pending.options.some(option=>option.id===`${s.subjectId}|premonition`))break;const option=pending.options.find(item=>item.id===originalMonitor.id)??pending.options.find(item=>item.id==="decline")??pending.options[0];pick(s,option.id,restart);}
    choosePayment(s,`${s.subjectId}|premonition`,restart);
    expect(s.engine.state.instances[originalMonitor.id].rotated).toBe(true);
    const saved=structuredClone(s.engine.snapshot().pending!.resume.saved) as {cursor:number;actionOpportunitySeat:string;resumeStack:unknown[]};
    expect(saved.actionOpportunitySeat).toBe(NARN);
    const paid=s.seat.appliedInfluence;
    choosePayment(s,"play",restart);opening(s,copyMonitor.id,restart);
    expect(s.engine.state.premonitionReplays).toHaveLength(1);
    expect(s.engine.snapshot().pending?.resume.flow).toBe("monitored-deal-start");
    pick(s,"yes",restart);settle(s,restart);
    expect(s.engine.state.premonitionReplays??[]).toEqual([]);
    expect(s.engine.state.resumeStack).toEqual([]);
    expect(s.engine.state.actionOpportunitySeat).toBe(HUMAN);
    expect(s.engine.state.cursor).toBe((saved.cursor+1)%s.engine.state.initiative.length);
    expect(s.seat.appliedInfluence).toBe(paid);
    expect(s.engine.state.instances[copyMonitor.id].rotated).toBe(true);
    const context=s.engine.state.monitoredDeals!.contexts.at(-1)!;
    expect(context.source.sourceId).toBe(stored.id);
    expect(context.source.monitor.id).toBe(copyMonitor.id);
  });
 }
});
