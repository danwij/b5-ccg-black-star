import {benefitSetup,aftermathWindow,startAftermath,select as selectBenefit,must,injectCard,snapshot as benefitSnapshot,HUMAN} from "./conflict-benefit-choices-five-fixtures";
import {it,expect} from "vitest";
import {
  remainingTacticsSetup,runRemainingFateBoundaries,runRemainingWorldWin,
  runRemainingExpendableCosts,runRemainingJoinReceipt,runRemainingJoin
} from "./remaining-tactics-fixtures";
for(const restart of [false,true]){
  it(`Come Join Us: native current leader-gap agenda power is copied (${restart})`,()=>{
    const s=remainingTacticsSetup("owner:249");
    const agenda=[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="agenda.strength-in-adversity")!;
    runRemainingJoin(s,restart,agenda);
  });
  it(`Fate Awaits: complete forced quantity, payer scope, expiry and source generation (${restart})`,()=>runRemainingFateBoundaries(remainingTacticsSetup("owner:499"),restart));
  it(`A World Gone Mad: native initiated win satisfies the next-turn duty (${restart})`,()=>runRemainingWorldWin(remainingTacticsSetup("owner:22"),restart));
  it(`You Are Expendable: sponsored entry survives native additional discard costs (${restart})`,()=>runRemainingExpendableCosts(remainingTacticsSetup("owner:1712"),restart));
  it(`Come Join Us: acquired agenda mark has exact reversible provenance (${restart})`,()=>runRemainingJoinReceipt(remainingTacticsSetup("owner:249"),restart));
}

for(const restart of [false,true])for(const base of [1,2]){
  it(`Fate Awaits replaces Rise to Power base ${base} with ${base*2} actual purges (${restart})`,()=>{
    const s=benefitSetup("owner:1254");
    const fate=s.catalog.get("owner:499")!;
    s.catalog.set(fate.id,{...fate,behaviorRefsByRuleset:{"published-original-v1":"enhancement.fate-awaits"}});
    injectCard(s.engine,HUMAN,s.catalog.get(fate.id)!,"support");
    const hostId=s.host.id,riseId=s.subject.id,before=s.seat.influenceRating;
    s.host.marks.destiny=4;
    const {person}=aftermathWindow(s);
    must(startAftermath(s));
    if(s.engine.state.pending?.resume.stage==="payer"){
      if(restart)s.engine=benefitSnapshot(s);
      must(selectBenefit(s,[person.id]));
    }
    if(restart)s.engine=benefitSnapshot(s);
    must(selectBenefit(s,[String(base)]));
    const host=s.engine.state.instances[hostId],rise=s.engine.state.instances[riseId];
    expect(host.marks.destiny??0).toBe(4-base*2);
    expect(host.marks.doom).toBe(1);
    expect(rise.aftermathInfluenceAmount).toBe(base*2);
    expect(s.engine.state.factions.find(f=>f.seatId===HUMAN)!.influenceRating).toBe(before+base*2);
    expect(host.rotated).toBe(true);
    expect(s.engine.state.instances[person.id].rotated).toBe(true);
  });
}
