import {describe,it,expect} from "vitest";
import {paymentsCopySetup} from "./final-payments-copy-fixtures";
import {monitoredSetup,monitoredPlay,monitoredPropose,monitoredCommand,HUMAN,NARN,serviceRestart} from "./monitored-deal-native-fixtures";
import {put,action,pick,settle} from "./ongoing-twenty-fixtures";
describe("Monitored private drafts across actual native command replay",()=>{
 for(const restart of [false,true])it(`counteroffer survives Premonition's private storage guard replay restart=${restart}`,()=>{
  const s=monitoredSetup("owner:1128",paymentsCopySetup("owner:1128"));
  monitoredPlay(s,true,restart);
  const draft=monitoredPropose(s);
  const caster=put(s,HUMAN,s.make("monitored-replay-seer","character",{psi:8},["Seeress"]),"innerCircle"),stored=put(s,HUMAN,s.catalog.get("owner:274")!,"hand");
  action(s,`sponsor:${s.subjectId}`);
  for(let n=0;n<30&&s.engine.state.continuityRuleChoice?.kind!=="premonition-store";n++){
    const pending=s.engine.snapshot().pending!;
    const option=pending.options.find(item=>item.id===caster.id)??pending.options.find(item=>item.id===HUMAN)??pending.options.find(item=>item.id==="decline")??pending.options[0];pick(s,option.id,restart);
  }
  expect(s.engine.state.continuityRuleChoice?.kind).toBe("premonition-store");
  const pending=structuredClone(s.engine.state.pending),sequence=s.engine.state.sequence,serial=s.engine.state.nextSerial;
  const terms={...structuredClone(draft.terms),clauses:draft.terms.clauses.map(clause=>({...clause,id:"private-revised-clause"}))};
  const result=monitoredCommand(s,NARN,{op:"counter",contextId:draft.contextId,terms,expectedRevision:draft.revision});expect(result.ok,JSON.stringify(result)).toBe(true);
  expect(s.engine.state.pending).toEqual(pending);expect(s.engine.state.sequence).toBe(sequence);expect(s.engine.state.nextSerial).toBe(serial);
  const revised=structuredClone(s.engine.state.monitoredDeals!.drafts[0]);
  const accept=monitoredCommand(s,HUMAN,{op:"accept",contextId:revised.contextId,revision:revised.revision,fingerprint:revised.fingerprint});
  expect(accept.ok).toBe(false);expect(s.engine.state.pending).toEqual(pending);expect(s.engine.state.monitoredDeals!.drafts[0]).toEqual(revised);
  if(restart)serviceRestart(s);
  pick(s,stored.id,restart);settle(s,restart);
  expect(s.subject.zone).toBe("support");expect(s.engine.state.instances[stored.id].attachedTo).toBe(s.subjectId);
  expect(s.engine.state.monitoredDeals!.drafts[0]).toEqual(revised);
  expect(s.engine.state.monitoredDeals!.contracts).toEqual([]);
 });
});
