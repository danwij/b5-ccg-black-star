import {expect,it} from "vitest";
import {serviceSetup,put,owned,action,pick,settle,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {serviceConflict} from "./finite-services-five-fixtures";
for(const restart of [false,true])it(`Prolonged Talks keeps caster separate from transferred and restored future beneficiary restart=${restart}`,()=>{
  const s=serviceSetup("owner:1138"),conflict=serviceConflict(s,"diplomacy");
  expect(conflict.initiatorSeat).toBe(NARN);
  action(s,`play:${s.subjectId}`);settle(s,restart,conflict.id);
  const record=s.engine.state.prolongedTalks!.find(row=>row.conflictId===conflict.id)!;
  expect(record.actor).toBe(HUMAN);expect(record.beneficiary).toBe(NARN);
  const receipt=s.engine.state.operations.find(row=>row.kind==="prolongedTalks"&&row.ruleEffectId===record.id)!;
  expect(receipt.seatId).toBe(NARN);
  s.engine["reverseBenefit"](receipt,HUMAN);
  const transfer=s.engine.state.operations.find(row=>row.prolongedTransfer?.operationId===receipt.id)!;
  expect(transfer).toBeDefined();expect(record.actor).toBe(HUMAN);expect(record.beneficiary).toBe(HUMAN);
  expect(s.engine.state.conflicts.find(row=>row.id===conflict.id)?.initiatorSeat).toBe(NARN);
  const humanCard=put(s,HUMAN,s.catalog.get("fixture.conflict.diplomacy")!,"hand"),narnCard=put(s,NARN,s.catalog.get("fixture.conflict.diplomacy")!,"hand");
  s.engine.state.turn=record.grantTurn;s.engine.state.phase="conflict";s.engine.state.substep="declare";
  for(const faction of s.engine.state.factions){faction.conflictDeclared=true;faction.extraCardConflictUsed=false;faction.extraCardConflictsUsed=0;}
  function offer(actor:string,id:string){
    s.engine.state.pending=null;s.engine.state.phase="conflict";s.engine.state.substep="declare";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(actor);s.engine["promptConflict"]();
    return !!s.engine.snapshot().pending?.options.some(option=>option.id===`declare:${id}`);
  }
  expect(offer(HUMAN,humanCard.id)).toBe(true);expect(offer(NARN,narnCard.id)).toBe(false);
  s.engine["reverseBenefit"](transfer);
  expect(record.beneficiary).toBe(NARN);expect(record.actor).toBe(HUMAN);expect(receipt.reversed).toBe(false);
  expect(offer(HUMAN,humanCard.id)).toBe(false);expect(offer(NARN,narnCard.id)).toBe(true);
  pick(s,`declare:${narnCard.id}`,restart);
  expect(s.engine.state.conflicts.some(row=>row.cardInstanceId===narnCard.id)).toBe(true);
  expect(s.engine.state.factions.find(faction=>faction.seatId===NARN)?.extraCardConflictsUsed).toBe(1);
  expect(owned(s,humanCard.id).zone).toBe("hand");
});
