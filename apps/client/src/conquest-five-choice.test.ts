import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {conquestSetup,captureFor,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/conquest-five-fixtures";
function sessionFor(s:ReturnType<typeof conquestSetup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("Conquest five through MatchSession",()=>{
 for(const id of ["owner:44","owner:605"])for(const answer of ["reveal","decline"])it(`${id} exposes an authorized ${answer} choice`,async()=>{const s=conquestSetup(id);if(id==="owner:44"){s.location.controllerSeat=NARN;captureFor(s);}else s.engine["promptConquestResponse"]();expect(s.engine.project(NARN).legalActions).toEqual([]);await sessionFor(s).chooseLegalAction(answer);expect(s.subject.faceDown).toBe(answer==="decline");if(id==="owner:605")expect(s.subject.convertedCardType).toBe(answer==="reveal"?"enhancement":undefined);});
});
