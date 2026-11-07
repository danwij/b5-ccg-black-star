import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {reactionSetup,reactionPeer} from "../../../packages/rules-fixtures/src/rotation-reactions-five-fixtures";
import {chooseAction,conflictFor} from "../../../packages/rules-fixtures/src/passive-wave-fixtures";
import {HUMAN,must} from "../../../packages/rules-fixtures/src/helpers";
function sessionFor(s:ReturnType<typeof reactionSetup>){const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));session.observation=s.engine.project(HUMAN);};return session;}
describe("Rotation reaction choices through MatchSession",()=>{
 it("Vizak chooses which controlled character takes damage after committing",async()=>{const s=reactionSetup("owner:1628"),ally=reactionPeer(s,"Narn",HUMAN),c=conflictFor(s.engine,reactionPeer(s).id);must(chooseAction(s.engine,HUMAN,`support:${s.subject.id}:${c.id}`));const session=sessionFor(s);await session.chooseLegalAction(ally.id);expect(ally.normalDamage).toBe(1);expect(s.subject.normalDamage).toBe(0);expect(s.subject.rotated).toBe(true);});
 it("Du'Rog offers an explicit decline after leaving play",async()=>{const s=reactionSetup("owner:417"),peer=reactionPeer(s);s.engine["removeInstance"](s.subject,"discard");s.engine["pump"]();const session=sessionFor(s);await session.chooseLegalAction("decline");expect(peer.normalDamage).toBe(0);expect(s.subject.zone).toBe("discard");});
});
