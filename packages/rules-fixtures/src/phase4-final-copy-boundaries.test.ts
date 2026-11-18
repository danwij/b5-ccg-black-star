import {it,expect} from "vitest";
import {nativeCoincidenceContact} from "./final-payments-copy-fixtures";
import {put,action,settle,owned,HUMAN,NARN} from "./ongoing-twenty-fixtures";

for(const restart of [false,true])it(`Coincidence preserves original application and pays a new Zathra's event tax exactly once restart=${restart}`,()=>{
 const s=nativeCoincidenceContact(restart);
 // Both intervening actions belong to Narn, keeping the donor inside Human's
 // actual since-last-action window while changing the current entry tax.
 const donor=put(s,NARN,s.catalog.get("owner:274")!,"hand");action(s,`play:${donor.id}`,NARN);settle(s,restart,s.other.ambassadorInstanceId!);
 const original=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===donor.id)!;
 expect(original.influencePaid).toBe(1);
 const tax=put(s,NARN,s.catalog.get("owner:1724")!);action(s,`activate:${tax.id}`,NARN);settle(s,restart);
 expect(owned(s,tax.id).rotated).toBe(true);
 const incoming=put(s,HUMAN,s.catalog.get("owner:240")!,"hand"),target=put(s,HUMAN,s.make("taxed-copy-new-target")),paid=s.seat.appliedInfluence;
 action(s,`play:${incoming.id}`);settle(s,restart,original.id,target.id);
 expect(owned(s,incoming.id).zone).toBe("discard");expect(s.seat.appliedInfluence-paid).toBe(5);
 expect(s.engine["markTotal"](owned(s,target.id),"vorlon")).toBe(1);
 const copied=s.engine.state.eventPlays.find(p=>p.sourceInstanceId===incoming.id)!;
 expect(copied.influencePaid).toBe(5);expect(original.influencePaid).toBe(1);
});
