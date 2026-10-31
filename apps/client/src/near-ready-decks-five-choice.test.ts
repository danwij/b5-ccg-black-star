import {expect,it} from "vitest";
import {MatchSession} from "./match-session";
import {setup,nearRefs,replacement,HUMAN,must,snapshot} from "../../../packages/rules-fixtures/src/near-ready-decks-five-fixtures";
for(const id of Object.keys(nearRefs))it(`${id} MatchSession legal entry and serialized observation`,async()=>{
 const s=setup(id,"hand"),client=new MatchSession();s.seat.race="Narn";s.seat.originalRace="Narn";const old=id==="owner:287"?replacement(s):undefined;
 client.lobby={matchId:s.engine.state.matchId}as NonNullable<MatchSession["lobby"]>;client["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.engine.apply(HUMAN,m.command));client.observation=s.engine.project(HUMAN);};
 s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);s.engine["promptAction"](false);client.observation=s.engine.project(HUMAN);
 const action=old?`replace:${old.id}:${s.subject.id}`:`sponsor:${s.subject.id}`;expect(s.engine.state.pending!.options.some(o=>o.id===action)).toBe(true);await client.chooseLegalAction(action);
 for(let n=0;n<8&&s.engine.state.instances[s.subject.id].zone==="hand";n++){const p=s.engine.state.pending!;await client.chooseLegalAction(p.options.find(o=>o.id===s.host.id)?.id??p.options.find(o=>o.id===HUMAN)?.id??p.options[0].id);}
 expect(s.engine.state.instances[s.subject.id].zone).toBe(old?"innerCircle":s.catalog.get(id)!.primaryType==="agenda"?"agenda":"support");snapshot(s);
});
