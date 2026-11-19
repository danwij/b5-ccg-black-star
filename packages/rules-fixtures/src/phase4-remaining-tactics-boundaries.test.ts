import {it,expect} from "vitest";
import {put,pick,HUMAN,NARN} from "./ongoing-twenty-fixtures";
import {remainingTacticsSetup,runRemainingHidden,runRemainingCaptain} from "./remaining-tactics-fixtures";

it("refreshes Hidden Agent eligibility when its text, watch target, or ambassador changes", () => {
  const { engine, seat, other, subject } = remainingTacticsSetup("owner:633");
  subject.zone = "support";
  subject.faceDown = false;
  subject.attachedTo = seat.ambassadorInstanceId;
  subject.hiddenAgentTarget = NARN;
  const sources = (actor: string) => engine["hiddenAgentSources"](actor).map(card => card.id);
  expect(sources(HUMAN)).toEqual([subject.id]);
  expect(sources(NARN)).toEqual([]);
  subject.suppressed = true;
  expect(sources(HUMAN)).toEqual([]);
  subject.suppressed = false;
  other.eliminated = true;
  expect(sources(HUMAN)).toEqual([]);
  other.eliminated = false;
  expect(sources(HUMAN)).toEqual([subject.id]);
  subject.controllerSeat = NARN;
  subject.hiddenAgentTarget = HUMAN;
  expect(sources(NARN)).toEqual([]);
  subject.attachedTo = other.ambassadorInstanceId;
  expect(sources(NARN)).toEqual([subject.id]);
});

for(const restart of [false,true]){
  it(`Ordinary Conflict Round can reenter without creating an Agent schedule (${restart})`,()=>{
    const s=remainingTacticsSetup("owner:633");
    const card=put(s,HUMAN,{...s.make("ordinary-agent-regression","conflict",{},[],"conflict.diplomacy"),printedCost:null,printedRace:null},"hand");
    for(let round=0;round<2;round++){
      s.engine.state.phase="conflict";s.engine.state.pending=null;s.engine.state.cursor=0;
      for(const f of s.engine.state.factions)f.conflictDeclared=false;
      s.engine["promptConflict"]();
      expect(s.engine.state.hiddenAgentSchedule).toBeUndefined();
      expect(s.engine.snapshot().pending?.options.some(o=>o.id===`declare:${card.id}`)).toBe(true);
      if(round===0){pick(s,"decline",restart);}
    }
    pick(s,`declare:${card.id}`,restart);
    expect(s.engine.state.conflicts.some(c=>c.cardInstanceId===card.id)).toBe(true);
  });
  it(`Hidden Agent: native reverse initiative inspection (restart=${restart})`,()=>runRemainingHidden(remainingTacticsSetup("owner:633"),restart,undefined,true));
  it(`Hidden Agent: native three-seat cycle permits decline and unblocks (restart=${restart})`,()=>runRemainingHidden(remainingTacticsSetup("owner:633"),restart,undefined,false,true));
  it(`Captain Sheridan: blanking suspends deck-search permission (restart=${restart})`,()=>runRemainingCaptain(remainingTacticsSetup("owner:199"),restart,undefined,true));
}
