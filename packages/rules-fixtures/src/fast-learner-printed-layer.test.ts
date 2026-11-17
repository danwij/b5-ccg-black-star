import {expect,it} from "vitest";
import {effectivePrintedAbility,currentAbility} from "../../engine-kernel/src/stats";
import {agendaRoundSetup,agendaRoundSettle} from "./agenda-rounds-five-fixtures";
import {put,owned,action,pick,declare,HUMAN,NARN} from "./ongoing-twenty-fixtures";

// R2:p81:e3 multiplicative printed changes precede additive changes;
// R2:p41:e1-e6 Fast Learner permanently changes the printed ability used, capped at5.
for(const restart of [false,true])for(const cap of [false,true])it(`Chosen and Fast Learner preserve additive printed gains and cap5 via native conflicts restart=${restart} cap=${cap}`,()=>{
 const s=agendaRoundSetup("owner:233");s.seat.influenceRating=8;s.other.influenceRating=8;
 const priest=put(s,HUMAN,s.catalog.get("owner:166")!,"support"),definition=s.catalog.get("owner:166")!;
 expect(definition.printedAbilities.diplomacy).toBe(1);
 action(s,`sponsor:${s.subjectId}`);agendaRoundSettle(s,restart,s.hostId,"Brakiri");expect(s.subject.agendaRoundData?.species).toBe("Brakiri");
 const payer=put(s,HUMAN,{...s.make("learner-brakiri-sponsor"),printedRace:"Non-Aligned",species:["Brakiri"]},"innerCircle"),learner=put(s,HUMAN,s.catalog.get("owner:497")!,"hand");
 action(s,`sponsor:${learner.id}`);agendaRoundSettle(s,restart,priest.id,payer.id);expect(owned(s,learner.id).attachedTo).toBe(priest.id);
 expect(effectivePrintedAbility(owned(s,priest.id),definition,"diplomacy",s.engine.state,s.catalog)).toBe(2);
 const pause=put(s,NARN,s.make("learner-aftermath-pause","aftermath",{},[],"fixture.services.pause-aftermath"),"hand");expect(pause.zone).toBe("hand");
 const rounds=cap?4:1;
 for(let round=0;round<rounds;round++){
  for(let n=0;n<100&&s.engine.state.phase!=="action";n++){
   const pending=s.engine.snapshot().pending;if(!pending)throw Error("Missing next native round decision");
   const option=pending.options.find(o=>o.id==="decline"||o.id==="none"||o.id==="sustain:none"||o.id==="done")?.id;
   if(!option)throw Error(`Unexpected next-round decision ${pending.resume.flow}`);pick(s,option,restart);
  }
  expect(s.engine.state.phase).toBe("action");expect(owned(s,priest.id).rotated).toBe(false);
  const card=put(s,HUMAN,{...s.make(`learner-conflict-${round}`,"conflict",{},[],"conflict.dip-win-inf-1"),printedRace:null,printedCost:null},"hand"),conflict=declare(s,card.id,restart);
  action(s,`support:${priest.id}:${conflict.id}`);agendaRoundSettle(s,restart);
  s.engine.state.passMarks=[];s.engine.state.cursor=0;s.engine["promptAction"](false);
  for(let n=0;n<100&&!owned(s,learner.id).effectCounters?.[`learned:${conflict.id}:${priest.id}:${owned(s,priest.id).entryGeneration}`];n++){
   const pending=s.engine.snapshot().pending;if(!pending)throw Error("Missing conflict cleanup decision");
   if(pending.kind==="action"||pending.kind==="aftermath")pick(s,"pass",restart);
   else{const option=pending.options.find(o=>o.id==="decline")?.id;if(!option)throw Error(`Unexpected cleanup decision ${pending.resume.flow}`);pick(s,option,restart);}
  }
  expect(owned(s,learner.id).effectCounters?.[`learned:${conflict.id}:${priest.id}:${owned(s,priest.id).entryGeneration}`]).toBe(1);
  const increment=Math.min(round+1,3);expect(owned(s,priest.id).printedDelta.diplomacy).toBe(increment);
  expect(effectivePrintedAbility(owned(s,priest.id),definition,"diplomacy",s.engine.state,s.catalog)).toBe(2+increment);
  expect(definition.printedAbilities.diplomacy).toBe(1);
 }
 s.engine["removeInstance"](s.subject,"discard");expect(currentAbility(s.engine.state,owned(s,priest.id),definition,"diplomacy",s.catalog)).toBe(cap?4:2);
});
