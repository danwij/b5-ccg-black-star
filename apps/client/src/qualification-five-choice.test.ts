import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {qualificationSetup,beginRedirect,endReadyQualification,diplomacy,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/qualification-five-fixtures";
function sessionFor(s:ReturnType<typeof qualificationSetup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("Qualification five through MatchSession",()=>{
 for(const answer of ["pay","blank"])it(`Dissent exposes a real ${answer} alternative`,async()=>{const s=qualificationSetup("owner:385");endReadyQualification(s);expect(s.engine.project(NARN).legalActions).toEqual([]);await sessionFor(s).chooseLegalAction(answer);expect(s.engine["hostTextBlanked"](s.agenda)).toBe(answer==="blank");});
 for(const id of ["owner:983","owner:1179"])it(`${id} exposes the intended character redirect`,async()=>{const s=qualificationSetup(id),before=diplomacy(s);beginRedirect(s);expect(s.engine.project(NARN).legalActions).toEqual([]);await sessionFor(s).chooseLegalAction(s.receiver.id);expect(diplomacy(s)).toBe(before+1);expect(s.aftermath.attachedTo).toBe(s.receiver.id);expect(s.host.printedDelta.diplomacy??0).toBe(0);});
});
