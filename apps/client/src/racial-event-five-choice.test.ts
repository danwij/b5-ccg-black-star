import {describe,it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {racialSetup as setup,racialPlay as use,racialEnd as end,HUMAN,must} from "../../../packages/rules-fixtures/src/racial-event-five-fixtures";
function client(s:ReturnType<typeof setup>){const c=new MatchSession();c.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;c.observation=s.engine.project(HUMAN);c["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));c.observation=s.engine.project(HUMAN);};return c;}
function start(s:ReturnType<typeof setup>){s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);return client(s);}
describe("Racial event five MatchSession",()=>{
 it("chooses a Power Play target and unrest amount",async()=>{const s=setup("owner:1117"),c=start(s);await c.chooseLegalAction(`play:${s.subject.id}`);await c.chooseLegalAction(s.target.id);expect(s.engine.state.pending?.resume.flow).toBe("racial-event-options");await c.chooseLegalAction("2");expect(s.target.marks.shadow).toBe(2);expect(s.seat.unrest).toBe(3);});
 it("toggles and confirms Reputation fleets",async()=>{const s=setup("owner:1718"),c=start(s);await c.chooseLegalAction(`play:${s.subject.id}`);await c.chooseLegalAction(`local:selection:toggle:${s.fleet.id}`);expect(s.fleet.rotated).toBe(false);await c.chooseLegalAction("local:selection:confirm");expect(s.fleet.rotated).toBe(true);expect(s.seat.appliedInfluence).toBe(1);});
 it("chooses Wisdom's end-turn return to hand",async()=>{const s=setup("owner:1696");use(s);end(s);const c=client(s);await c.chooseLegalAction("hand");expect(s.subject.zone).toBe("hand");});
});
