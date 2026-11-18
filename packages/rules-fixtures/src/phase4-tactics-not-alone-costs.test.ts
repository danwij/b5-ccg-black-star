import {expect,it} from "vitest";
import {notAloneSetup} from "./tactics-not-alone-fixtures";
import {put,declare,action,settle,HUMAN,NARN,chooseAction} from "./ongoing-twenty-fixtures";
for(const restart of [false,true]){
  it(`Not Alone reserves both distinct-conflict participation fees (restart=${restart})`,()=>{
    const s=notAloneSetup();
    const attacker=put(s,HUMAN,s.make("not-alone-fee-attacker","character",{diplomacy:30}));
    const first=put(s,NARN,s.make("not-alone-fee-first","character",{diplomacy:12}));
    const second=put(s,NARN,s.make("not-alone-fee-second","character",{diplomacy:14}));
    const one=put(s,HUMAN,s.make("not-alone-fee-one","conflict",{},[],"conflict.diplomacy"),"hand"),c1=declare(s,one.id,restart);
    const two=put(s,HUMAN,s.make("not-alone-fee-two","conflict",{},[],"conflict.diplomacy"),"hand"),c2=declare(s,two.id,restart);
    action(s,`oppose:${first.id}:${c1.id}`,NARN);settle(s,restart);
    action(s,`oppose:${second.id}:${c2.id}`,NARN);settle(s,restart);
    const tax=put(s,HUMAN,s.make("not-alone-irrelevant","enhancement",{},[],"enhancement.irrelevant"));
    tax.enhancedFactionSeat=HUMAN;s.engine.state.vorlonInfluence=100;
    s.seat.influenceRating=9;s.seat.appliedInfluence=0;
    expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
    expect(s.seat.appliedInfluence).toBe(0);
    expect(s.engine.state.instances[attacker.id].rotated).toBe(false);
    expect(s.subject.zone).toBe("hand");
    s.seat.influenceRating=10;
    action(s,`play:${s.subjectId}`);settle(s,restart,attacker.id,`${c1.id}|${first.id}`,`${c2.id}|${second.id}`);
    expect(s.seat.appliedInfluence).toBe(10);
    expect(s.engine.state.instances[attacker.id].zone).toBe("discard");
    expect(s.engine.state.operations.filter(o=>o.kind==="effectTextApplication"&&o.amount===3).reduce((sum,o)=>sum+o.amount,0)).toBe(6);
  });
}
