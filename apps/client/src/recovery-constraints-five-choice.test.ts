import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {setup,refs,HUMAN,NARN,must,conflictFor,factionOf} from "../../../packages/rules-fixtures/src/recovery-constraints-five-fixtures";
import {currentAbility} from "@b5/engine-kernel";
function client(s:ReturnType<typeof setup>,actor:string){const c=new MatchSession();c.lobby={matchId:s.e.state.matchId} as NonNullable<MatchSession["lobby"]>;c.observation=s.e.project(actor);c["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.e.apply(actor,m.command));c.observation=s.e.project(actor);};return c;}
describe("recovery constraint client choices",()=>{
 for(const id of Object.keys(refs))it(`${id} uses actual legal action choices`,async()=>{const s=setup(id),{e,host,source}=s,actor=id==="owner:892"?HUMAN:NARN;if(id==="owner:1503")host.marks.destiny=3;if(id==="owner:1345")host.normalDamage=1;let conflict;if(id==="owner:560"){conflict=conflictFor(e,host.id);conflict.commitments=[];}e.state.cursor=e["turnOrder"]().indexOf(actor);e["promptAction"](false);const ui=client(s,actor),option=id==="owner:892"?`play:${source.id}`:id==="owner:560"?`support:${host.id}:${conflict!.id}`:id==="owner:1345"?`heal:${host.id}`:e.state.pending!.options.find(o=>o.id.startsWith(`release-recovery:${source.id}:`) && o.id.endsWith(id==="owner:435"?":return":":purge"))!.id;
 await ui.chooseLegalAction(option);if(id==="owner:892" && e.state.pending?.resume.flow==="target")await ui.chooseLegalAction(host.id);
 if(id==="owner:892"){expect(host.zone).toBe("innerCircle");expect(host.neutralized).toBe(true);}if(id==="owner:435"){expect(source.zone).toBe("hand");expect(factionOf(e,NARN).appliedInfluence).toBe(4);}if(id==="owner:1503"){expect(source.zone).toBe("discard");expect(e["markTotal"](host,"destiny")).toBe(1);}if(id==="owner:1345"){expect(host.normalDamage).toBe(0);expect(factionOf(e,NARN).appliedInfluence).toBe(1);}if(id==="owner:560")expect(factionOf(e,NARN).appliedInfluence).toBe(currentAbility(e.state,host,s.catalog.get(host.definitionId)!,"diplomacy",s.catalog));
 });
});
