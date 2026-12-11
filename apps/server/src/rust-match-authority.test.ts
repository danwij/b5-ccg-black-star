import { catalogMap, starterDeck } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import { expect, it, vi } from "vitest";
import { recordGame, ReplayStore } from "../../../tools/import/src/game-recording";
import { GameGateway } from "./gateway";
import { configureServerKernel } from "./kernel-backend";
import { MemoryMatchStore } from "./store";

const addon = process.env.B5_RUST_KERNEL_ADDON;

it("requires the resident addon only when selecting Rust match authority", () => {
  expect(configureServerKernel("typescript", undefined)).toEqual({ backend: "typescript" });
  expect(() => configureServerKernel("rust-resident", "")).toThrow("B5_RUST_KERNEL_ADDON");
  expect(() => configureServerKernel("rust-process", undefined, "")).toThrow("B5_RUST_ENGINE_SERVICE");
  expect(() => configureServerKernel("rust-process", undefined, "engine-service")).toThrow("absolute path");
});

it.skipIf(!addon)("draws privately from a mounted Crusade pile through the live Rust gateway", async () => {
  const catalog = catalogMap();
  const template = catalog.get("fixture.conflict.diplomacy")!;
  const supplies = Array.from({length:8}, (_, index) => {
    const id = `fixture.live-crusade-supply-${index}`;
    catalog.set(id, { ...template, id, identityKey:id, name:`Crusade Supply ${index}`, normalizedTraits:["Crusade"] });
    return { definitionId:id, count:3 };
  });
  const catalogOverride = vi.spyOn(await import("@b5/card-catalog"),"catalogMap").mockReturnValue(catalog);
  const store = new MemoryMatchStore();
  const typescriptApply = Engine.prototype.apply;
  let liveMatchId: string;
  const apply = vi.spyOn(Engine.prototype,"apply").mockImplementation(function (this: Engine, actor, command) {
    if (command.matchId===liveMatchId) throw new Error("Live gameplay reached the TypeScript command implementation");
    return typescriptApply.call(this,actor,command);
  });
  try {
    const {authority} = configureServerKernel("rust-resident",addon);
    const makeGateway = () => new GameGateway(store,undefined,undefined,undefined,authority);
    let gateway = makeGateway();
    const host = gateway.openSession("Human");
    const guest = gateway.openSession("Narn");
    const created = await gateway.handle(host.token,{type:"createLobby", displayName:"Human", race:"Human"});
    const lobbyId = created.direct.find(message=>message.type==="lobby")!.lobby.lobbyId;
    const joined = await gateway.handle(guest.token,{type:"joinLobby", lobbyId, displayName:"Narn", race:"Narn"});
    const matchId = joined.direct.find(message=>message.type==="lobby")!.lobby.matchId!;
    liveMatchId = matchId;
    let engine = gateway.engineForSeat(host.token)!;
    const hostDeck = starterDeck("Human",70);
    hostDeck.cards = [...hostDeck.cards,{definitionId:"published.a-crusade",count:1},...supplies];
    for (const [session,deck] of [[host,hostDeck],[guest,starterDeck("Narn",45)]] as const) {
      await gateway.handle(session.token,{type:"acknowledge",lobbyId});
      const submitted = await gateway.handle(session.token,{type:"submitDeck",lobbyId,deck});
      expect(submitted.direct).not.toContainEqual(expect.objectContaining({ok:false}));
    }
    const submit = (token: string, kind: string, args: Record<string,unknown>, commandId: string, expectedVersion=engine.state.version) => {
      const command = {matchId,commandId,expectedVersion,kind,args};
      return gateway.handle(token,{type:"submitCommand",command});
    };
    const project = async (token: string) => {
      const result = await gateway.handle(token,{type:"requestSnapshot",matchId});
      const view = result.projections.find(entry=>entry.token===token)?.message;
      if (view?.type!=="projection") throw new Error("Missing player projection");
      return view.observation;
    };
    const hostHand = (await project(host.token)).hand;
    const guestHand = (await project(guest.token)).hand;
    const viewRef = (hand: typeof hostHand, id: string) => {
      const card = hand.find(entry=>entry.definitionId===id);
      if (!card) throw new Error(`Missing submitted card ${id}`);
      return card.viewRef;
    };
    const opening = (hand: typeof hostHand, race: "human" | "narn") => ({
      ambassadorId:viewRef(hand,`fixture.${race}.ambassador`),
      otherIds:[
        viewRef(hand,race==="human"?"fixture.human.diplomat":"fixture.narn.diplomat"),
        viewRef(hand,`fixture.${race}.cruiser`),
        viewRef(hand,"fixture.event.gain-one"),
      ],
    });
    const selected = await submit(host.token,"selectOpening",{
      ...opening(hostHand,"human"),crusadeId:viewRef(hostHand,"published.a-crusade"),
    },"live-crusade-opening");
    expect(selected.direct).toContainEqual(expect.objectContaining({type:"commandResult",ok:true}));
    const pile = (await project(host.token)).pending!.decision!;
    expect((await project(guest.token)).pending!.decision).toBeNull();
    const answered = await submit(host.token,"submitChoice",{
      decisionId:pile.decisionId,optionIds:pile.options.slice(0,20).map(option=>option.id),
    },"live-crusade-pile");
    expect(answered.direct).toContainEqual(expect.objectContaining({type:"commandResult",ok:true}));
    const opened = await submit(guest.token,"selectOpening",opening(guestHand,"narn"),"live-crusade-guest-opening");
    expect(opened.direct).toContainEqual(expect.objectContaining({type:"commandResult",ok:true}));
    const checkpoint = engine.snapshot();
    expect(checkpoint.pending?.chooserSeat).toBe("seat-1");
    const [top,...remaining] = checkpoint.crusadeOrder["seat-1"];
    gateway = makeGateway();
    expect(await gateway.resume(matchId)).toBe(true);
    engine = gateway.engineForSeat(host.token)!;
    expect(engine.snapshot()).toEqual(checkpoint);
    const action = (await project(host.token)).pending!.decision!;
    const option = action.options.find(entry=>entry.id.startsWith("crusade-draw:"))!;
    const args = {decisionId:action.decisionId,optionIds:[option.id]};
    const result = await submit(host.token,"submitChoice",args,"live-crusade-draw");
    expect(result.direct).toContainEqual(expect.objectContaining({type:"commandResult",ok:true}));
    const retry = await submit(host.token,"submitChoice",args,"live-crusade-draw",checkpoint.version);
    expect(retry.direct.find(message=>message.type==="commandResult")).toEqual(
      result.direct.find(message=>message.type==="commandResult"),
    );
    expect(engine.state.version).toBe(checkpoint.version+1);
    expect(engine.state.crusadeOrder["seat-1"]).toEqual(remaining);
    expect(engine.state.deckOrder["seat-1"]).toEqual(checkpoint.deckOrder["seat-1"]);
    const definition = engine.state.instances[top].definitionId;
    expect((await project(host.token)).hand.some(card=>card.definitionId===definition)).toBe(true);
    const guestView = await project(guest.token);
    expect(guestView.factions.find(seat=>seat.seatId==="seat-1")?.crusadePile).toBe(remaining.length);
    expect(JSON.stringify(guestView)).not.toContain(definition);
    expect((await store.load(matchId))!.snapshot.crusadeOrder["seat-1"]).toEqual(remaining);
    expect(apply.mock.calls.some(([, command])=>command.matchId===matchId)).toBe(false);
  } finally {
    apply.mockRestore();
    catalogOverride.mockRestore();
  }
});

