import { describe, expect, it } from "vitest";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import { choose, declareTension, findConflict, placeFleet, placeLocation, revealForDiscard, score, setDirected, tensionTable } from "./tension-conflicts-fixtures";
import { capturePublicState } from "../../engine-kernel/src/public-state-reconstruction";
import type { FactionState } from "../../engine-kernel/src/model";

function splitNarn() {
  const engine=tensionTable(), second="seat-narn-two";
  const seat: FactionState={...structuredClone(factionOf(engine,NARN)),seatId:second,factionId:"narn-two",displayName:"Narn Two",ambassadorInstanceId:null};
  engine.state.factions.push(seat);
  const ambassador=injectCard(engine,second,engine["deps"].catalog.get("fixture.narn.ambassador")!,"innerCircle");
  seat.ambassadorInstanceId=ambassador.id;
  engine.state.initiative.push(second);
  engine.state.civilWarRaces.push("Narn");
  return {engine,second};
}

function discardEmpty(engine:ReturnType<typeof tensionTable>, sourceId:string) {
  const source=engine.state.instances[sourceId];
  revealForDiscard(engine,source);
  const definition=[...engine["deps"].catalog.values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="event.this-was-a-mistake")!;
  const event=injectCard(engine,HUMAN,definition,"hand");
  must(chooseAction(engine,HUMAN,`play:${event.id}`));
  if(engine.state.pending?.resume.flow==="target")must(play(engine,HUMAN,findConflict(engine,source).id));
  expect(findConflict(engine,source).status).toBe("canceled");
  return engine.state.eventPlays.find(entry=>entry.sourceInstanceId===event.id)!;
}

