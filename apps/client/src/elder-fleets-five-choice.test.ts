import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {elderFleetSetup,elderPeer,elderMilitary} from "../../../packages/rules-fixtures/src/elder-fleets-five-fixtures";
import {HUMAN,must} from "../../../packages/rules-fixtures/src/helpers";
describe("Elder fleet aid through MatchSession",()=>{
 it.each(["owner:1334","owner:1632"])("%s offers a real foreign-fleet choice before rotating",async id=>{const s=elderFleetSetup(id),first=elderPeer(s),second=elderPeer(s),before=elderMilitary(s,second.id),amount=elderMilitary(s);s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;session.observation=s.engine.project(HUMAN);session["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));session.observation=s.engine.project(HUMAN);};await session.chooseLegalAction(`activate:${s.subject.id}`);expect(s.subject.rotated).toBe(false);expect(s.engine.state.pending!.options.map(o=>o.id)).toEqual(expect.arrayContaining([first.id,second.id]));await session.chooseLegalAction(second.id);expect(elderMilitary(s,second.id)).toBe(before+amount);expect(s.subject.rotated).toBe(true);});
});
