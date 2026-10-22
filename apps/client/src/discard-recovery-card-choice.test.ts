import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {recoverySetup,useRecovery,HUMAN,NARN,must,injectCard} from "../../../packages/rules-fixtures/src/discard-recovery-card-fixtures";
import {catalogMap} from "@b5/card-catalog";

function sessionFor(s:ReturnType<typeof recoverySetup>) {
  const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;
  session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};return session;
}
describe("discard recovery through the public MatchSession",()=>{
  it("chooses Shai's mark without exposing authority data",async()=>{
    const s=recoverySetup("owner:1344");s.subject.marks.strife=1;must(useRecovery(s));const session=sessionFor(s);
    expect(s.engine.project(NARN).legalActions).toEqual([]);expect(JSON.stringify(session.observation)).not.toContain("sourceGeneration");
    await session.chooseLegalAction(`${s.subject.id}|strife`);expect(s.subject.marks.strife).toBe(0);expect(s.target.zone).toBe("hand");expect(s.engine.project(NARN).hand.some(card=>card.viewRef===s.target.id)).toBe(false);
  });
  it("privately selects five hand cards, confirms, and then orders their discard",async()=>{
    const s=recoverySetup("owner:941"),cards=Array.from({length:5},()=>injectCard(s.engine,HUMAN,catalogMap().get("fixture.event.gain-one")!,"hand"));must(useRecovery(s,"grow"));const session=sessionFor(s),version=s.engine.state.version;
    expect(s.engine.project(NARN).pending?.decision?.options ?? []).toEqual([]);
    for(const card of cards)await session.chooseLegalAction(`local:selection:toggle:${card.id}`);
    expect(s.engine.state.version).toBe(version);expect(s.subject.rotated).toBe(false);
    await session.chooseLegalAction("local:selection:confirm");expect(s.engine.state.pending?.resume.flow).toBe("discard-command-order");
    while(s.engine.state.pending?.resume.flow==="discard-command-order")await session.chooseLegalAction(s.engine.state.pending.options[0].id);
    expect(s.engine.state.instances[s.subject.id].printedDelta.military).toBe(1);
  });
});
