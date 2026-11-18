import {expect,it} from "vitest";
import {recurringSetup} from "./recurring-five-fixtures";
import {put,pick,HUMAN,NARN,serviceRestart} from "./ongoing-twenty-fixtures";
import {serviceChoice} from "./finite-services-five-fixtures";

type Setup=ReturnType<typeof recurringSetup>;
function targetMenu(s:Setup,restart=false){
 // Two ordinary real discard conflicts keep a native mandatory choice open even when the subject target is ineligible.
 put(s,NARN,s.catalog.get("owner:3")!,"discard");put(s,NARN,s.catalog.get("owner:79")!,"discard");
 s.engine.state.phase="conflict";s.engine.state.pending=null;s.engine.state.cursor=0;s.engine.state.factions.forEach(f=>f.conflictDeclared=false);s.engine["promptConflict"]();pick(s,`declare:${s.subjectId}`,restart);
 const pending=s.engine.snapshot().pending;expect(pending?.resume.flow).toBe("time-jump-target");expect(pending?.visibility).toBe("chooser");
}
for(const restart of [false,true])for(const restriction of ["incantation","pressure","skip","neutralized"] as const)it(`Time Jump respects native ${restriction} on the sole Corporate initiator restart=${restart}`,()=>{
 const s=recurringSetup("owner:1537"),corporate=put(s,HUMAN,s.catalog.get("owner:670")!),target=put(s,NARN,s.catalog.get("owner:1213")!,"discard");corporate.rotated=true;
 if(restriction==="incantation"||restriction==="pressure"){const lock=put(s,HUMAN,s.catalog.get(restriction==="incantation"?"owner:435":"owner:1603")!);lock.attachedTo=corporate.id;}
 if(restriction==="skip")corporate.readySkips=[{id:"historical-next-ready-skip",turn:s.engine.state.turn+1,generation:corporate.entryGeneration}];
 if(restriction==="neutralized"){corporate.neutralized=true;corporate.neutralizedAtTurn=s.engine.state.turn;}
 if(restart)serviceRestart(s);const before=s.engine.snapshot();expect(s.engine["timeJumpForecast"](HUMAN,s.engine.state.instances[target.id])).toBe(false);expect(s.engine.snapshot()).toEqual(before);
 targetMenu(s,restart);expect(s.engine.state.pending!.options.some(o=>o.id===target.id)).toBe(false);expect(serviceChoice(s,target.id,restart).ok).toBe(false);
});
for(const restart of [false,true])for(const funds of [5,6])it(`Time Jump pays only the needed Hunted ready cost before the target's Full Mobilization requirements funds=${funds} restart=${restart}`,()=>{
 const s=recurringSetup("owner:1537");put(s,HUMAN,s.catalog.get("owner:558")!,"agenda");s.seat.unrest=2;s.seat.influenceRating=funds;s.seat.appliedInfluence=0;
 const unrelated=put(s,HUMAN,s.catalog.get("owner:1447")!),corporate=put(s,HUMAN,s.catalog.get("owner:670")!),target=put(s,NARN,s.catalog.get("owner:1213")!,"discard");
 for(const host of [unrelated,corporate]){host.rotated=true;const hunted=put(s,NARN,s.catalog.get("owner:664")!);hunted.attachedTo=host.id;}
 if(restart)serviceRestart(s);const before=s.engine.snapshot();expect(s.engine["timeJumpForecast"](HUMAN,s.engine.state.instances[target.id])).toBe(funds===6);expect(s.engine.snapshot()).toEqual(before);
 targetMenu(s,restart);expect(s.engine.state.pending!.options.some(o=>o.id===target.id)).toBe(funds===6);if(funds===6){pick(s,target.id,restart);expect(s.engine.state.conflicts.some(c=>c.cardInstanceId===s.subjectId&&c.targetCardId===target.id)).toBe(true);}else expect(serviceChoice(s,target.id,restart).ok).toBe(false);
});
for(const restart of [false,true])it(`Time Jump does not refresh applied influence for a faction's skipped Ready restart=${restart}`,()=>{
 const s=recurringSetup("owner:1537");put(s,HUMAN,s.catalog.get("owner:558")!,"agenda");s.seat.unrest=2;s.seat.influenceRating=6;s.seat.appliedInfluence=4;s.seat.reactionReadySkips=[s.engine.state.turn+1];const target=put(s,NARN,s.catalog.get("owner:79")!,"discard");
 if(restart)serviceRestart(s);const before=s.engine.snapshot();expect(s.engine["timeJumpForecast"](HUMAN,s.engine.state.instances[target.id])).toBe(false);expect(s.engine.snapshot()).toEqual(before);
});
for(const restart of [false,true])it(`Time Jump admits Den'sha from a real private Ranger One hand and conceals its candidate list restart=${restart}`,()=>{
 const s=recurringSetup("owner:1537"),target=put(s,NARN,s.catalog.get("owner:350")!,"discard"),ranger=put(s,HUMAN,s.catalog.get("owner:456")!),hidden=put(s,HUMAN,s.catalog.get("owner:1")!,"hand");s.host.marks.vorlon=3;s.engine.state.sheridanSucceededSinclair=true;ranger.rotated=true;
 // Preserve identical hand size, entry IDs and public state while swapping only an unknown physical hand printing.
 put(s,NARN,s.catalog.get("owner:3")!,"discard");put(s,NARN,s.catalog.get("owner:79")!,"discard");const before=s.engine.snapshot();
 const open=()=>{s.engine.state.phase="conflict";s.engine.state.pending=null;s.engine.state.cursor=0;s.engine.state.factions.forEach(f=>f.conflictDeclared=false);s.engine["promptConflict"]();pick(s,`declare:${s.subjectId}`,restart);const pending=s.engine.snapshot().pending;expect(pending?.resume.flow).toBe("time-jump-target");};
 open();expect(s.engine.state.pending!.options.some(o=>o.id===target.id)).toBe(false);const opponent=s.engine.project(NARN),spectator=s.engine.project("spectator");
 s.engine.restore(before);s.engine.state.instances[hidden.id].definitionId="owner:456";if(restart)serviceRestart(s);expect(s.engine["timeJumpForecast"](HUMAN,s.engine.state.instances[target.id])).toBe(true);open();
 expect(s.engine.state.pending!.options.some(o=>o.id===target.id)).toBe(true);expect(s.engine.project(NARN)).toEqual(opponent);expect(s.engine.project("spectator")).toEqual(spectator);expect(s.engine.project(NARN).pending?.decision).toBeNull();pick(s,target.id,restart);expect(s.engine.state.conflicts.some(c=>c.cardInstanceId===s.subjectId&&c.targetCardId===target.id)).toBe(true);
});