describe("tension conflict reviewed regressions / published-original-v1 / R1 p30 Civil War",()=>{
  it("Condemn Deportations raises each political endpoint once and inherits an unmaterialized split tension",()=>{
    const engine=tensionTable();
    const second="seat-human-two",seat: FactionState={...structuredClone(factionOf(engine,HUMAN)),seatId:second,factionId:"human-two",displayName:"Human Two",ambassadorInstanceId:null};
    engine.state.factions.push(seat);
    const ambassador=injectCard(engine,second,engine["deps"].catalog.get("fixture.human.ambassador")!,"innerCircle");
    seat.ambassadorInstanceId=ambassador.id;
    engine.state.civilWarRaces.push("Human");
    engine.state.tensions["Human->Narn"]=4;
    const source=declareTension(engine,"owner:260");
    choose(engine,`faction-target:${NARN}`);
    score(engine,source,6);
    expect(engine.state.tensions["human-faction->Narn"]).toBe(5);
    expect(engine.state.tensions["human-two->Narn"]).toBe(5);
    expect(engine.state.tensions["Human->Narn"]).toBe(4);
    expect(factionOf(engine,NARN).influenceRating).toBe(12);
  });

  it("Condemn Deportations still affects both factions of an unsplit race, with one loss each",()=>{
    const {engine,second}=splitNarn();
    engine.state.civilWarRaces=[];
    engine.state.tensions["Human->Narn"]=5;
    const source=declareTension(engine,"owner:260");
    choose(engine,`faction-target:${NARN}`);
    score(engine,source,6);
    expect(factionOf(engine,NARN).influenceRating).toBe(11);
    expect(factionOf(engine,second).influenceRating).toBe(11);
  });

  it("Punitive Sanctions resolves through an authoritative pass and damages rotated assets without attack resistance",()=>{
    const engine=tensionTable();
    setDirected(engine,HUMAN,NARN,3);
    const fleet=placeFleet(engine,NARN),location=placeLocation(engine,NARN,"Rotated Port");
    fleet.rotated=true;location.rotated=true;fleet.attackDamageResistUntilEot=10;
    const source=declareTension(engine,"owner:1170");
    choose(engine,`faction-target:${NARN}`);
    revealForDiscard(engine,source);
    findConflict(engine,source).initiationAutomaticSupport=6;
    engine.state.passMarks=[HUMAN];
    engine.state.cursor=1;
    must(chooseAction(engine,NARN,"pass"));
    expect(engine.state.instances[fleet.id].normalDamage).toBe(1);
    expect(engine.state.instances[location.id].normalDamage).toBe(1);
    expect(factionOf(engine,NARN).influenceRating).toBe(11);
  });
  it("Punitive Sanctions accepts the same-race faction offered by its target list",()=>{
    const engine=tensionTable();
    factionOf(engine,NARN).race="Human";
    setDirected(engine,HUMAN,NARN,4);
    const source=declareTension(engine,"owner:1170");
    choose(engine,`faction-target:${NARN}`);
    expect(findConflict(engine,source).targetFactionSeat).toBe(NARN);
  });

  it("Attack Outpost uses the chosen breakaway faction's tension",()=>{
    const {engine}=splitNarn();
    engine.state.tensions["Human->Narn"]=2;
    engine.state.tensions["Human->narn-faction"]=4;
    engine.state.tensions["narn-faction->Human"]=3;
    const location=placeLocation(engine,NARN,"Breakaway Outpost");
    const source=declareTension(engine,"owner:107");
    choose(engine,`loc-target:${location.id}`);
    expect(findConflict(engine,source).targetLocationId).toBe(location.id);
    expect(engine.state.tensions["Human->narn-faction"]).toBe(5);
    expect(engine.state.tensions["narn-faction->Human"]).toBe(4);
    expect(engine.state.tensions["Human->Narn"]).toBe(2);
  });

  it("Punitive Sanctions rejects a breakaway faction below 3 despite the old racial tension",()=>{
    const {engine,second}=splitNarn();
    engine.state.tensions["Human->Narn"]=5;
    engine.state.tensions["Human->narn-faction"]=2;
    engine.state.tensions[`Human->${factionOf(engine,second).factionId}`]=2;
    expect(()=>declareTension(engine,"owner:1170")).toThrow(/no legal faction/i);
  });

  it("Condemn Deportations affects only the chosen breakaway race",()=>{
    const {engine,second}=splitNarn();
    engine.state.tensions["Human->Narn"]=5;
    engine.state.tensions["Human->narn-faction"]=5;
    engine.state.tensions["narn-two->narn-faction"]=2;
    engine.state.tensions["Human->narn-two"]=2;
    const source=declareTension(engine,"owner:260");
    choose(engine,`faction-target:${NARN}`);
    score(engine,source,6);
    expect(engine.state.tensions["narn-two->narn-faction"]).toBe(3);
    expect(engine.state.tensions["Human->narn-two"]).toBe(2);
    expect(factionOf(engine,NARN).influenceRating).toBe(11);
    expect(factionOf(engine,second).influenceRating).toBe(12);
  });

  it("Condemn Deportations can target another faction of the same race during civil war",()=>{
    const engine=tensionTable();
    factionOf(engine,NARN).race="Human";
    engine.state.civilWarRaces.push("Human");
    engine.state.tensions["human-faction->narn-faction"]=4;
    const source=declareTension(engine,"owner:260");
    choose(engine,`faction-target:${NARN}`);
    score(engine,source,6);
    expect(engine.state.tensions["human-faction->narn-faction"]).toBe(5);
    expect(factionOf(engine,NARN).influenceRating).toBe(12);
  });

  it.each(["target-entry","source-entry","controller","zone","tension","homeworld"] as const)("Attack Outpost revalidates a saved location choice after a changed %s",change=>{
    const engine=tensionTable();
    setDirected(engine,HUMAN,NARN,4);
    const location=placeLocation(engine,NARN,"Pending Outpost");
    const source=declareTension(engine,"owner:107");
    engine.restore(engine.snapshot());
    const live=engine.state.instances[location.id];
    if(change==="target-entry")live.entryGeneration++;
    if(change==="source-entry")engine.state.instances[source.id].entryGeneration++;
    if(change==="controller")live.controllerSeat=HUMAN;
    if(change==="zone")engine["moveZone"](live,"discard");
    if(change==="tension")setDirected(engine,HUMAN,NARN,2);
    if(change==="homeworld"){
      const definition=engine["deps"].catalog.get(live.definitionId)!;
      engine["deps"].catalog.set(definition.id,{...definition,boldTraits:["Homeworld."]});
    }
    const tensions={...engine.state.tensions};
    expect(play(engine,HUMAN,`loc-target:${location.id}`).ok).toBe(false);
    expect(engine.state.tensions).toEqual(tensions);
    expect(engine.state.conflicts.some(conflict=>conflict.cardInstanceId===source.id)).toBe(false);
  });

  it.each(["departed","reentered"] as const)("Attack Outpost resolves without discarding a %s target",change=>{
    const engine=tensionTable();
    setDirected(engine,HUMAN,NARN,4);
    const location=placeLocation(engine,NARN,"Leaving Outpost");
    const source=declareTension(engine,"owner:107");
    choose(engine,`loc-target:${location.id}`);
    if(change==="departed")engine["moveZone"](engine.state.instances[location.id],"discard");
    else engine.state.instances[location.id].entryGeneration++;
    expect(()=>score(engine,source,6)).not.toThrow();
    expect(engine.state.instances[location.id].zone).toBe(change==="departed"?"discard":"support");
  });

  it("discarding Attack Outpost reverses actual unrest deltas and restores exact civil-war relations",()=>{
    const engine=tensionTable();
    factionOf(engine,NARN).race="Human";
    factionOf(engine,HUMAN).unrest=5;
    factionOf(engine,NARN).unrest=2;
    setDirected(engine,HUMAN,NARN,5);
    setDirected(engine,NARN,HUMAN,4);
    const location=placeLocation(engine,NARN,"Civil Outpost");
    const source=declareTension(engine,"owner:107");
    choose(engine,`loc-target:${location.id}`);
    expect(engine.state.civilWarRaces).toContain("Human");
    const relations=structuredClone(engine.state.relations.filter(relation=>relation.kind==="war"));
    expect(()=>capturePublicState(engine,NARN,engine["deps"].catalog)).not.toThrow();
    const event=discardEmpty(engine,source.id);
    expect(factionOf(engine,HUMAN).unrest).toBe(5);
    expect(factionOf(engine,NARN).unrest).toBe(2);
    expect(engine.state.civilWarRaces).not.toContain("Human");
    engine.restore(engine.snapshot());
    engine["reverseEventPlay"](NARN,event.id);
    expect(factionOf(engine,HUMAN).unrest).toBe(5);
    expect(factionOf(engine,NARN).unrest).toBe(3);
    expect(engine.state.relations.filter(relation=>relation.kind==="war")).toEqual(relations);
  });

  it.each([false,true])("discarding an old Outpost preserves an ended or replaced civil war (replacement %s)",restart=>{
    const engine=tensionTable();
    factionOf(engine,NARN).race="Human";
    setDirected(engine,HUMAN,NARN,5);
    setDirected(engine,NARN,HUMAN,4);
    const location=placeLocation(engine,NARN,"Old Civil Outpost");
    const source=declareTension(engine,"owner:107");
    choose(engine,`loc-target:${location.id}`);
    engine["endCivilWar"]("Human");
    if(restart)engine["beginCivilWar"]("Human");
    const before={unrest:engine.state.factions.map(seat=>seat.unrest),relations:structuredClone(engine.state.relations),civil:[...engine.state.civilWarRaces]};
    const event=discardEmpty(engine,source.id);
    expect(engine.state.factions.map(seat=>seat.unrest)).toEqual(before.unrest);
    expect(engine.state.relations).toEqual(before.relations);
    expect(engine.state.civilWarRaces).toEqual(before.civil);
    engine["reverseEventPlay"](NARN,event.id);
    expect(engine.state.factions.map(seat=>seat.unrest)).toEqual(before.unrest);
    expect(engine.state.relations).toEqual(before.relations);
    expect(engine.state.civilWarRaces).toEqual(before.civil);
  });
});
