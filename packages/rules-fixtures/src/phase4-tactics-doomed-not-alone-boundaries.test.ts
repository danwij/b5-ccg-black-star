import {expect,it} from "vitest";
import {doomedSetup,prepareDoomed} from "./tactics-doomed-fixtures";
import {notAloneSetup} from "./tactics-not-alone-fixtures";
import {put,action,settle,HUMAN,NARN,chooseAction,declare} from "./ongoing-twenty-fixtures";

for(const restart of [false,true]){
  it(`Doomed Expedition has identical public admission for a different hidden hand entry (restart=${restart})`,()=>{
    const s=doomedSetup(),{card}=prepareDoomed(s,restart);
    const before=s.engine.snapshot(),view=s.engine.project(HUMAN);
    const offered=s.engine["actionOptions"](HUMAN,false).filter(o=>o.id===`play:${s.subjectId}`);
    expect(offered).toHaveLength(1);
    action(s,`play:${s.subjectId}`);settle(s,restart,NARN,s.other.ambassadorInstanceId!);
    expect(s.engine.state.instances[card.id].zone).toBe("discard");
    s.engine.restore(before);
    const replacement=s.engine.state.instances[card.id];
    replacement.entryGeneration++;replacement.secretKey="a-new-private-hand-entry";
    expect(s.engine.project(HUMAN)).toEqual(view);
    expect(s.engine["actionOptions"](HUMAN,false).filter(o=>o.id===`play:${s.subjectId}`)).toEqual(offered);
    action(s,`play:${s.subjectId}`);settle(s,restart,NARN,s.other.ambassadorInstanceId!);
    expect(s.engine.state.instances[card.id].zone).toBe("hand");
    expect(s.engine.state.doomedReturns).toHaveLength(1);
    expect(s.engine.state.operations.some(o=>o.kind==="handDiscard"&&o.targetInstanceId===card.id)).toBe(false);
  });
  it(`Doomed Expedition ignores ordinary draws as the qualifying action (restart=${restart})`,()=>{
    const s=doomedSetup();
    const draw=put(s,NARN,s.make("doomed-draw","event",{},[],"event.with-us-or-against-us"),"hand");
    action(s,`play:${draw.id}`,NARN);settle(s,restart,"draw");
    const paid=s.seat.appliedInfluence;
    expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
    expect(s.seat.appliedInfluence).toBe(paid);
    expect(s.subject.zone).toBe("hand");
  });
  it(`Not Alone rejects a single legal target without paying or rotating (restart=${restart})`,()=>{
    const s=notAloneSetup();
    const attacker=put(s,HUMAN,s.make("not-alone-one-attacker","character",{diplomacy:5}));
    const target=put(s,NARN,s.make("not-alone-only-target","character",{diplomacy:4}));
    const cf=put(s,HUMAN,s.make("not-alone-only-conflict","conflict",{},[],"conflict.diplomacy"),"hand");
    const c=declare(s,cf.id,restart);action(s,`oppose:${target.id}:${c.id}`,NARN);settle(s,restart);
    const paid=s.seat.appliedInfluence;
    expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
    expect(s.seat.appliedInfluence).toBe(paid);
    expect(s.engine.state.instances[attacker.id].rotated).toBe(false);
    expect(s.engine.state.attackHistory??[]).toHaveLength(0);
  });
}
