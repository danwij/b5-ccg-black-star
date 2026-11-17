import {expect,it} from "vitest";
import {agendaRoundSetup,runAgendaRounds,agendaRoundSettle} from "./agenda-rounds-five-fixtures";
import {put,action,owned,NARN} from "./ongoing-twenty-fixtures";
for(const restart of [false,true])it(`Seizing's permanent secondary reward survives reversal of the triggering discard restart=${restart} R2:p105:e8-e12`,()=>{
 const s=runAgendaRounds(agendaRoundSetup("owner:1316"),restart),attacker=Object.values(s.engine.state.instances).find(c=>c.definitionId==="fixture.services.seizing-attacker")!,receipt=s.engine.state.eventPlays.find(p=>p.definitionId==="fixture.services.seizing-discard")!,power=s.seat.powerBonus;
 expect(receipt).toBeDefined();expect(s.engine["markTotal"](attacker,"doom")).toBe(1);
 const counter=put(s,NARN,s.catalog.get("published.not-meant-to-be")!,"hand");action(s,`play:${counter.id}`,NARN);agendaRoundSettle(s,restart,receipt.id);
 expect(s.engine.state.eventPlays.find(p=>p.id===receipt.id)!.reversed).toBe(true);expect(s.seat.powerBonus).toBe(power);expect(s.engine["markTotal"](owned(s,attacker.id),"doom")).toBe(1);
});
