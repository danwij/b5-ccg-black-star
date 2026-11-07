import type {MatchCommand} from "@b5/rules-api";
import {applyInfluence} from "../../engine-kernel/src/stats";
import { describe, expect, it } from "vitest";
import { Engine } from "@b5/engine-kernel";
import { invariantProblems } from "../../engine-kernel/src/invariants";
import { discardEdge, orderedDiscard } from "../../engine-kernel/src/discard-order";
import { catalogMap } from "@b5/card-catalog";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { factionOf, command } from "./helpers";
import { discardCleanupSetup, reachDiscardCleanup, finishDiscardChoices, discardEventSetup, HUMAN, NARN, must, play } from "./discard-integration-fixtures";

describe("Production discard ordering / R1 p26", () => {
  it("does not expose the previous top while newer simultaneous discards await ordering", () => {
    const s = discardCleanupSetup();
    const older = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "discard");
    reachDiscardCleanup(s);
    const saved = JSON.parse(JSON.stringify(s.engine.snapshot()));
    const restored = new Engine(saved.matchId, saved.manifest, [], 1, s.engine["deps"], saved);
    expect(restored.project(HUMAN).discardPiles![HUMAN]).toEqual({
      topToBottom: [older.id], complete: false, knownTopToBottom: [],
    });
    finishDiscardChoices(restored);
    expect(restored.project(HUMAN).discardPiles![HUMAN].complete).toBe(true);
  });

  it("pauses Draw cleanup for an authenticated owner order before any draw", () => {
    const s = discardCleanupSetup(), before = s.engine.state.deckOrder[HUMAN].length;
    reachDiscardCleanup(s);
    expect(s.engine.state.pending!.resume.flow).toBe("discard-command-order");
    expect(s.engine.state.pending!.chooserSeat).toBe(HUMAN);
    expect(s.engine.state.deckOrder[HUMAN]).toHaveLength(before);
    expect(s.engine.project(NARN).pending!.decision!.options).toEqual([]);
    expect(s.engine.project(HUMAN).discardPiles![HUMAN].complete).toBe(false);
    expect(s.engine.project(HUMAN).discardPiles![HUMAN].knownTopToBottom).toEqual([]);
    must(play(s.engine, HUMAN, s.human[1].id));
    expect(orderedDiscard(s.engine.state, HUMAN)).toEqual([s.human[1].id, s.human[0].id]);
    expect(s.engine.state.pending!.resume.flow).not.toBe("discard-command-order");
    expect(s.engine.project(HUMAN).discardPiles![HUMAN]).toEqual({ topToBottom: [s.human[1].id, s.human[0].id], complete: true });
    expect(invariantProblems(s.engine.state)).toEqual([]);
  });
  it("orders mixed-owner attachment and supporting-card cleanup separately", () => {
    const s = discardCleanupSetup(true, true);
    reachDiscardCleanup(s); finishDiscardChoices(s.engine);
    expect(new Set(orderedDiscard(s.engine.state, HUMAN))).toEqual(new Set(s.human.map(card => card.id)));
    expect(new Set(orderedDiscard(s.engine.state, NARN))).toEqual(new Set([...s.narn.map(card => card.id), s.attached!.id]));
    expect(s.engine.state.instances[s.attached!.id].controllerSeat).toBe(NARN);
    expect(s.engine.state.instances[s.attached!.id].zone).toBe("discard");
    expect(s.engine.state.discardCommandContinuation).toBeUndefined();
  });
  it("leaves later event operations unfinished until all discard positions are chosen", () => {
    const s = discardEventSetup();
    expect(s.engine.state.pending!.resume.flow).toBe("discard-command-order");
    expect(s.engine.state.shadowWar).toBe(true);
    expect(s.engine.state.instances[s.event.id].zone).toBe("hand");
    must(play(s.engine, HUMAN, s.top[2]));
    expect(s.engine.state.shadowWar).toBe(true);
    must(play(s.engine, HUMAN, s.top[0]));
    expect(s.engine.state.shadowWar).toBe(false);
    expect(orderedDiscard(s.engine.state, HUMAN)).toEqual([s.event.id, s.top[2], s.top[0], s.top[1]]);
    expect(s.engine.state.factions.find(seat => seat.seatId === HUMAN)!.appliedInfluence).toBe(10);
    expect(s.engine.state.eventPlays.filter(event => event.sourceInstanceId === s.event.id)).toHaveLength(1);
  });
  it("rejects another player, stale decision IDs, duplicates and unrelated choices", () => {
    const s = discardEventSetup(), pending = s.engine.state.pending!;
    expect(command(s.engine,NARN,"submitChoice",{decisionId:pending.decisionId,optionIds:[s.top[0]]}).ok).toBe(false);
    expect(command(s.engine, HUMAN, "submitChoice", { decisionId: "old", optionIds: [s.top[0]] }).ok).toBe(false);
    expect(command(s.engine, HUMAN, "submitChoice", { decisionId: pending.decisionId, optionIds: [s.top[0], s.top[0]] }).ok).toBe(false);
    expect(play(s.engine, HUMAN, s.event.id).ok).toBe(false);
    expect(s.engine.state.shadowWar).toBe(true);
    expect(s.engine.state.pending!.decisionId).toBe(pending.decisionId);
  });
  for (const changed of ["generation", "owner", "zone"]) {
    it(`rechecks discarded ${changed} before accepting an intermediate position`, () => {
      const s = discardEventSetup(), card = s.engine.state.instances[s.top[1]];
      if (changed === "generation") card.entryGeneration++;
      if (changed === "owner") card.ownerSeat = NARN;
      if (changed === "zone") card.zone="hand";
      expect(play(s.engine, HUMAN, s.top[0]).ok).toBe(false);
      expect(s.engine.state.shadowWar).toBe(true);
    });
  }
  it("saves and resumes after one of several ordered positions with identical state and views", () => {
    const s = discardEventSetup(); must(play(s.engine, HUMAN, s.top[1]));
    const saved = JSON.parse(JSON.stringify(s.engine.snapshot()));
    const clone = new Engine(saved.matchId, saved.manifest, [], 1, s.engine["deps"], saved);
    for (const engine of [s.engine, clone]) must(engine.apply(HUMAN, {
      matchId: engine.state.matchId, commandId: "ordering-restart", expectedVersion: engine.state.version,
      kind: "submitChoice", args: { decisionId: engine.state.pending!.decisionId, optionIds: [s.top[2]] },
    }));
    expect(JSON.parse(JSON.stringify(clone.snapshot()))).toEqual(JSON.parse(JSON.stringify(s.engine.snapshot())));
    expect(clone.project(HUMAN)).toEqual(s.engine.project(HUMAN));
    expect(clone.project(NARN)).toEqual(s.engine.project(NARN));
  });
  it("deduplicates the final command receipt instead of charging or discarding again", () => {
    const s = discardCleanupSetup(); reachDiscardCleanup(s);
    const cmd = { matchId: s.engine.state.matchId, commandId: "discard-retry", expectedVersion: s.engine.state.version,
      kind: "submitChoice", args: { decisionId: s.engine.state.pending!.decisionId, optionIds: [s.human[0].id] } };
    const first = s.engine.apply(HUMAN, cmd), before = s.engine.snapshot();
    expect(s.engine.apply(HUMAN, cmd)).toEqual(first);
    expect(s.engine.snapshot()).toEqual(before);
  });
  it("removes retrieved cards from their true position and records a later new discard on top", () => {
    const s = discardCleanupSetup(); reachDiscardCleanup(s); finishDiscardChoices(s.engine);
    const top = orderedDiscard(s.engine.state, HUMAN)[0], bottom = discardEdge(s.engine.state, HUMAN, "bottom")!;
    const eventDef = [...catalogMap().values()].find(card => card.behaviorRefsByRuleset["published-original-v1"] === "event.recalled-to-service")!;
    factionOf(s.engine, HUMAN).influenceRating = 50;
    const event = injectCard(s.engine, HUMAN, eventDef, "hand");
    must(chooseAction(s.engine, HUMAN, `play:${event.id}`));
    if (s.engine.state.pending?.resume.flow === "target") must(play(s.engine, HUMAN, bottom.id));
    expect(s.engine.state.instances[bottom.id].zone).toBe("hand");
    expect(orderedDiscard(s.engine.state, HUMAN)).toEqual([event.id, top]);
    s.engine["moveZone"](s.engine.state.instances[bottom.id], "discard");
    expect(discardEdge(s.engine.state, HUMAN, "top")!.id).toBe(bottom.id);
  });
  it("preserves an unordered old-save tail without guessing it, and can continue ordinary play", () => {
    const s = discardCleanupSetup(); reachDiscardCleanup(s); finishDiscardChoices(s.engine);
    const saved = JSON.parse(JSON.stringify(s.engine.snapshot())); delete saved.discardOrder; delete saved.discardUnknown;
    const clone = new Engine(saved.matchId, saved.manifest, [], 1, s.engine["deps"], saved);
    expect(() => orderedDiscard(clone.state, HUMAN)).toThrow(/history is unavailable/);
    expect(clone.project(HUMAN).discardPiles![HUMAN].complete).toBe(false);
    const fresh = injectCard(clone, HUMAN, catalogMap().get("fixture.event.gain-one")!, "hand");
    must(chooseAction(clone, HUMAN, `play:${fresh.id}`));
    expect(clone.state.discardOrder![HUMAN]).toEqual([fresh.id]);
    const reconnected = new Engine(saved.matchId, saved.manifest, [], 1, s.engine["deps"], JSON.parse(JSON.stringify(clone.snapshot())));
    for (const recipient of [HUMAN, NARN]) {
      expect(reconnected.project(recipient).discardPiles![HUMAN]).toEqual({
        topToBottom: [fresh.id], complete: false, knownTopToBottom: [fresh.id],
      });
    }
    expect(() => orderedDiscard(clone.state, HUMAN)).toThrow(/history is unavailable/);
    for (const id of [...clone.state.discardUnknown![HUMAN]]) clone["moveZone"](clone.state.instances[id], "hand");
    expect(orderedDiscard(clone.state, HUMAN)).toEqual([fresh.id]);
  });
  for(const stages of [["damage","discard"],["discard","damage"],["damage","discard","damage"],["nested"]]) {
    it(`shares authenticated replay answers across ${stages.join(" / ")} decision boundaries`,()=>{
      // A kernel-only fixture command composes trusted primitives; it is not an enabled card.
      const s=discardCleanupSetup(),engine=s.engine;
      for(const card of s.human)card.neutralized=false;
      const target=injectCard(engine,NARN,catalogMap().get("fixture.narn.diplomat")??catalogMap().get("fixture.human.diplomat")!,"support");
      const targetDefinition=engine["deps"].catalog.get(target.definitionId)!;
      engine["deps"].catalog.set(targetDefinition.id,{...targetDefinition,printedRace:"Narn",printedAbilities:{diplomacy:20}});
      injectCard(engine,NARN,catalogMap().get("owner:959")!,"innerCircle");
      const source=injectCard(engine,HUMAN,catalogMap().get("fixture.event.gain-one")!,"hand");
      const top=engine.state.deckOrder[HUMAN].slice(0,3),execute=engine["executeCommandBody"].bind(engine);
      engine["executeCommandBody"]=(actor:string,cmd:MatchCommand)=>{
        if(cmd.kind!=="fixture-discard-damage")return execute(actor,cmd);
        const error=applyInfluence(factionOf(engine,actor),2);if(error)throw new Error(error);
        for(const stage of stages){
          if(stage==="nested"){
            engine["withDiscardBatch"](()=>{
              engine["moveZone"](engine.state.instances[top[0]],"discard");
              engine["applyOps"](actor,engine.state.instances[source.id],[{op:"dealDamage",amount:2,attack:false}],[target.id]);
              engine["moveZone"](engine.state.instances[top[1]],"discard");
            });
            engine.state.deckOrder[HUMAN]=engine.state.deckOrder[HUMAN].filter(id=>!top.slice(0,2).includes(id));
          }else engine["applyOps"](actor,engine.state.instances[source.id],stage==="discard"?[{op:"discardTopOfDeck",amount:3}]:[{op:"dealDamage",amount:2,attack:false}],[target.id]);
        }
        engine["moveZone"](engine.state.instances[source.id],"discard");return null;
      };
      must(command(engine,HUMAN,"fixture-discard-damage"));
      let guard=0,damages=0,orders=0;
      while(engine.state.damageCommandContinuation || engine.state.discardCommandContinuation){
        if(++guard>10)throw new Error("Replay did not settle");
        const pending=engine.state.pending!;
        if(pending.resume.flow==="damage-command-protection"){damages++;must(play(engine,NARN,"decline"));}
        else {orders++;must(play(engine,HUMAN,pending.options[pending.options.length-1].id));}
      }
      expect(damages).toBe(stages.filter(stage=>stage==="damage" || stage==="nested").length);
      expect(orders).toBe(stages.includes("nested")?1:2);
      expect(engine.state.instances[target.id].normalDamage).toBe(2*damages);
      expect(factionOf(engine,HUMAN).appliedInfluence).toBe(2);
      expect(orderedDiscard(engine.state,HUMAN)).toEqual([source.id,...top.slice(0,stages.includes("nested")?2:3).reverse()]);
      expect(new Set(engine.state.operations.map(op=>op.id)).size).toBe(engine.state.operations.length);
    });
  }

  it("discards nested attachments in the same original-owner batch",()=>{
    const s=discardCleanupSetup(false,true),definition=[...catalogMap().values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="enhancement.egyptian-god")!;
    const nested=injectCard(s.engine,NARN,definition,"support");
    expect(s.engine["enhancementAttachmentLegal"](nested,s.attached!)).toBe(true);
    nested.attachedTo=s.attached!.id;
    reachDiscardCleanup(s);finishDiscardChoices(s.engine);
    expect(s.engine.state.instances[nested.id].zone).toBe("discard");
    expect(new Set(orderedDiscard(s.engine.state,NARN))).toEqual(new Set([nested.id,s.attached!.id]));
    expect(invariantProblems(s.engine.state)).toEqual([]);
  });
  it("reverses a discarded enhancement out of its pile without deleting later unrelated discards",()=>{
    const s=discardCleanupSetup(),engine=s.engine;for(const card of s.human)card.neutralized=false;
    factionOf(engine,HUMAN).influenceRating=50;factionOf(engine,NARN).influenceRating=50;
    const enhancement=injectCard(engine,NARN,catalogMap().get("owner:94")!,"support");enhancement.attachedTo=s.human[0].id;
    const eventDefinition=[...catalogMap().values()].find(card=>card.behaviorRefsByRuleset["published-original-v1"]==="event.eliminate-threats")!;
    const event=injectCard(engine,HUMAN,eventDefinition,"hand");
    must(chooseAction(engine,HUMAN,`play:${event.id}`));if(engine.state.pending?.resume.flow==="target")must(play(engine,HUMAN,enhancement.id));
    expect(orderedDiscard(engine.state,NARN)).toEqual([enhancement.id]);
    const later=injectCard(engine,NARN,catalogMap().get("fixture.event.gain-one")!,"discard");
    const record=engine.state.eventPlays.find(play=>play.sourceInstanceId===event.id)!;
    const counter=injectCard(engine,NARN,catalogMap().get("published.not-meant-to-be")!,"hand");
    must(chooseAction(engine,NARN,`play:${counter.id}`));if(engine.state.pending?.resume.flow==="target")must(play(engine,NARN,record.id));
    expect(engine.state.instances[enhancement.id].zone).toBe("support");
    expect(engine.state.instances[enhancement.id].attachedTo).toBe(s.human[0].id);
    expect(orderedDiscard(engine.state,NARN)).toEqual([counter.id,later.id]);
    expect(invariantProblems(engine.state)).toEqual([]);
  });

  it("restarts the second owner's choice without losing the first owner's accepted order",()=>{
    const s=discardCleanupSetup(true);reachDiscardCleanup(s);
    const first=s.engine.state.pending!;must(play(s.engine,first.chooserSeat,first.options[1].id));
    expect(s.engine.state.discardCommandContinuation!.discardAnswers).toHaveLength(1);
    const saved=JSON.parse(JSON.stringify(s.engine.snapshot())),clone=new Engine(saved.matchId,saved.manifest,[],1,s.engine["deps"],saved);
    for(const engine of [s.engine,clone]){const pending=engine.state.pending!;must(engine.apply(pending.chooserSeat,{matchId:engine.state.matchId,commandId:"second-owner-resume",expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[pending.options[1].id]}}));}
    expect(JSON.parse(JSON.stringify(clone.snapshot()))).toEqual(JSON.parse(JSON.stringify(s.engine.snapshot())));
    expect(clone.project(HUMAN)).toEqual(s.engine.project(HUMAN));expect(clone.project(NARN)).toEqual(s.engine.project(NARN));
  });

});
