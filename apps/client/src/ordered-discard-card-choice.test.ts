import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {orderedCardSetup,activateOrdered,HUMAN,NARN,must,injectCard,factionOf} from "../../../packages/rules-fixtures/src/ordered-discard-card-fixtures";

describe("ordered discard cards through MatchSession",()=>{
  it("plays Lhim/Dram's ordinary event target through the public semantic choice",async()=>{
    const s=orderedCardSetup("owner:799");s.engine["moveZone"](s.top,"deck");
    injectCard(s.engine,NARN,[...s.catalog.values()].find(d=>d.behaviorRefsByRuleset["published-original-v1"]==="event.taree")!,"discard");
    must(activateOrdered(s));const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;
    session.observation=s.engine.project(HUMAN);
    session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};
    expect(session.observation.pending!.decision!.options.some(o=>o.id===s.host.id)).toBe(true);
    expect(s.engine.project(NARN).legalActions).toEqual([]);expect(JSON.stringify(session.observation)).not.toContain("discardEventPlay");
    await session.chooseLegalAction(s.host.id);
    expect(factionOf(s.engine,HUMAN).appliedInfluence).toBe(5);expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
  });
});
