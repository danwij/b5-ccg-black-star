import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {permissionSetup,bodyguardConflict} from "../../../packages/rules-fixtures/src/leadership-permission-fixtures";
import {HUMAN,must} from "../../../packages/rules-fixtures/src/helpers";
describe("Psi Bodyguard through public MatchSession",()=>{
 it("preserves the choice between native Intrigue and half Psi",async()=>{const s=permissionSetup("owner:1150"),{conflict}=bodyguardConflict(s);s.engine.state.cursor=s.engine.state.initiative.indexOf(HUMAN);s.engine["promptAction"](false);const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=message=>{if(message.type!=="submitCommand")throw new Error("Expected semantic choice");must(s.engine.apply(HUMAN,message.command));session.observation=s.engine.project(HUMAN);};await session.chooseLegalAction(`oppose:${s.host.id}:${conflict.id}`);expect(s.host.rotated).toBe(false);await session.chooseLegalAction("intrigue:psi:half");const entry=conflict.commitments.find(c=>c.instanceId===s.host.id)!;expect(s.engine["contribution"](entry,conflict)).toBe(4);expect(s.host.rotated).toBe(true);});
});
