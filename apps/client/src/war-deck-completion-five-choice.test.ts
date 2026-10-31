import {expect,it} from "vitest";
import {MatchSession} from "./match-session";
import {setup,warRefs,guarded,discardGuarded,limited,fleet,HUMAN,NARN,must,snapshot,conflictFor} from "../../../packages/rules-fixtures/src/war-deck-completion-five-fixtures";
for(const id of Object.keys(warRefs))it(`${id} MatchSession semantic choice and restart`,async()=>{const s=setup(id,["owner:161","owner:267"].includes(id)?"hand":"support"),client=new MatchSession();client.lobby={matchId:s.engine.state.matchId}as NonNullable<MatchSession["lobby"]>;const refresh=()=>client.observation=s.engine.project(HUMAN);client["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));refresh();};
 let option:string;
 if(id==="owner:161"){s.engine.state.phase="conflict";s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.seat.conflictDeclared=false;s.engine["promptConflict"]();option=`declare:${s.subject.id}`;}
 else if(id==="owner:609"){const target=guarded(s);discardGuarded(s,target);option=s.subject.id;}
 else if(id==="owner:1654"){const d=limited(s),a=fleet(s,HUMAN,d),b=fleet(s,HUMAN,d,"hand");s.engine["enterPlay"](b,"support",HUMAN);s.subject.suppressed=true;s.engine["pump"]();option=a.id;}
 else if(id==="owner:962"){const target=fleet(s,NARN,s.catalog.get("fixture.narn.cruiser")!),attacker=fleet(s),c=conflictFor(s.engine,target.id,"military");s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);refresh();await client.chooseLegalAction(`attack:${attacker.id}:${target.id}:${c.id}`);option=s.subject.id;}
 else{s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);option=`play:${s.subject.id}`;}
 refresh();expect(s.engine.state.pending!.options.some(o=>o.id===option)).toBe(true);snapshot(s);await client.chooseLegalAction(option);snapshot(s);
});
