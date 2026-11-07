import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {elderSetup as setup,elderPrompt,injectCard,HUMAN,must} from "../../../packages/rules-fixtures/src/elder-aftermath-five-fixtures";
function sessionFor(s:ReturnType<typeof setup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("Elder aftermath five through MatchSession",()=>{
 it("Chooses a Shadow-marked character for Contact instead of a default ambassador",async()=>{const s=setup("owner:272"),other=injectCard(s.engine,HUMAN,s.catalog.get("fixture.human.diplomat")!,"support");other.marks={shadow:1,destiny:3};elderPrompt(s);const session=sessionFor(s);await session.chooseLegalAction(`aftermath:${s.subject.id}`);expect(s.engine.state.pending?.resume.flow).toBe("aftermath-target");await session.chooseLegalAction(other.id);expect(s.engine["markTotal"](s.engine.state.instances[other.id],"doom")).toBe(3);expect(s.target.marks.destiny).toBe(2);expect(s.subject.zone).toBe("discard");});
 it("Plays Ancient Rivals once using the public aftermath action",async()=>{const s=setup();elderPrompt(s);const session=sessionFor(s);await session.chooseLegalAction(`aftermath:${s.subject.id}`);expect(s.engine.state.babylon5Influence).toBe(8);expect(s.subject.zone).toBe("discard");});
});
