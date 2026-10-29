import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {casualtyAftermathRefs,setup,window,attackForRenown,HUMAN,must} from "../../../packages/rules-fixtures/src/casualty-aftermaths-five-fixtures";
function client(s:ReturnType<typeof setup>){const c=new MatchSession();c.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;c.observation=s.engine.project(HUMAN);c["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected a semantic command");must(s.engine.apply(HUMAN,m.command));c.observation=s.engine.project(HUMAN);};return c;}
describe("Casualty aftermaths through MatchSession",()=>{
 for(const id of Object.keys(casualtyAftermathRefs))it(`${id} preserves targets, optional sacrifices and exact mark-holder choices`,async()=>{const s=setup(id);if(id==="owner:1229")attackForRenown(s);window(s);const c=client(s);await c.chooseLegalAction(`aftermath:${s.subject.id}`);if(s.engine.state.pending?.resume.flow==="aftermath-target")await c.chooseLegalAction(id==="owner:1187"?`seat:${s.other.seatId}`:id==="owner:1057"?s.host.id:s.ambassador.id);
 if(s.engine.state.pending?.resume.flow==="casualty-aftermath"){if(id==="owner:621")await c.chooseLegalAction(s.hunter.id);else{await c.chooseLegalAction(`local:selection:toggle:${s.victim.id}`);await c.chooseLegalAction("local:selection:confirm");if(s.engine.state.pending?.resume.stage==="marks"){await c.chooseLegalAction(`local:selection:toggle:${s.ambassador.id}#1`);await c.chooseLegalAction("local:selection:confirm");}}}
 for(let n=0;n<15 && s.engine.state.pending?.resume.flow==="discard-command-order";n++)await c.chooseLegalAction(s.engine.state.pending.options[0].id);expect(s.engine.state.instances[s.subject.id].zone).toBe(["owner:1187","owner:1229"].includes(id)?"support":"discard");if(id==="owner:872")expect(s.engine.state.instances[s.victim.id].zone).toBe("discard");
 });
});
