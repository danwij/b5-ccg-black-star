import {it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {coordinatedSetup,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/coordinated-fire-fixtures";
it("Coordinated Fire uses authoritative multi-selection and the defender's authenticated return choice",async()=>{
 const s=coordinatedSetup(),human=new MatchSession(),narn=new MatchSession();let sent=0;
 const refresh=()=>{human.observation=s.engine.project(HUMAN);narn.observation=s.engine.project(NARN);};
 for(const [client,actor]of [[human,HUMAN],[narn,NARN]]as const){client.lobby={matchId:s.engine.state.matchId}as NonNullable<MatchSession["lobby"]>;client["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected native command");sent++;must(s.engine.apply(actor,m.command));refresh();};}
 s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);refresh();await human.chooseLegalAction(`play:${s.event.id}`);const before=sent;await human.chooseLegalAction(`local:selection:toggle:${s.a.id}`);await human.chooseLegalAction(`local:selection:toggle:${s.b.id}`);expect(sent).toBe(before);expect(s.a.rotated||s.b.rotated).toBe(false);await human.chooseLegalAction("local:selection:confirm");if(s.engine.state.pending?.resume.flow==="coordinated-target")await human.chooseLegalAction(s.engine.state.pending.options[0].id);expect(s.engine.state.pending?.chooserSeat).toBe(NARN);await narn.chooseLegalAction(s.b.id);expect(s.a.normalDamage).toBe(0);expect(s.b.neutralized).toBe(true);expect(s.engine.state.coordinatedAttack).toBeUndefined();
});
