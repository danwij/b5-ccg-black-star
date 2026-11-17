import {expect,it} from "vitest";
import {MatchSession} from "./match-session";
import {gamblerOpening,HUMAN} from "../../../packages/rules-fixtures/src/round-character-fixtures";
import {command,must} from "../../../packages/rules-fixtures/src/helpers";
it("Gambler's zero-card recipe selects the actual opening through MatchSession",async()=>{
 let done:Promise<boolean>|undefined;let sent=0;
 const s=gamblerOpening((engine,ambassadorId)=>{const session=new MatchSession();session.observation=engine.project(HUMAN);session.lobby={lobbyId:"gambler-opening",you:HUMAN,seats:[{seatId:HUMAN,race:"Centauri",openingRecipe:{ambassadorDefinitionId:"owner:819",otherDefinitionIds:[]}}]} as unknown as NonNullable<MatchSession["lobby"]>;session["send"]=m=>{if(m.type!=="selectOpening")throw Error("Expected real opening command");sent++;expect(m.ambassadorId).toBe(ambassadorId);expect(m.otherIds).toEqual([]);must(command(engine,HUMAN,"selectOpening",{ambassadorId:m.ambassadorId,otherIds:m.otherIds}));};done=session.selectOpeningFromHand();});
 expect(await done).toBe(true);expect(sent).toBe(1);expect(JSON.stringify(s.engine.exportPublicReconstruction(NARN))).not.toContain("roundGambler");const view=s.engine.project(HUMAN);expect(view.hand).toEqual([]);expect(s.engine.state.factions.find(f=>f.seatId===HUMAN)!.influenceRating).toBe(7);
});
import {roundEventSetup} from "../../../packages/rules-fixtures/src/round-event-fixtures";
import {put,serviceRestart,NARN} from "../../../packages/rules-fixtures/src/ongoing-twenty-fixtures";
import {serviceConflict} from "../../../packages/rules-fixtures/src/finite-services-five-fixtures";
it("restarts Sneak Attack's paid event window without exposing a declined hand copy or taking a second action",async()=>{
 const s=roundEventSetup("owner:1370"),first=s.subjectId,second=put(s,HUMAN,s.catalog.get("owner:1370")!,"hand"),fleet=put(s,HUMAN,s.make("client-sneak-fleet","fleet",{military:10})),target=put(s,NARN,s.make("client-sneak-target","fleet",{military:7}));put(s,NARN,s.catalog.get("owner:725")!,"innerCircle");const c=serviceConflict(s,"military"),before=(s.engine.state.actionOrdinal[HUMAN]??0);s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);
 const session=new MatchSession();session.lobby={matchId:s.engine.state.matchId} as NonNullable<MatchSession["lobby"]>;const refresh=()=>{session.observation=s.engine.project(s.engine.state.pending?.chooserSeat??HUMAN);};session["send"]=m=>{if(m.type!=="submitCommand")throw Error("Expected native command");must(s.engine.apply(session.observation!.recipient,m.command));refresh();};refresh();
 await session.chooseLegalAction(`support:${fleet.id}:${c.id}`);expect(s.engine.state.pending?.resume.flow).toBe("continuity-rule-choice");await session.chooseLegalAction("decline");await session.chooseLegalAction(target.id);expect(s.engine.state.pending?.resume.flow).toBe("card-play-negation");expect(s.engine.state.roundSneak?.seen).toContain(first);
 const packet=s.engine.exportPublicReconstruction(NARN);expect(packet.cards.some(card=>card.id===target.id)).toBe(true);expect(JSON.stringify(packet)).not.toContain(first);
 serviceRestart(s);refresh();await session.chooseLegalAction("decline");expect(s.engine.state.instances[first].zone).toBe("hand");expect(s.engine.state.instances[second.id].zone).toBe("discard");expect(s.engine.state.instances[target.id].rotated).toBe(true);expect(s.engine.state.instances[fleet.id].rotated).toBe(true);expect(s.engine.state.conflicts.find(x=>x.id===c.id)!.commitments.some(e=>e.instanceId===fleet.id&&e.role==="support")).toBe(true);expect((s.engine.state.actionOrdinal[HUMAN]??0)-before).toBe(1);expect(s.engine.state.roundSneak).toBeUndefined();
});
