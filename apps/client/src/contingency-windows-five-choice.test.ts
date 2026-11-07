import {it,expect} from "vitest";
import {MatchSession} from "./match-session";
import {setup,windowRefs,location,fleet,agenda,character,conflict,stage,lose,HUMAN,NARN,must} from "../../../packages/rules-fixtures/src/contingency-windows-five-fixtures";
for(const id of Object.keys(windowRefs))it(`${id} installs and reveals through semantic MatchSession choices`,async()=>{
 const s=setup(id),client=new MatchSession();client.lobby={matchId:s.e.state.matchId} as NonNullable<MatchSession["lobby"]>;const refresh=()=>{client.observation=s.e.project(HUMAN);};client["send"]=m=>{if(m.type!=="submitCommand")throw new Error("Expected semantic command");must(s.e.apply(HUMAN,m.command));refresh();};
 let host=s.ambassador,target:ReturnType<typeof fleet>|undefined,co:ReturnType<typeof conflict>["c"]|undefined;
 if(id==="owner:158"){host=location(s);target=fleet(s);co=conflict(s).c;co.targetLocationId=host.id;co.commitments.push({instanceId:target.id,entryGeneration:target.entryGeneration,seatId:NARN,sideSeat:HUMAN,role:"support",sourceAbility:"military",asAbility:"military"});}
 if(id==="owner:501"){const x=conflict(s);host=x.card;co=x.c;const m=character(s);m.marks.destiny=1;co.commitments.push({instanceId:m.id,entryGeneration:m.entryGeneration,seatId:HUMAN,sideSeat:HUMAN,role:"support",sourceAbility:"diplomacy",asAbility:"diplomacy"});}
 if(id==="owner:639")host=agenda(s);
 if(id==="owner:1398"){host=character(s);co=conflict(s).c;}
 s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAction"](false);refresh();await client.chooseLegalAction(`place:${s.source.id}`);if(s.e.state.pending?.resume.flow==="attach-contingency")await client.chooseLegalAction(host.id);expect(s.e.state.instances[s.source.id].faceDown).toBe(true);
 if(id==="owner:1398"){s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAction"](false);refresh();await client.chooseLegalAction(`support:${host.id}:${co!.id}`);}
 if(id==="owner:155" || id==="owner:158"){s.e.state.cursor=s.e["turnOrder"]().indexOf(HUMAN);s.e["promptAction"](false);refresh();await client.chooseLegalAction(`reveal-action:${s.source.id}:${s.source.entryGeneration}:${host.entryGeneration}`);if(s.e.state.pending?.resume.flow==="contingency-action-target")await client.chooseLegalAction(target!.id);}
 else if(id==="owner:639"){lose(s);refresh();await client.chooseLegalAction(s.source.id);expect(s.seat.influenceRating).toBe(39);}
 else{stage(s,co!);refresh();await client.chooseLegalAction(`reveal:${s.source.id}`);}
 expect(s.e.state.instances[s.source.id].zone).toBe(id==="owner:155"?"hand":"discard");if(id==="owner:158")expect(s.e.state.instances[target!.id].normalDamage).toBe(5);if(id==="owner:501")expect(s.e["activeConflictPolicies"]("forbid-lost-aftermaths")).toHaveLength(1);if(id==="owner:1398")expect(s.e["contribution"](co!.commitments[0],co!)).toBe(6);
});
