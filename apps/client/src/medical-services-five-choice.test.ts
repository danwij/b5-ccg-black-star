import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {medicalRefs,setup,HUMAN,must} from "../../../packages/rules-fixtures/src/medical-services-five-fixtures";
function client(s:ReturnType<typeof setup>){const c=new MatchSession();c.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;c.observation=s.engine.project(HUMAN);c["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));c.observation=s.engine.project(HUMAN);};return c;}
describe("Medical services through MatchSession",()=>{
 for(const id of Object.keys(medicalRefs))it(`${id} uses normal targets and explicit damage-token confirmation`,async()=>{const s=setup(id);s.engine["promptAction"](false);const c=client(s);await c.chooseLegalAction(`${id==="owner:152"?"play":"activate"}:${s.subject.id}`);if(s.engine.state.pending?.resume.flow==="target")await c.chooseLegalAction(s.fleet.id);
 for(let n=0;n<10 && s.engine.state.pending?.resume.flow==="medical-service";n++){const stage=s.engine.state.pending.resume.stage;if(stage==="target")await c.chooseLegalAction(id==="owner:624"?s.receiver.id:id==="owner:781"?`${s.target.id}|severe2`:s.target.id);else if(stage==="donor")await c.chooseLegalAction(s.donors[0].id);else{const tokens=id==="owner:524"?[`${s.fleet.id}#1`,`${s.fleet.id}#2`,`${s.fleet2.id}#1`,`${s.fleet2.id}#2`]:[`${s.target.id}#1`,`${s.target.id}#2`];for(const token of tokens)await c.chooseLegalAction(`local:selection:toggle:${token}`);expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);await c.chooseLegalAction("local:selection:confirm");}}
 if(id==="owner:152"){expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");expect(s.fleet.neutralized).toBe(false);}else expect(s.engine.state.instances[s.subject.id].rotated).toBe(id!=="owner:995");
 });
});
