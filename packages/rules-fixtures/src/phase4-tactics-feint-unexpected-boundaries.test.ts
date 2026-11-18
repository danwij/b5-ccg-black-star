import {expect,it} from "vitest";
import {feintSetup} from "./tactics-feint-fixtures";
import {unexpectedSetup} from "./tactics-unexpected-fixtures";
import {put,declare,action,settle,HUMAN,NARN,chooseAction,pick} from "./ongoing-twenty-fixtures";
import {getBehavior} from "@b5/card-behaviors";
import {serviceChoice} from "./finite-services-five-fixtures";

for(const restart of [false,true]){
  it(`Feint preserves a revealed conflict's first-action-only restriction (restart=${restart})`,()=>{
    const s=feintSetup();
    const source=put(s,HUMAN,s.make("feint-boundary-original","conflict",{},[],"conflict.diplomacy"),"hand");
    const c=declare(s,source.id,restart);
    const other=put(s,HUMAN,s.make("feint-boundary-other","conflict",{},[],"conflict.military"),"hand");
    declare(s,other.id,restart);
    const restricted=put(s,HUMAN,s.make("feint-boundary-restricted","conflict",{},[],"conflict.taking-credit"),"hand");
    const definition=Array.from(s.catalog.values()).find(d=>getBehavior(d.behaviorRefsByRuleset["published-original-v1"])?.character?.initiateHandConflictExtra)!;
    put(s,HUMAN,definition,"innerCircle");
    action(s,`play:${s.subjectId}`);settle(s,restart,c.id,restricted.id);
    expect(s.engine["actionChanceOrdinal"](HUMAN)).toBeGreaterThan(0);
    expect(s.engine["feintSheridans"](HUMAN)).toEqual([]);
    expect(s.engine["immediateDeclarationOptions"](HUMAN,0,undefined,true,new Set([`declare:${restricted.id}`]))).toEqual([]);
    expect(s.engine.state.feintDuties!.at(-1)!.cardId).toBe(restricted.id);
    expect(s.engine.state.instances[restricted.id].zone).toBe("hand");
  });
  it(`Unexpected Activity rejects self targeting before payment (restart=${restart})`,()=>{
    const s=unexpectedSetup(),paid=s.seat.appliedInfluence;
    action(s,`play:${s.subjectId}`);
    const pending=s.engine.snapshot().pending;
    if(pending&&pending.resume.flow==="target"){
      expect(pending.options.map(o=>o.id)).not.toContain(HUMAN);
      expect(serviceChoice(s,HUMAN,restart).ok).toBe(false);
      expect(s.seat.appliedInfluence).toBe(paid);
      expect(s.subject.zone).toBe("hand");
    }else{
      expect(s.engine.state.unexpectedActivities!.at(-1)!.target).toBe(NARN);
      expect(s.engine.state.unexpectedActivities!.some(g=>g.target===HUMAN)).toBe(false);
    }
  });
}
