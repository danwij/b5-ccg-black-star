import {expect,it} from "vitest";
import {threeSetup} from "./tactics-three-fixtures";
import {put,action,settle,pick,HUMAN,NARN,chooseAction} from "./ongoing-twenty-fixtures";

for(const restart of [false,true]){
  it(`You Three Are One loses a neutralized member permanently despite revival (restart=${restart})`,()=>{
    const s=threeSetup();
    const first=put(s,HUMAN,s.make("three-boundary-first","character",{diplomacy:4}));
    const second=put(s,HUMAN,s.make("three-boundary-second","character",{diplomacy:2}));
    const third=put(s,HUMAN,s.make("three-boundary-third","character",{diplomacy:4}));
    const doctor=put(s,HUMAN,s.make("three-boundary-doctor","character",{diplomacy:4},[],"character.dr-sarah-chambers"));
    action(s,`play:${s.subjectId}`);pick(s,[first.id,second.id,third.id],restart);settle(s,restart);
    const grant=s.engine.state.tacticsThree!.at(-1)!;
    const event=put(s,NARN,s.make("three-boundary-hit","event",{},[],"event.damage-2"),"hand");
    action(s,`play:${event.id}`,NARN);settle(s,restart,first.id,second.id,"2");
    expect(s.engine.state.instances[second.id].neutralized).toBe(true);
    expect(s.engine.state.instances[second.id].severeDamage).toBe(0);
    action(s,`activate:${doctor.id}`);settle(s,restart,"unneutralize",second.id);
    expect(s.engine.state.instances[second.id].neutralized).toBe(false);
    expect(s.engine["tacticsThreeMembers"](grant).map(c=>c.id)).not.toContain(second.id);
    const next=put(s,NARN,s.make("three-boundary-second-hit","event",{},[],"event.damage-1"),"hand");
    action(s,`play:${next.id}`,NARN);
    for(let n=0;n<20;n++){
      const p=s.engine.snapshot().pending;if(!p||p.kind==="action")break;
      if(p.resume.flow==="continuity-rule-choice")expect(p.options.map(o=>o.id)).not.toContain(second.id);
      pick(s,p.options.some(o=>o.id===first.id)?first.id:p.options.find(o=>o.id==="keep"||o.id==="decline")?.id??p.options[0].id,restart);
    }
    expect(s.engine.state.instances[first.id].normalDamage).toBe(1);
  });
  it(`You Three Are One reverses the grant through a native reversal event (restart=${restart})`,()=>{
    const s=threeSetup();
    const chars=[0,1,2].map(n=>put(s,HUMAN,s.make(`three-reversal-${n}`,"character",{diplomacy:4})));
    action(s,`play:${s.subjectId}`);pick(s,chars.map(c=>c.id),restart);settle(s,restart);
    const reversal=put(s,NARN,s.make("three-reverse","event",{},[],"event.not-meant-to-be"),"hand");
    action(s,`play:${reversal.id}`,NARN);settle(s,restart);
    expect(s.engine.state.tacticsThree!.at(-1)!.canceled).toBe(true);
  });
  it(`You Three Are One rejects fewer than three targets without payment (restart=${restart})`,()=>{
    const s=threeSetup(),before=s.seat.appliedInfluence;
    for(const card of Object.values(s.engine.state.instances))if(card.controllerSeat===HUMAN&&["support","innerCircle"].includes(card.zone))s.engine["moveZone"](card,"removed");
    put(s,HUMAN,s.make("three-only-first","character",{diplomacy:4}));
    put(s,HUMAN,s.make("three-only-second","character",{diplomacy:4}));
    expect(chooseAction(s.engine,HUMAN,`play:${s.subjectId}`).ok).toBe(false);
    expect(s.seat.appliedInfluence).toBe(before);
    expect(s.subject.zone).toBe("hand");
  });
}