it.skipIf(!addon).each(["none", "ordinary", "sheridan", "gkar", "clark", "volunteer", "fleet"] as const)("runs native setup through the gateway (%s)", async (scenario) => {
  const replaceDeck = scenario === "ordinary" || scenario === "sheridan";
  const { authority } = configureServerKernel("rust-resident", addon);
  expect(authority).toBeTypeOf("function");
  const store = new MemoryMatchStore();
  const archive = new ReplayStore(":memory:");
  const typescriptApply = Engine.prototype.apply;
  let liveMatchId: string;
  const fallback = vi.spyOn(Engine.prototype, "apply").mockImplementation(function (this: Engine, actor, command) {
    if (command.matchId === liveMatchId) throw new Error("Live gameplay reached the TypeScript command implementation");
    return typescriptApply.call(this, actor, command);
  });
  try {
    const makeGateway = () => new GameGateway(store, (engine, seats) => {
      recordGame(engine, { store: archive, id: engine.state.matchId, source: "match", seats });
    }, undefined, undefined, authority);
    let gateway = makeGateway();
    const host = gateway.openSession("Human");
    const guest = gateway.openSession("Narn");
    const created = await gateway.handle(host.token, {
      type: "createLobby", displayName: "Human", race: "Human",
      ...(scenario==="clark"?{designations:["home-faction"]}:{}),
    });
    const lobby = created.direct.find(message => message.type === "lobby")!.lobby;
    const joined = await gateway.handle(guest.token, {
      type: "joinLobby", lobbyId: lobby.lobbyId, displayName: "Narn", race: "Narn",
    });
    const matchId = joined.direct.find(message => message.type === "lobby")!.lobby.matchId!;
    liveMatchId = matchId;
    let engine = gateway.engineForSeat(host.token)!;
    // Use the same public fixture seed as the differential runner.
    engine.state.randomState = 22;
    delete engine.state.privateRandom;
    const definition = catalogMap();
    const players = [
      [host, "Human", [scenario==="volunteer"?"fixture.human.zero-cost":"fixture.human.aide", "fixture.human.cruiser", "fixture.event.gain-one"]],
      [guest, "Narn", ["fixture.narn.diplomat", "fixture.narn.cruiser", scenario==="fleet"?"fixture.conflict.military":"fixture.event.babylon"]],
    ] as const;
    for (const [session, race, opening] of players) {
      if (session === guest) {
        const opened = engine.snapshot();
        expect(opened.openingsSelected["seat-1"]).toBe(true);
        expect(opened.acknowledged["seat-2"]).toBeUndefined();
        expect(opened.decksSubmitted["seat-2"]).toBeUndefined();
        gateway = makeGateway();
        expect(await gateway.resume(matchId)).toBe(true);
        engine = gateway.engineForSeat(guest.token)!;
        expect(engine.snapshot()).toEqual(opened);
        const preference = await gateway.handle(guest.token, { type: "setPreference", matchId, autoDeclineOptional: false });
        expect(preference.direct.some(message => message.type === "error")).toBe(false);
      }
      const acknowledge = await gateway.handle(session.token, { type: "acknowledge", lobbyId: lobby.lobbyId });
      expect(acknowledge.direct).not.toContainEqual(expect.objectContaining({ ok: false }));
      const deck = starterDeck(race, engine.state.manifest.deckMinimum);
      if (session === host && (scenario === "volunteer" || scenario === "fleet")) {
        // This seeded path isolates the character development actions.
        deck.cards = deck.cards.map(entry => entry.definitionId === "fixture.human.ministry"
          ? { ...entry, definitionId: "fixture.event.join-isa" }
          : entry.definitionId === "fixture.event.trade"
            ? { ...entry, definitionId: "fixture.human.mundane" } : entry);
      }
      const sheridan = session === host && scenario === "sheridan";
      const gkar = session === guest && scenario === "gkar";
      const clark = session === host && scenario === "clark";
      const specialAmbassador = sheridan ? "owner:198" : gkar ? "owner:565" : clark ? "owner:1692" : undefined;
      const starterAmbassador = `fixture.${race.toLowerCase()}.ambassador`;
      if (specialAmbassador) {
        deck.cards = deck.cards.map(entry => entry.definitionId === starterAmbassador
          ? { ...entry, definitionId: specialAmbassador } : entry);
      }
      if (clark) {
        deck.cards = deck.cards.flatMap(entry => entry.definitionId === "fixture.human.cruiser"
          ? [{...entry,count:entry.count-1},{definitionId:"owner:1130",count:1}] : [entry]);
      }
      const submission = await gateway.handle(session.token, {
        type: "submitDeck", lobbyId: lobby.lobbyId, deck,
      });
      expect(submission.direct).not.toContainEqual(expect.objectContaining({ ok: false }));
      const selectOpening = async (specialId?: string) => {
        const snapshot = await gateway.handle(session.token, { type: "requestSnapshot", matchId });
        const view = snapshot.projections.find(entry => entry.token === session.token)!.message;
        if (view.type !== "projection") throw new Error("Missing deck projection");
        const hand = view.observation.hand;
        const ambassadorId = specialId ?? starterAmbassador;
        const ambassador = hand.find(card => card.definitionId === ambassadorId)!;
        const openingIds = specialId==="owner:1692"
          ? ["fixture.human.aide","owner:1130","fixture.conflict.diplomacy"]
          : specialId ? [...opening, "fixture.conflict.diplomacy"] : opening;
        const otherIds = openingIds.map(id => hand.find(card => card.name === definition.get(id)?.name)!.viewRef);
        const selection = await gateway.handle(session.token, {
          type: "selectOpening", lobbyId: lobby.lobbyId, ambassadorId: ambassador.viewRef, otherIds,
        });
        expect(selection.direct).not.toContainEqual(expect.objectContaining({ ok: false }));
      };
      await selectOpening(specialAmbassador);
      if (session === host && replaceDeck) {
        const oldAmbassador = engine.state.factions[0].ambassadorInstanceId!;
        const bans = [...engine.state.bannedIdentityKeys];
        if (sheridan) {
          expect(engine.state.sinclairAssumedReplaced).toBe(true);
          expect(bans).toContain(definition.get("owner:731")!.identityKey);
        }
        const deck = starterDeck(race, engine.state.manifest.deckMinimum);
        const replaced = await gateway.handle(host.token, {
          type: "submitDeck", lobbyId: lobby.lobbyId, deck: { ...deck, cards: [...deck.cards].reverse() },
        });
        expect(replaced.direct).not.toContainEqual(expect.objectContaining({ ok: false }));
        expect(engine.state.openingsSelected["seat-1"]).toBe(false);
        expect(engine.state.instances[oldAmbassador]).toBeUndefined();
        gateway = makeGateway();
        expect(await gateway.resume(matchId)).toBe(true);
        engine = gateway.engineForSeat(host.token)!;
        await selectOpening();
        expect(engine.state.factions[0].ambassadorInstanceId).not.toBe(oldAmbassador);
        expect(engine.state.bannedIdentityKeys).toEqual(bans);
        if (sheridan) expect(engine.state.sinclairAssumedReplaced).toBe(true);
      }
    }
    if (scenario === "gkar" || scenario === "clark") {
      expect(engine.state.phase).toBe("conflict");
      const sessions = { "seat-1":host, "seat-2":guest };
      const choose = async (id: string, select: (id: string) => boolean) => {
        const pending = engine.state.pending!;
        const token = sessions[pending.chooserSeat as keyof typeof sessions].token;
        const reply = await gateway.handle(token,{type:"requestSnapshot",matchId});
        const view = reply.projections.find(entry=>entry.token===token)?.message;
        if (view?.type!=="projection") throw new Error("Missing action projection");
        const decision = view.observation.pending!.decision!;
        const option = decision.options.find(option=>select(option.id))!;
        const outcome = await gateway.handle(token,{type:"submitCommand",command:{
          matchId,commandId:id,expectedVersion:engine.state.version,kind:"submitChoice",
          args:{decisionId:decision.decisionId,optionIds:[option.id]},
        }});
        expect(outcome.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      };
      const actorIndex = scenario==="clark"?0:1;
      await choose("live-ambassador-declares",id=>id.startsWith("declare:"));
      expect(engine.state.phase).toBe("action");
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(guest.token)!;
      await choose("live-ambassador-peer-passes",id=>id==="pass");
      if (scenario==="clark") {
        const coup = Object.values(engine.state.instances).find(card=>card.definitionId==="owner:1130")!;
        expect(engine.state.factions[actorIndex].unrest).toBe(2);
        const decision = engine.state.pending!;
        const option = `sponsor:${coup.id}`;
        expect(decision.options.some(entry=>entry.id===option)).toBe(false);
        const version = engine.state.version;
        const refused = await gateway.handle(host.token,{type:"submitCommand",command:{
          matchId,commandId:"live-clark-coup-blocked",expectedVersion:version,kind:"submitChoice",
          args:{decisionId:decision.decisionId,optionIds:[option]},
        }});
        expect(refused.direct.find(message=>message.type==="commandResult"))
          .toMatchObject({ok:false,error:"That is not a legal choice."});
        expect(engine.state.version).toBe(version);
        expect(engine.state.instances[coup.id].zone).toBe("hand");
      }
      await choose("live-ambassador-supports",id=>id.startsWith("support:"));
      const source = engine.state.factions[actorIndex].ambassadorInstanceId!;
      expect(engine.state.instances[source]).toMatchObject({
        definitionId:scenario==="clark"?"owner:1692":"owner:565",rotated:true,
      });
      expect(engine.state.conflicts[0].commitments[0]).toMatchObject({instanceId:source,role:"support"});
      expect(fallback.mock.calls.some(([, command])=>command.matchId===matchId)).toBe(false);
      return;
    }
    if (scenario!=="fleet") expect(engine.state.phase).toBe("action");
    if (scenario==="fleet") {
      const answer = async (commandId: string, option?: string) => {
        const pending = engine.state.pending!;
        const token = pending.chooserSeat==="seat-1" ? host.token : guest.token;
        const choice = option ?? (pending.kind==="action" ? "pass" : pending.kind==="discard" ? "none" : "decline");
        const result = await gateway.handle(token,{type:"submitCommand",command:{
          matchId,commandId,expectedVersion:engine.state.version,
          kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[choice]},
        }});
        expect(result.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      };
      const advanceToHostDecision = async (turn: number, kind: "action" | "sustain" = "action") => {
        for (let i=0;engine.state.turn<turn || engine.state.pending?.kind!==kind || engine.state.pending.chooserSeat!=="seat-1";i++) {
          expect(i).toBeLessThan(12);
          await answer("live-fleet-advance-"+turn+"-"+i);
        }
        expect(engine.state.turn).toBe(turn);
      };
      await advanceToHostDecision(2);
      const fleet = Object.values(engine.state.instances).find(card=>card.ownerSeat==="seat-1"
        && card.definitionId==="fixture.human.cruiser" && card.zone==="hand")!;
      const result = await gateway.handle(host.token,{type:"submitCommand",command:{
        matchId,commandId:"live-sponsor-fleet-turn-two",expectedVersion:engine.state.version,
        kind:"sponsor",args:{instanceId:fleet.id},
      }});
      expect(result.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      await advanceToHostDecision(3);
      const leader = engine.state.factions[0].ambassadorInstanceId!;
      const lead = {type:"submitCommand" as const,command:{
        matchId,commandId:"live-lead-sponsored-fleet",expectedVersion:engine.state.version,kind:"lead",
        args:{characterId:leader,fleetId:fleet.id},
      }};
      const applied = await gateway.handle(host.token,lead);
      const receipt = applied.direct.find(message=>message.type==="commandResult");
      expect(receipt).toMatchObject({ok:true});
      expect(engine.state.instances[leader]).toMatchObject({leaderOf:fleet.id,rotated:true,sustainLeadership:true});
      expect(engine.state.instances[fleet.id]).toMatchObject({zone:"support",rotated:false,sponsoredAtTurn:2});
      const saved = engine.snapshot();
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      const retry = await gateway.handle(host.token,lead);
      expect(retry.direct.find(message=>message.type==="commandResult")).toEqual(receipt);
      expect(engine.snapshot()).toEqual(saved);
      await advanceToHostDecision(4,"sustain");
      const ready = engine.snapshot();
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      expect(engine.snapshot()).toEqual(ready);
      expect(engine.state.pending?.options.find(option=>option.id==="sustain:"+leader))
        .toMatchObject({leadershipSustain:{sourceRef:leader,fleets:[{targetRef:fleet.id,atRiskWithoutLeadership:false}]}});
      const sustain = {type:"submitCommand" as const,command:{
        matchId,commandId:"live-sustain-fleet-leadership",expectedVersion:engine.state.version,
        kind:"submitChoice",args:{decisionId:engine.state.pending!.decisionId,optionIds:["sustain:"+leader]},
      }};
      const sustained = await gateway.handle(host.token,sustain);
      const sustainReceipt = sustained.direct.find(message=>message.type==="commandResult");
      expect(sustainReceipt).toMatchObject({ok:true});
      expect(engine.state.instances[leader]).toMatchObject({leaderOf:fleet.id,rotated:true,sustainLeadership:true});
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      expect((await gateway.handle(host.token,sustain)).direct.find(message=>message.type==="commandResult")).toEqual(sustainReceipt);
      expect(engine.state.instances[leader]).toMatchObject({leaderOf:fleet.id,rotated:true,sustainLeadership:true});
      if (engine.state.pending?.chooserSeat==="seat-1") await answer("live-fleet-host-decline");
      const military = Object.values(engine.state.instances).find(card=>card.ownerSeat==="seat-2"
        && card.zone==="hand" && card.definitionId==="fixture.conflict.military")!;
      await answer("live-fleet-military-declare","declare:"+military.id);
      const conflict = engine.state.conflicts.at(-1)!;
      expect(conflict).toMatchObject({type:"military",status:"initiated",targetFactionSeat:"seat-1"});
      await advanceToHostDecision(4);
      const option = "support:"+fleet.id+":"+conflict.id;
      expect(engine.state.pending?.options.find(entry=>entry.id===option)).toMatchObject({participationStrength:4});
      await answer("live-fleet-military-support",option);
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      expect(engine.state.conflicts.at(-1)?.commitments.map(entry=>[entry.instanceId,entry.role]))
        .toEqual([[fleet.id,"support"],[leader,"leader"]]);
      for (let i=0;engine.state.phase==="action";i++) {
        expect(i).toBeLessThan(3);
        await answer("live-fleet-military-pass-"+i);
      }
      expect(engine.state.conflicts.at(-1)).toMatchObject({status:"resolved",support:4,won:true,rewardThresholdMet:false});
      expect(fallback.mock.calls.some(([, command])=>command.matchId===matchId)).toBe(false);
      return;
    }
    if (scenario==="volunteer") {
      const actor = engine.state.factions[0];
      const target = Object.values(engine.state.instances).find(card=>card.definitionId==="fixture.human.zero-cost" && card.zone==="hand")!;
      const request = {type:"submitCommand" as const,command:{
        matchId,commandId:"live-free-sponsorship",expectedVersion:engine.state.version,kind:"sponsor",
        args:{instanceId:target.id},
      }};
      const result = await gateway.handle(host.token,request);
      expect(result.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      expect(engine.state.instances[target.id]).toMatchObject({zone:"support",entryGeneration:2,rotated:false});
      expect(engine.state.instances[actor.ambassadorInstanceId!].rotated).toBe(true);
      expect(engine.state.factions[0].appliedInfluence).toBe(0);
      expect(engine.state.paymentReceipts??[]).toEqual([]);
      expect(engine.state.pending?.kind).toBe("response");
      const checkpoint = engine.snapshot();
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      expect(engine.snapshot()).toEqual(checkpoint);
      const retry = await gateway.handle(host.token,request);
      expect(retry.direct.find(message=>message.type==="commandResult"))
        .toEqual(result.direct.find(message=>message.type==="commandResult"));
      for (const session of [host,guest]) {
        const pending = engine.state.pending!;
        expect(pending.kind).toBe("response");
        const answer = await gateway.handle(session.token,{type:"submitCommand",command:{
          matchId,commandId:`live-response-${pending.chooserSeat}`,expectedVersion:engine.state.version,
          kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:["decline"]},
        }});
        expect(answer.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      }
      expect(engine.state.pending).toMatchObject({kind:"action",chooserSeat:"seat-2"});
      for (let i=0;engine.state.turn===1;i++) {
        expect(i).toBeLessThan(8);
        const pending = engine.state.pending!;
        const token = pending.chooserSeat==="seat-1" ? host.token : guest.token;
        const option = pending.kind==="action" ? "pass" : pending.kind==="discard" ? "none" : "decline";
        const applied = await gateway.handle(token,{type:"submitCommand",command:{
          matchId,commandId:"live-sponsorship-turn-one-"+i,expectedVersion:engine.state.version,
          kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[option]},
        }});
        expect(applied.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      }
      expect(engine.state.turn).toBe(2);
      expect(engine.state.instances[target.id]).toMatchObject({
        zone:"support",entryGeneration:2,beginningTurnPsi:{turn:2,generation:2,value:0},
      });
      expect(engine.state.instances[actor.ambassadorInstanceId!].rotated).toBe(false);
      const readyCheckpoint = engine.snapshot();
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      expect(engine.snapshot()).toEqual(readyCheckpoint);
      for (let i=0;engine.state.pending?.kind!=="action" || engine.state.pending.chooserSeat!=="seat-1";i++) {
        expect(i).toBeLessThan(4);
        const pending = engine.state.pending!;
        const token = pending.chooserSeat==="seat-1" ? host.token : guest.token;
        const applied = await gateway.handle(token,{type:"submitCommand",command:{
          matchId,commandId:"live-promotion-ready-"+i,expectedVersion:engine.state.version,
          kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[pending.kind==="declare"?"decline":"pass"]},
        }});
        expect(applied.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      }
      const promotion = {type:"submitCommand" as const,command:{
        matchId,commandId:"live-promote-volunteer",expectedVersion:engine.state.version,
        kind:"promote",args:{instanceId:target.id},
      }};
      const resultPromotion = await gateway.handle(host.token,promotion);
      expect(resultPromotion.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      expect(engine.state.instances[target.id]).toMatchObject({zone:"innerCircle",entryGeneration:2,rowRevision:1});
      expect(engine.state.factions[0].appliedInfluence).toBe(1);
      const promoted = engine.snapshot();
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      const promotionRetry = await gateway.handle(host.token,promotion);
      expect(promotionRetry.direct.find(message=>message.type==="commandResult"))
        .toEqual(resultPromotion.direct.find(message=>message.type==="commandResult"));
      expect(engine.snapshot()).toEqual(promoted);
      for (let i=0;engine.state.turn<3 || engine.state.pending?.kind!=="action" || engine.state.pending.chooserSeat!=="seat-1";i++) {
        expect(i).toBeLessThan(10);
        const pending = engine.state.pending!;
        const token = pending.chooserSeat==="seat-1" ? host.token : guest.token;
        const option = pending.kind==="action" ? "pass" : pending.kind==="discard" ? "none" : "decline";
        const answer = await gateway.handle(token,{type:"submitCommand",command:{
          matchId,commandId:"live-build-ready-"+i,expectedVersion:engine.state.version,
          kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[option]},
        }});
        expect(answer.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      }
      expect(engine.state.turn).toBe(3);
      const openPick = await gateway.handle(host.token,{type:"submitCommand",command:{
        matchId,commandId:"live-open-build-pick",expectedVersion:engine.state.version,kind:"build",args:{},
      }});
      expect(openPick.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      expect(engine.state.pending?.resume.flow).toBe("build-pick");
      const pick = engine.snapshot();
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      expect(engine.snapshot()).toEqual(pick);
      const build = await gateway.handle(host.token,{type:"submitCommand",command:{
        matchId,commandId:"live-build-with-volunteer",expectedVersion:engine.state.version,kind:"submitChoice",
        args:{decisionId:engine.state.pending!.decisionId,optionIds:[target.id]},
      }});
      expect(build.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      expect(engine.state.instances[target.id].rotated).toBe(true);
      expect(engine.state.instances[actor.ambassadorInstanceId!].rotated).toBe(false);
      expect(engine.state.paymentReceipts?.at(-1)).toMatchObject({characterId:target.id,characterGeneration:2,amount:3});
      for (let i=0;engine.state.turn<4 || engine.state.pending?.kind!=="action" || engine.state.pending.chooserSeat!=="seat-1";i++) {
        expect(i).toBeLessThan(10);
        const pending = engine.state.pending!;
        const token = pending.chooserSeat==="seat-1" ? host.token : guest.token;
        const option = pending.kind==="action" ? "pass" : pending.kind==="discard" ? "none" : "decline";
        const answer = await gateway.handle(token,{type:"submitCommand",command:{
          matchId,commandId:"live-later-sponsor-ready-"+i,expectedVersion:engine.state.version,
          kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[option]},
        }});
        expect(answer.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      }
      expect(engine.state.turn).toBe(4);
      const envoy = Object.values(engine.state.instances).find(card=>card.definitionId==="fixture.human.ability-four" && card.zone==="hand")!;
      const sponsor = await gateway.handle(host.token,{type:"submitCommand",command:{
        matchId,commandId:"live-later-sponsor-picker",expectedVersion:engine.state.version,
        kind:"sponsor",args:{instanceId:envoy.id},
      }});
      expect(sponsor.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      expect(engine.state.pending?.kind).toBe("sponsor-pick");
      const sponsorCheckpoint = engine.snapshot();
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      expect(engine.snapshot()).toEqual(sponsorCheckpoint);
      const place = await gateway.handle(host.token,{type:"submitCommand",command:{
        matchId,commandId:"live-sponsor-with-volunteer",expectedVersion:engine.state.version,kind:"submitChoice",
        args:{decisionId:engine.state.pending!.decisionId,optionIds:[target.id]},
      }});
      expect(place.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      expect(engine.state.instances[envoy.id]).toMatchObject({sponsoredAtTurn:4,zone:"support",entryGeneration:2});
      expect(engine.state.paymentReceipts?.at(-1)).toMatchObject({characterId:target.id,characterGeneration:2,amount:1});
      expect(engine.state.pending?.kind).toBe("response");
      for (let i=0;engine.state.turn<5 || engine.state.pending?.kind!=="action" || engine.state.pending.chooserSeat!=="seat-1";i++) {
        expect(i).toBeLessThan(12);
        const pending = engine.state.pending!;
        const token = pending.chooserSeat==="seat-1" ? host.token : guest.token;
        const option = pending.kind==="action" ? "pass" : pending.kind==="discard" ? "none" : "decline";
        const answer = await gateway.handle(token,{type:"submitCommand",command:{
          matchId,commandId:"live-multi-promotion-ready-"+i,expectedVersion:engine.state.version,
          kind:"submitChoice",args:{decisionId:pending.decisionId,optionIds:[option]},
        }});
        expect(answer.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      }
      expect(engine.state.turn).toBe(5);
      const openPromotion = await gateway.handle(host.token,{type:"submitCommand",command:{
        matchId,commandId:"live-open-multi-promotion",expectedVersion:engine.state.version,
        kind:"promote",args:{instanceId:envoy.id},
      }});
      expect(openPromotion.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      expect(engine.state.pending?.resume.mode).toBe("promote");
      const promotionPicker = engine.snapshot();
      gateway = makeGateway();
      expect(await gateway.resume(matchId)).toBe(true);
      engine = gateway.engineForSeat(host.token)!;
      expect(engine.snapshot()).toEqual(promotionPicker);
      const promotedEnvoy = await gateway.handle(host.token,{type:"submitCommand",command:{
        matchId,commandId:"live-promote-with-volunteer",expectedVersion:engine.state.version,
        kind:"submitChoice",args:{decisionId:engine.state.pending!.decisionId,optionIds:[target.id]},
      }});
      expect(promotedEnvoy.direct.find(message=>message.type==="commandResult")).toMatchObject({ok:true});
      expect(engine.state.instances[envoy.id]).toMatchObject({zone:"innerCircle",entryGeneration:2,rowRevision:1});
      expect(engine.state.paymentReceipts?.at(-1)).toMatchObject({characterId:target.id,characterGeneration:2,amount:3});
      expect(fallback.mock.calls.some(([, command])=>command.matchId===matchId)).toBe(false);
      return;
    }
    const spectator = await gateway.handle(host.token, { type: "spectate", matchId });
    const spectatorView = spectator.direct.find(message => message.type === "projection")!;
    expect(spectatorView.observation.hand).toEqual([]);
    expect(spectatorView.observation.pending?.decision?.options).toEqual([]);

    const sessions = { "seat-1": host, "seat-2": guest };
    const activeToken = () => sessions[engine.state.pending!.chooserSeat as keyof typeof sessions].token;
    const beforeUnsupported = engine.snapshot();
    const unsupported = await gateway.handle(activeToken(), { type: "submitCommand", command: {
      matchId, commandId: "unimplemented-command", expectedVersion: engine.state.version, kind: "unsupported-test-command", args: {},
    } });
    expect(unsupported.direct).toContainEqual(expect.objectContaining({
      type: "commandResult", ok: false, error: "That command is not available.",
    }));
    // As in TypeScript, a refused command leaves the table unchanged apart from its receipt.
    expect({ ...engine.snapshot(), receipts: undefined }).toEqual({ ...beforeUnsupported, receipts: undefined });
    const staleRequest = { type: "submitCommand" as const, command: {
      matchId, commandId: "live-resident-stale", expectedVersion: engine.state.version - 1, kind: "pass", args: {},
    } };
    const stale = await gateway.handle(activeToken(), staleRequest);
    expect(stale.direct.find(message => message.type === "commandResult")).toMatchObject({ ok: false, version: engine.state.version });
    expect((await store.load(matchId))!.snapshot.receipts[staleRequest.command.commandId].error?.code).toBe("stale-version");

    let restarted = false;
    let playedBabylon = false;
    for (let i=0;engine.state.status !== "finished";i++) {
      expect(i).toBeLessThan(30);
      const token = activeToken();
      const observation = await gateway.handle(token, { type: "requestSnapshot", matchId });
      const message = observation.projections.find(entry => entry.token === token)!.message;
      if (message.type !== "projection") throw new Error("Missing action projection");
      const current = message.observation.pending!.decision!;
      const choice: string = current.kind === "declare" || current.kind === "buy" ? "decline"
        : current.kind === "discard" ? "none"
        : current.chooserSeat === "seat-2" && engine.state.turn < 3 && current.options.some(option => option.id === "build")
          ? "build"
          : current.chooserSeat === "seat-2" && engine.state.turn === 3 && !playedBabylon
            ? current.options.find(option => option.label.startsWith("Play Fixture Babylon Rising"))!.id : "pass";
      playedBabylon ||= choice.startsWith("play:");
      const request = { type: "submitCommand" as const, command: {
        matchId, commandId: `live-resident-${i}`, expectedVersion: engine.state.version,
        kind: "submitChoice", args: { decisionId: current.decisionId, optionIds: [choice] },
      } };
      const applied = await gateway.handle(token, request);
      const receipt = applied.direct.find(message => message.type === "commandResult");
      expect(receipt).toMatchObject({ ok: true });
      if (replaceDeck) {
        expect(engine.state.status).toBe("playing");
        expect(fallback.mock.calls.some(([, command]) => command.matchId === matchId)).toBe(false);
        return;
      }
      if (!restarted && engine.state.turn === 2) {
        const checkpoint = await store.load(matchId);
        expect(checkpoint).toBeTruthy();
        gateway = makeGateway();
        gateway.ensureSession(token, "Returning player");
        const resumed = await gateway.handle(token, { type: "requestSnapshot", matchId });
        expect(resumed.direct.some(message => message.type === "error")).toBe(false);
        engine = gateway.engineForSeat(token)!;
        expect(engine.snapshot()).toEqual(checkpoint!.snapshot);
        const retry = await gateway.handle(token, request);
        expect(retry.direct.find(message => message.type === "commandResult")).toEqual(receipt);
        expect(engine.state.version).toBe(checkpoint!.version);
        restarted = true;
      }
    }
    expect(restarted).toBe(true);
    expect(engine.state.turn).toBe(3);
    expect(engine.state.winners).toEqual([{ seatId: "seat-2", method: "babylon-5" }]);
    expect((await store.load(matchId))!.snapshot.winners).toEqual(engine.state.winners);
    const recording = archive.summary(matchId)!;
    expect(recording.status).toBe("finished");
    expect(recording.lastSequence).toBe(engine.state.version);
    expect(archive.frames(matchId, recording.lastSequence-1)[0].observation.winners).toEqual(engine.state.winners);
    expect(fallback.mock.calls.some(([, command]) => command.matchId === matchId)).toBe(false);
  } finally {
    fallback.mockRestore();
    archive.close();
  }
});
