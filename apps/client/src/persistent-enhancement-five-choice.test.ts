import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {policyEnhancementSetup as setup,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/persistent-enhancement-five-fixtures";
function sessionFor(s:ReturnType<typeof setup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("Persistent enhancement five through MatchSession",()=>{
 for(const answer of ["pay","discard"])it(`Vital Interests exposes a real ${answer} decision`,async()=>{const s=setup("owner:1627");s.engine.state.phase="draw";s.engine.state.cursor=0;s.engine["promptEnhancementUpkeep"]();expect(s.engine.project(NARN).legalActions).toEqual([]);await sessionFor(s).chooseLegalAction(answer);expect(s.subject.zone).toBe(answer==="pay"?"support":"discard");expect(s.seat.appliedInfluence).toBe(answer==="pay"?5:0);});
});
