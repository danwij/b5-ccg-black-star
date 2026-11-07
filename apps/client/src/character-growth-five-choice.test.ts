import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {growthSetup,offerDaniels,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/character-growth-five-fixtures";
function sessionFor(s:ReturnType<typeof growthSetup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("Character growth five through MatchSession",()=>{
 for(const answer of ["accept","decline"])it(`Daniels exposes an explicit ${answer} choice`,async()=>{const s=growthSetup();offerDaniels(s);expect(s.engine.project(NARN).legalActions).toEqual([]);await sessionFor(s).chooseLegalAction(answer);expect(s.conflict.strengthAdjustments?.length??0).toBe(answer==="accept"?1:0);expect(s.subject.rotated).toBe(false);});
});
