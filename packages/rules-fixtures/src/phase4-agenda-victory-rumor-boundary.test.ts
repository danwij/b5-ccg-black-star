import {expect,it} from "vitest";
import {agendaVictorySetup} from "./agenda-victory-five-fixtures";
import {put,action,settle,serviceChoice,HUMAN} from "./ongoing-twenty-fixtures";
for(const restart of [false,true])it(`OOPF and trait acquisition exclude native Rumor Mongers enhancement restart=${restart}`,()=>{
 const s=agendaVictorySetup("owner:1050");action(s,`sponsor:${s.subjectId}`);settle(s,restart,s.hostId);
 const group=put(s,HUMAN,s.catalog.get("owner:1264")!,"hand");action(s,`sponsor:${group.id}`);settle(s,restart,s.hostId);
 const definition={...s.make("agv-rumor-character","character",{diplomacy:4,intrigue:3}),identityClass:"limited" as const},incoming=put(s,HUMAN,definition,"hand");
 action(s,`entry-promotion:rumor:${group.id}:${s.engine.state.instances[group.id].entryGeneration}:${incoming.id}:${incoming.entryGeneration}`);settle(s,restart);
 const actual=s.engine.state.instances[incoming.id];expect(actual.convertedCardType).toBe("enhancement");expect(actual.attachedTo).toBe(group.id);expect(s.engine["agendaVictoryPeopleTargets"](HUMAN).some(c=>c.id===actual.id)).toBe(false);
 put(s,HUMAN,s.make("agv-real-trait-recipient"));const event=put(s,HUMAN,s.make("agv-rumor-trait-event","event",{},[],"fixture.event.grant-nightwatch"),"hand");action(s,`play:${event.id}`);expect(serviceChoice(s,incoming.id,restart).ok).toBe(false);expect(s.engine.state.instances[incoming.id].acquiredTraits??[]).toHaveLength(0);expect(s.engine.state.instances[incoming.id].printedDelta).toEqual({});expect(s.engine.state.instances[incoming.id].convertedCardType).toBe("enhancement");
});
