import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {obligationSetup,offerEnrage,offerDuty,stat,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/obligation-five-fixtures";
function sessionFor(s:ReturnType<typeof obligationSetup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("Obligation five through MatchSession",()=>{
 for(const answer of ["pay","zero"])it(`Enrage exposes the ${answer} alternative`,async()=>{const s=obligationSetup(),before=stat(s);offerEnrage(s);expect(s.engine.project(NARN).legalActions).toEqual([]);await sessionFor(s).chooseLegalAction(answer);expect(stat(s)).toBe(answer==="zero"?0:before);expect(s.seat.appliedInfluence).toBe(answer==="pay"?1:0);});
 it("Stagnation exposes a payable normal action",async()=>{const s=obligationSetup("owner:1390");offerDuty(s);await sessionFor(s).chooseLegalAction(`action-duty:${s.subject.id}:${s.subject.entryGeneration}`);expect(s.seat.appliedInfluence).toBe(1);expect(s.subject.actionDutyPaid?.[HUMAN]).toBe(s.engine.state.turn);});
});
