import { getCardStyle } from "../card-style";
import { describe, expect, it, vi } from "vitest";
import {getCardTextOutline} from "../card-text-outline";
import {getCardTextTexture} from "../card-text-texture";
import { StackPanel, ScrollViewer } from "@babylonjs/gui";
import { NullEngine, Scene, StandardMaterial } from "@babylonjs/core";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { matchPresentation } from "./match-presentation";
import { visualCardPose } from "./placement-geometry";
import { frameCamera, pileExtraHeight } from "./poses";
import { TablePreviewScreen } from "./table-preview-screen";
import * as cardTextures from "./card-textures";

function card(viewRef: string, controllerSeat: string, zone: PublicCard["zone"], extra: Partial<PublicCard> = {}): PublicCard {
  return { viewRef, controllerSeat, ownerSeat: controllerSeat, name: viewRef, primaryType: "character", zone,
    marks: {}, rotated: false, neutralized: false, normalDamage: 0, severeDamage: 0, hidden: false, ...extra };
}
function observation(): SeatObservation {
  return { recipient: "you", hand: [card("hand", "you", "hand")],
    cards: [card("ambassador", "you", "innerCircle"), card("support", "you", "support"), card("opponent", "other", "support"),
      card("third", "third", "support"), card("secret", "other", "hand", { hidden: true }), card("concealed", "other", "support", { hidden: true })],
    factions: [{ seatId: "you", ambassadorViewRef: "ambassador", race: "Human" }, { seatId: "other", race: "Narn" }, { seatId: "third", race: "Centauri" }],
    opponentHandCounts: { other: 4, third: 2 }, deckCounts: { you: 42, other: 38, third: 20 },
    globals: { babylon5Influence: 7, shadowInfluence: 2, vorlonInfluence: 3 },
  } as unknown as SeatObservation;
}
describe("live match presentation", () => {
  it("assigns hand positions by type, cost, name and stable reference, leaving the observation intact", () => {
    const input = observation();
    const held = (id: string, name: string, primaryType: PublicCard["primaryType"], printedCost: number | null) =>
      card(id, "you", "hand", { name, primaryType, printedCost });
    input.hand = [
      held("absent", "A", "character", null), held("character-z", "Z", "character", 0),
      held("copy-b", "Same", "character", 0), held("agenda", "Z", "agenda", 4),
      held("copy-a", "Same", "character", 0),
    ];
    input.cards.unshift(input.hand[0]);
    const ordered = matchPresentation(input, []).state.cards.filter(card => card.zone === "hand" && card.seat === "player");
    expect(ordered.map(card => [card.instanceId, card.order]))
      .toEqual([["agenda", 0], ["copy-a", 1], ["copy-b", 2], ["character-z", 3], ["absent", 4]]);
    expect(input.hand[0].viewRef).toBe("absent");
  });
  it.each([false,true])("keeps Forced Impairment on its visible or concealed agenda rather than its old conflict position (hidden %s)",hidden=>{
    const input=observation();
    const agendaRef=hidden?"secret-agenda":"agenda";
    input.cards.push(card(agendaRef,"other","agenda",{primaryType:"agenda",hidden}),card("forced","you","support",{primaryType:"conflict",attachedTo:agendaRef}));
    input.conflicts=[{id:"old-conflict",cardViewRef:"forced",status:"resolved"}] as SeatObservation["conflicts"];
    const view=matchPresentation(input,[]),child=view.state.cards.find(card=>card.instanceId==="forced")!;
    expect(child.attachedTo).toBe(agendaRef);expect(child.placementArea).not.toBe("conflict");
    const camera=frameCamera("medium",16/9),parentPose=visualCardPose(view.state,agendaRef,camera),childPose=visualCardPose(view.state,"forced",camera);
    expect(Math.abs(parentPose.position.x-childPose.position.x)).toBeLessThan(0.4);
    expect(Math.abs(parentPose.position.z-childPose.position.z)).toBeLessThan(0.4);
    const again=matchPresentation(JSON.parse(JSON.stringify(input)),[]);
    expect(visualCardPose(again.state,"forced",camera)).toEqual(childPose);
  });
  it("follows the host's displayed faction when browsing opponents, including enemy-controlled attachments",()=>{
    const input=observation();
    input.cards.push(card("agenda-third","third","agenda",{primaryType:"agenda"}),card("forced","you","support",{primaryType:"conflict",attachedTo:"agenda-third"}),card("enemy-attachment","third","support",{primaryType:"enhancement",attachedTo:"ambassador"}));
    const normal=matchPresentation(input,[]);
    expect(normal.state.cards.some(card=>card.instanceId==="forced")).toBe(false);
    expect(normal.state.cards.some(card=>card.instanceId==="enemy-attachment")).toBe(true);
    expect(matchPresentation(input,[],"third").state.cards.find(card=>card.instanceId==="forced")?.attachedTo).toBe("agenda-third");
  });
  it("makes an announced off-board question source previewable without moving it onto the table", () => {
    const input=observation(),source=card("announced","you","discard");
    input.pending={decisionId:"question",chooserSeat:"you",youAreChooser:true,publicPrompt:"Choose",decision:{decisionId:"question",kind:"target",chooserSeat:"you",prompt:"Choose",optional:false,min:1,max:1,options:[],sourceCard:source}};
    const result=matchPresentation(input,[]);
    expect(result.faces.some(face=>face.id==="announced")).toBe(true);
    expect(result.publicCards.get("announced")).toBe(source);
    expect(result.state.cards.some(card=>card.instanceId==="announced")).toBe(false);
  });

  it("includes legal targets from other opponents only for the active chooser", () => {
    const input = observation();
    input.pending = { decision: { kind: "target", chooserSeat: "you", prompt: "Choose a character",
      options: [{ id: "target:third", label: "Third character", targetRefs: ["third"] }] } } as SeatObservation["pending"];
    expect(matchPresentation(input, []).state.cards.some(card => card.instanceId === "third")).toBe(true);
    input.pending!.decision!.chooserSeat = "other";
    expect(matchPresentation(input, []).state.cards.some(card => card.instanceId === "third")).toBe(false);
    input.pending = null;
    expect(matchPresentation(input, []).state.cards.some(card => card.instanceId === "third")).toBe(false);
  });

  it("restores a retired opponent face before mesh creation and repaints it when effective text changes",async()=>{
    const render=vi.spyOn(cardTextures,"renderFaceCanvases").mockResolvedValue(new Map());
    try {
      const screen=new TablePreviewScreen({} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
      const input=observation(),initial=matchPresentation(input,[]),next=matchPresentation(input,[],"third");
      Reflect.set(screen,"state",initial.state);Reflect.set(screen,"scene",{});
      for(const face of initial.faces){Reflect.get(screen,"faces").set(face.id,face);Reflect.get(screen,"faceCanvases").set(face.id,{});}
      Reflect.set(screen,"applyPose",vi.fn());Reflect.set(screen,"syncView",vi.fn());
      const face=next.faces.find(face=>face.id==="third")!,canvas={width:768,height:1100} as HTMLCanvasElement;
      Reflect.get(screen,"inactiveFaces").park(face.id,JSON.stringify([face,getCardTextOutline(),getCardTextTexture(),getCardStyle()]),canvas);
      const build=vi.fn(()=>expect(Reflect.get(screen,"faceCanvases").get("third")).toBe(canvas));Reflect.set(screen,"buildCards",build);
      const live=(presentation:typeof initial)=>({presentation,status:"",actions:[],onAction(){},onCard(){}});
      await screen.updateLive(live(next));expect(build).toHaveBeenCalledOnce();expect(render).not.toHaveBeenCalled();
      input.cards.find(card=>card.viewRef==="third")!.text="Changed effective text";
      await screen.updateLive(live(matchPresentation(input,[],"third")));expect(render).toHaveBeenCalledOnce();
    } finally {render.mockRestore();}
  });

  it("abandons stale uploads between task boundaries and does not mark unpainted faces current", async () => {
    let clock=0;const timing=vi.spyOn(performance,"now").mockImplementation(()=>clock+=10);
    let continueUpload!: () => void;
    const task = vi.spyOn(cardTextures, "yieldTableWork").mockImplementation(() => new Promise(resolve => { continueUpload = resolve; }));
    const render = vi.spyOn(cardTextures, "renderFaceCanvases").mockResolvedValue(new Map([["ambassador", {} as HTMLCanvasElement],["support", {} as HTMLCanvasElement]]));
    try {
      const screen = new TablePreviewScreen({} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
      const first = matchPresentation(observation(), []);
      Reflect.set(screen,"state",first.state); Reflect.set(screen,"scene",{});
      Reflect.set(screen,"buildCards",vi.fn()); Reflect.set(screen,"applyPose",vi.fn()); Reflect.set(screen,"syncView",vi.fn());
      const old = screen.updateLive({presentation:first,status:"",actions:[],onAction(){},onCard(){}});
      await vi.waitFor(()=>expect(task).toHaveBeenCalledOnce());
      expect(Reflect.get(screen,"cachedFaces").has("support")).toBe(false);
      render.mockResolvedValueOnce(new Map());
      const next = observation();next.cards=[];next.hand=[];const latest=matchPresentation(next,[]);
      await screen.updateLive({presentation:latest,status:"",actions:[],onAction(){},onCard(){}});
      continueUpload();await old;
      expect(Reflect.get(screen,"cachedFaces").has("support")).toBe(false);
      expect(Reflect.get(screen,"state").cards).toEqual(latest.state.cards);
    } finally { task.mockRestore();render.mockRestore();timing.mockRestore(); }
  });

  it("shares immutable geometry without sharing card identity, picking, transforms or disposal", () => {
    const engine = new NullEngine(); const scene = new Scene(engine);
    try {
      const screen = new TablePreviewScreen({} as HTMLCanvasElement, {onExit(){},onAccessibility(){},onContextLost(){}});
      const material = new StandardMaterial("test", scene);
      const make = (id: string) => Reflect.get(screen, "makeCard").call(screen, scene, id, material, material, material, material, null);
      const a = make("a"), b = make("b");
      expect(a.edge.geometry).toBe(b.edge.geometry); expect(a.front.geometry).toBe(b.front.geometry); expect(a.front.geometry).toBe(a.back.geometry);
      expect(a.root).not.toBe(b.root); expect(a.edge.metadata).toEqual({cardId:"a"}); expect(b.front.metadata).toEqual({cardId:"b"});
      expect(a.edge.isEnabled()).toBe(true); expect(a.front.isPickable).toBe(true); expect(a.outline.isEnabled()).toBe(false); expect(a.outline.isPickable).toBe(false);
      a.root.position.x = 5; expect(b.root.position.x).toBe(0);
      a.root.dispose(); expect(b.front.geometry.isDisposed()).toBe(false); expect(b.front.isEnabled()).toBe(true);
      b.root.dispose(); const c = make("c"); expect(c.front.geometry.isDisposed()).toBe(false);
      expect(scene.geometries).toHaveLength(3);
    } finally { scene.dispose(); engine.dispose(); }
  });

  it("retains the local phone hand controls when following another opponent, and updates changed hands", async () => {
    const render = vi.spyOn(cardTextures, "renderFaceCanvases").mockResolvedValue(new Map());
    try {
    const screen = new TablePreviewScreen({} as HTMLCanvasElement, {onExit(){},onAccessibility(){},onContextLost(){}});
    const input = observation(), initial = matchPresentation(input, []);
    const stack = new StackPanel("hand"), scroll = new ScrollViewer("hand-scroll");
    Reflect.set(screen, "scene", {}); Reflect.set(screen, "state", initial.state);
    Reflect.set(screen, "handStack", stack); Reflect.set(screen, "handScroll", scroll);
    Reflect.set(screen, "chromeLayout", () => ({compact:true,panel:{h:300,w:390},headerHeight:88}));
    Reflect.set(screen, "buildCards", vi.fn()); Reflect.set(screen, "applyPose", vi.fn());
    Reflect.set(screen, "syncView", () => Reflect.get(screen, "syncHandTray").call(screen));
    for (const face of [...initial.faces, ...matchPresentation(input, [], "third").faces]) Reflect.get(screen, "faces").set(face.id, face);
    const live = (presentation: typeof initial) => ({presentation,status:"",actions:[],onAction(){},onCard(){}});
    await screen.updateLive(live(initial));
    const tile = Reflect.get(screen, "handButtons").get("inspect:hand"); expect(tile).toBeDefined();
    await screen.updateLive(live(matchPresentation(input, [], "third")));
    expect(Reflect.get(screen, "handButtons").get("inspect:hand")).toBe(tile);
    input.hand = [];
    await screen.updateLive(live(matchPresentation(input, [], "third")));
    expect(Reflect.get(screen, "handButtons").has("inspect:hand")).toBe(false);
    stack.dispose(); scroll.dispose();
    } finally { render.mockRestore(); }
  });

  it("refreshes cached-board controls once, and refreshes new face thumbnails after painting", async () => {
    let finish!: (value: Map<string, HTMLCanvasElement>) => void;
    const render = vi.spyOn(cardTextures, "renderFaceCanvases").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    try {
      const screen = new TablePreviewScreen({} as HTMLCanvasElement, {onExit(){},onAccessibility(){},onContextLost(){}});
      const initial = matchPresentation(observation(), []);
      Reflect.set(screen, "scene", {}); Reflect.set(screen, "state", initial.state);
      for (const face of initial.faces) Reflect.get(screen, "faces").set(face.id, face);
      Reflect.set(screen, "buildCards", vi.fn()); Reflect.set(screen, "applyPose", vi.fn());
      const sync = vi.fn(); Reflect.set(screen, "syncView", sync);
      const live = (presentation: typeof initial) => ({presentation,status:"",actions:[],onAction(){},onCard(){}});
      await screen.updateLive(live(initial));
      expect(sync).toHaveBeenCalledOnce(); expect(render).not.toHaveBeenCalled();
      sync.mockClear();
      const changed = observation(); changed.cards[0]!.text = "Updated effective rules";
      const pending = screen.updateLive(live(matchPresentation(changed, [])));
      expect(sync).toHaveBeenCalledOnce();
      finish(new Map([["ambassador", {} as HTMLCanvasElement]])); await pending;
      expect(sync).toHaveBeenCalledTimes(2);
      expect(Reflect.get(screen, "faceCanvases").has("ambassador")).toBe(true);
    } finally { render.mockRestore(); }
  });

  it("does not regenerate a conflict face when only public standing changes",()=>{
    const input=observation();
    input.cards.push(card("standing", "you", "support", {primaryType:"conflict",name:"Conflict",text:"Printed instructions"}));
    input.conflicts=[{id:"c",initiatorSeat:"you",type:"diplomacy",status:"initiated",cardViewRef:"standing",briefing:{standing:{concealed:false,support:1,opposition:0},participants:[]}}] as unknown as SeatObservation["conflicts"];
    const before=matchPresentation(input,[]).faces.find(f=>f.id==="standing");
    input.conflicts[0].briefing!.standing={concealed:false,support:9,opposition:4};
    expect(matchPresentation(input,[]).faces.find(f=>f.id==="standing")).toEqual(before);
  });
  it("retains a third player's physical conflict when either opponent is selected", () => {
    const input=observation();
    input.cards.push(card("third-conflict", "third", "support", {primaryType:"conflict",name:"Third player's conflict"}));
    input.conflicts=[{id:"shared",initiatorSeat:"third",type:"diplomacy",status:"initiated",cardViewRef:"third-conflict"}] as SeatObservation["conflicts"];
    for(const selected of ["other","third"]){
      const view=matchPresentation(input,[],selected);
      expect(view.state.cards.filter(card=>card.instanceId==="third-conflict")).toHaveLength(1);
      expect(view.state.cards.find(card=>card.instanceId==="third-conflict")?.placementArea).toBe("conflict");
      expect(view.state.cards.some(card=>card.instanceId===(selected==="other"?"third":"opponent"))).toBe(false);
    }
  });
  it("creates a newly initiated token immediately while its face is still loading", async () => {
    let finish!: (value: Map<string, HTMLCanvasElement>) => void;
    const render = vi.spyOn(cardTextures, "renderFaceCanvases").mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    try {
      const initial = matchPresentation(observation(), []);
      const input = observation();
      const token = card("conflict-token:new", "you", "support", { primaryType: "conflict", name: "The Secret Masters",
        conflictToken: { conflictId: "new", participationAbilities: ["intrigue", "psi"], oppositionAbilities: ["psi"] } });
      input.conflicts = [{ id: "new", initiatorSeat: "you", type: "untyped", status: "initiated", tokenCard: token }] as SeatObservation["conflicts"];
      const latest = matchPresentation(input, []);
      const view = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
      Reflect.set(view, "state", initial.state); Reflect.set(view, "scene", {});
      const built: string[][] = [];
      Reflect.set(view, "buildCards", () => built.push(Reflect.get(view, "state").cards.map((card: {instanceId: string}) => card.instanceId)));
      const pending = view.updateLive({ presentation: latest, status: "", actions: [], onAction() {}, onCard() {} });
      // No texture promise has completed, yet the new token is already in the board/mesh update.
      expect(built).toHaveLength(1);
      expect(built[0]).toContain(token.viewRef);
      expect(Reflect.get(view, "state").cards.find((card: {instanceId: string}) => card.instanceId === token.viewRef)).toMatchObject({placementArea: "conflict"});
      finish(new Map()); await pending;
      const inspect = vi.fn(), chooseTarget = vi.fn(), action = { id: `conflict-info:${token.viewRef}`, label: "Conflict details", disabled: false };
      Reflect.set(view, "live", { presentation: latest, status: "", actions: [action], onInspectCard: inspect, onCard: chooseTarget });
      view.perform(action.id);
      expect(inspect).toHaveBeenCalledWith(token.viewRef);
      expect(chooseTarget).not.toHaveBeenCalled();
    } finally { render.mockRestore(); }
  });
  it("centers and inspects generated conflict tokens for every seat, then removes them without a discard", () => {
    const input = observation();
    const token = card("conflict-token:pawn", "third", "support", {name: "The Secret Masters", primaryType: "conflict",
      text: "Support: Intrigue or Psi. Place a Pawn token on the target if successful.",
      conflictToken: {conflictId: "pawn", type: "Intrigue and Psi", participationAbilities: ["intrigue", "psi"], oppositionAbilities: ["psi"]}});
    input.conflicts = [{id: "pawn", initiatorSeat: "third", type: "untyped", faceDown: false, status: "initiated", tokenCard: token}] as SeatObservation["conflicts"];
    const presentation = matchPresentation(input, []);
    expect(presentation.state.cards.find(c => c.instanceId === token.viewRef)).toMatchObject({placementArea: "conflict", zone: "table"});
    expect(presentation.faces.find(c => c.id === token.viewRef)).toMatchObject({name: "The Secret Masters", primaryType: "Conflict", subtype: "Intrigue and Psi", boldText: "Temporary conflict token."});
    expect(presentation.faces.find(c => c.id === token.viewRef)).toMatchObject({ readableText: expect.stringContaining(token.text!) });
    expect(presentation.faces.find(c => c.id === token.viewRef)?.rulesText).not.toContain("Conflict status");
    expect(presentation.publicCards.get(token.viewRef)).toEqual(token);
    input.conflicts[0]!.status = "resolved";
    const resolved = matchPresentation(input, []);
    expect(resolved.state.cards.some(c => c.instanceId === token.viewRef)).toBe(false);
    expect(resolved.faces.some(c => c.id === token.viewRef)).toBe(false);
    expect(resolved.publicCards.has(token.viewRef)).toBe(false);
    input.conflicts[0]!.status = "canceled";
    expect(matchPresentation(input, []).state.cards.some(c => c.instanceId === token.viewRef)).toBe(false);
  });
  it("passes authoritative power reasons to the board and exposes a read-only keyboard action", () => {
    const input = observation();
    Object.assign(input.factions[0]!, {displayName:"You",influenceRating:10,availableInfluence:7,appliedInfluence:3,temporaryInfluence:0,power:9,
      powerBreakdown:[{label:"Influence rating",amount:10},{label:"Diplomatic Payoff: power cost to cancel a council vote",amount:-1}]});
    const presentation = matchPresentation(input, []);
    expect(presentation.crystalInfluence[0]!.power).toBe(9);
    expect(presentation.crystalInfluence[0]!.powerBreakdown).toEqual(input.factions[0]!.powerBreakdown);
    const accessibility = vi.fn(), onAction = vi.fn();
    const view = new TablePreviewScreen({} as HTMLCanvasElement, {onExit(){},onAccessibility:accessibility,onContextLost(){}});
    Reflect.set(view,"state",presentation.state);
    Reflect.set(view,"live",{presentation,status:"Choose",actions:[],onAction});
    const show = vi.fn();
    Reflect.set(view,"showPowerDetails",show);
    expect(view.getActions()).toContainEqual({id:"power:you",label:"You: Power 9; show calculation",disabled:false});
    view.perform("power:you");
    expect(show).toHaveBeenCalledWith(presentation.resourcePlayers![0],true);
    expect(onAction).not.toHaveBeenCalled();
    expect(accessibility).toHaveBeenCalled();
    Reflect.set(view,"powerDetailsSeat","you");
    expect(view.getStatusText()).toContain("-1  Diplomatic Payoff: power cost to cancel a council vote");
  });
  it("keeps unchanged cards visible while a changed face renders", async () => {
    let resolve!: (value: Map<string, HTMLCanvasElement>) => void;
    const render = vi.spyOn(cardTextures, "renderFaceCanvases").mockImplementation(() => new Promise(done => { resolve = done; }));
    try {
      const view = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
      const initial = matchPresentation(observation(), []);
      Reflect.set(view, "state", initial.state); Reflect.set(view, "scene", {});
      for (const face of initial.faces) Reflect.get(view, "faces").set(face.id, face);
      const root = { dispose: vi.fn(), setEnabled: vi.fn() };
      Reflect.get(view, "nodes").set("ambassador", { root });
      Reflect.set(view, "buildCards", vi.fn()); Reflect.set(view, "applyPose", vi.fn());
      const changed = observation(); changed.cards[1]!.text = "Changed effective text";
      const next = matchPresentation(changed, []);
      const pending = view.updateLive({ presentation: next, status: "", actions: [], onAction() {}, onCard() {} });
      expect(render).toHaveBeenCalledWith([next.faces.find(face => face.id === "support")], expect.anything(), expect.anything(), true, 512, expect.any(Function), expect.objectContaining({sliceMs:8,framePaced:true,onFace:expect.any(Function)}));
      expect(root.setEnabled).not.toHaveBeenCalled(); expect(root.dispose).not.toHaveBeenCalled();
      resolve(new Map()); await pending;
      expect(Reflect.get(view, "nodes").get("ambassador").root).toBe(root);
      expect(root.dispose).not.toHaveBeenCalled();
    } finally { render.mockRestore(); }
  });
  it("animates a ready reset without repainting faces or restarting on repeated updates", async () => {
    const render = vi.spyOn(cardTextures, "renderFaceCanvases");
    try {
      const view = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
      const input = observation(); input.cards[0]!.rotated = true;
      const initial = matchPresentation(input, []);
      Reflect.set(view, "state", initial.state); Reflect.set(view, "scene", {});
      for (const face of initial.faces) Reflect.get(view, "faces").set(face.id, face);
      Reflect.set(view, "buildCards", vi.fn());
      const displayed = Reflect.get(view, "displayed");
      displayed.set("ambassador", { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: Math.PI / 2, z: 0 }, scale: 1 });
      Reflect.set(view, "poseOf", () => ({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: 1 }));
      Reflect.set(view, "applyPose", (id: string, pose: unknown) => displayed.set(id, pose));
      input.cards[0]!.rotated = false;
      const next = { presentation: matchPresentation(input, []), status: "", actions: [], onAction() {}, onCard() {} };
      await view.updateLive(next);
      expect(render).not.toHaveBeenCalled();
      expect(displayed.get("ambassador").rotation.y).toBe(Math.PI / 2);
      Reflect.get(view, "advanceLive").call(view, 225);
      expect(displayed.get("ambassador").rotation.y).toBeGreaterThan(0);
      expect(displayed.get("ambassador").rotation.y).toBeLessThan(Math.PI / 2);
      await view.updateLive(next);
      Reflect.get(view, "advanceLive").call(view, 225);
      expect(displayed.get("ambassador").rotation.y).toBeCloseTo(0);
      expect(Reflect.get(view, "liveTweens").size).toBe(0);
    } finally { render.mockRestore(); }
  });
  it("shows lasting pacts separately while discarded conflict cards leave the board", () => {
    const input = observation();
    input.cards.push(card("finished-conflict", "you", "discard", { primaryType: "conflict" }));
    input.states = [{ id: "pact", kind: "free-trade", parties: ["you", "other"], active: true }];
    input.factions[0]!.displayName = "Player";
    input.factions[1]!.displayName = "Computer";
    const view = matchPresentation(input, []);
    expect(view.state.cards.some(card => card.instanceId === "finished-conflict" && card.zone === "table")).toBe(false);
    expect(view.state.cards.some(card => card.zone === "discard" && card.instanceId === "discard-pile:you")).toBe(true);
    expect(view.diplomaticStates).toBe("Trade pact: Player (Human) ↔ Computer (Narn)");
    input.states[0]!.active = false;
    expect(matchPresentation(input, []).diplomaticStates).toContain("(inactive)");
    input.states = [];
    expect(matchPresentation(input, []).diplomaticStates).toBe("");
  });
  it("shows rating separately from spending and follows the selected opponent", () => {
    const input = observation();
    input.factions.forEach((seat, index) => Object.assign(seat, {
      displayName: ["Human", "Narn", "Centauri"][index], influenceRating: 4 + index,
      availableInfluence: 2 + index, temporaryInfluence: index === 0 ? 3 : 0, power: 4 + index,
    }));
    expect(matchPresentation(input, []).influenceScores).toBe(
      "You · Human: Influence 4 · Available 2 (+3 temporary) · Power 4\nOpponent · Narn: Influence 5 · Available 3 · Power 5",
    );
    const switched = matchPresentation(input, [], "third").influenceScores;
    expect(switched).toContain("Opponent · Centauri: Influence 6 · Available 4 · Power 6");
    expect(switched).not.toContain("Narn");
    input.factions[0]!.availableInfluence = 1;
    expect(matchPresentation(input, []).influenceScores).toContain("Influence 4 · Available 1 (+3 temporary)");
    input.factions[0]!.appliedInfluence = 3;
    expect(matchPresentation(input, []).crystalInfluence[0]).toMatchObject({ seatId: "you", seat: "player", rating: 4, available: 1, applied: 3, temporary: 3 });
    expect(matchPresentation(input, [], "third").crystalInfluence[1]?.seatId).toBe("third");
  });
  it("cancels a loading renderer before it can acquire the canvas", async () => {
    let resolve!: (value: Map<string, HTMLCanvasElement>) => void;
    const render = vi.spyOn(cardTextures, "renderFaceCanvases").mockImplementation(() => new Promise(done => { resolve = done; }));
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    try {
      const abort = new AbortController();
      const canvas = { clientWidth: 1280, clientHeight: 720, removeEventListener: vi.fn() } as unknown as HTMLCanvasElement;
      const pending = TablePreviewScreen.createLive(canvas, { onExit() {}, onAccessibility() {}, onContextLost() {} },
        { presentation: matchPresentation(observation(), []), status: "", actions: [], onAction() {}, onCard() {} }, "full", abort.signal);
      abort.abort(); resolve(new Map());
      await expect(pending).rejects.toThrow("closed before it finished loading");
    } finally { render.mockRestore(); vi.unstubAllGlobals(); }
  });
  it("ignores delayed texture updates after a newer projection or disposal", async () => {
    const responses: Array<(value: Map<string, HTMLCanvasElement>) => void> = [];
    const render = vi.spyOn(cardTextures, "renderFaceCanvases").mockImplementation(() => new Promise(resolve => responses.push(resolve)));
    try {
      const view = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
      const initial = matchPresentation(observation(), []);
      Reflect.set(view, "state", initial.state); Reflect.set(view, "scene", {});
      const buildCards = vi.fn(); Reflect.set(view, "buildCards", buildCards);
      const make = (presentation: typeof initial) => ({ presentation, status: "", actions: [], onAction() {}, onCard() {} });
      const first = view.updateLive(make(initial));
      const changed = observation(); changed.cards = [];
      const latest = matchPresentation(changed, []);
      const second = view.updateLive(make(latest));
      responses[1]!(new Map()); await second;
      responses[0]!(new Map()); await first;
      expect(buildCards).toHaveBeenCalledTimes(2);
      expect(Reflect.get(view, "state").cards).toEqual(latest.state.cards);
      const closing = view.updateLive(make(initial));
      Reflect.set(view, "closing", true);
      responses[2]!(new Map()); await closing;
      expect(buildCards).toHaveBeenCalledTimes(3);
    } finally { render.mockRestore(); }
  });
  it("uses only authorized faces and count-only backs, without the preview deal or caps", () => {
    const input = observation();
    input.hand = Array.from({ length: 15 }, (_, index) => card(`hand-${index}`, "you", "hand"));
    const view = matchPresentation(input, []);
    expect(view.faces.map(face => face.id)).not.toContain("secret");
    expect(view.faces.map(face => face.id)).not.toContain("concealed");
    expect(view.state.cards.filter(card => card.seat === "player" && card.zone === "hand")).toHaveLength(15);
    expect(view.state.cards.filter(card => card.seat === "opponent" && card.zone === "hand")).toHaveLength(4);
    expect(view.state.cards.find(card => card.instanceId === "concealed")?.definitionId).toBe("hidden");
    expect(view.state.cards.find(card => card.instanceId === "ambassador")?.ambassador).toBe(true);
    expect(view.state.cards.find(card => card.instanceId === "support")?.placementArea).toBe("support");
    expect(view.state.babylon5Influence).toBe(7);
  });
  it.each(["you", "other"])("keeps %s's conflict centered through support and resolution until discarded", controller => {
    const input = observation();
    input.cards.push(card("war", controller, "support", { name: "Diplomacy", primaryType: "conflict" }));
    const conflict = { id: "c1", initiatorSeat: controller, type: "diplomacy", faceDown: false,
      name: "Diplomacy", status: "declared", cardViewRef: "war" } as SeatObservation["conflicts"][number];
    input.conflicts = [conflict];
    const camera = frameCamera("medium", 16 / 9);
    const initial = matchPresentation(input, []);
    const center = visualCardPose(initial.state, "war", camera);
    expect(initial.state.cards.find(entry => entry.instanceId === "war")?.placementArea).toBe("conflict");
    for (const status of ["initiated", "resolved"] as const) {
      conflict.status = status;
      input.cards[0]!.rotated = true;
      conflict.briefing = { standing: { concealed: false, support: 4, opposition: 0 },
        participants: [{ viewRef: "ambassador", name: "Ambassador", role: "support", sideSeat: controller, amount: 4, kind: "commitment" }] };
      const next = matchPresentation(input, []);
      expect(visualCardPose(next.state, "war", camera)).toEqual(center);
    }
    input.cards.find(entry => entry.viewRef === "war")!.zone = "discard";
    input.discardCounts = { [controller]: 1 };
    input.discardPiles = { [controller]: { topToBottom: ["war"], complete: true } };
    const finished = matchPresentation(input, []);
    expect(finished.state.cards.find(entry => entry.instanceId === "war")).toMatchObject({ zone: "discard" });
    expect(finished.state.cards.some(entry => entry.instanceId === "war" && entry.zone === "table")).toBe(false);
  });
  it("puts an initiated conflict card in the center instead of the supporting row", () => {
    const input = observation();
    input.cards.push(card("war", "you", "support", { name: "Diplomacy", primaryType: "conflict" }));
    input.conflicts = [{ id: "c1", initiatorSeat: "you", type: "diplomacy", faceDown: false, name: "Diplomacy", status: "initiated", cardViewRef: "war" }] as SeatObservation["conflicts"];
    const view = matchPresentation(input, []);
    expect(view.state.cards.find(entry => entry.instanceId === "war")?.placementArea).toBe("conflict");
    expect(view.state.cards.find(entry => entry.instanceId === "support")?.placementArea).toBe("support");
  });
  it("switches opponent focus and reflects departed cards without retaining hidden faces", () => {
    const input = observation();
    const view = matchPresentation(input, [], "third");
    expect(view.faces.map(face => face.id)).toContain("third");
    expect(view.faces.map(face => face.id)).not.toContain("opponent");
    expect(matchPresentation(input, [], "you").state.cards.filter(card => card.seat === "opponent" && card.zone === "hand")).toHaveLength(4);
    input.cards = [];
    expect(matchPresentation(input, []).faces.map(face => face.id)).toEqual(["hand"]);
  });
  it("updates one anonymous draw pile per displayed seat, including empty piles", () => {
    const input = observation();
    const piles = (opponent: string) => matchPresentation(input, [], opponent).state.cards
      .filter(card => card.zone === "deck")
      .map(card => [card.instanceId, card.definitionId, card.pileCount]);
    expect(piles("other")).toEqual([["hidden:you:deck:0", "hidden", 42], ["hidden:other:deck:0", "hidden", 38]]);
    input.deckCounts.you = 0;
    expect(piles("third")).toEqual([["hidden:you:deck:0", "hidden", 0], ["hidden:third:deck:0", "hidden", 20]]);
  });
  it("routes only current authorized actions and never performs demo commands in a live match", () => {
    const view = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
    const presentation = matchPresentation(observation(), []);
    const onAction = vi.fn();
    Reflect.set(view, "state", presentation.state);
    Reflect.set(view, "live", { presentation, status: "Choose", actions: [{ id: "legal:pass", label: "Pass", disabled: false }], onAction });
    const before = JSON.stringify(presentation.state);
    view.perform("draw"); view.perform("reset"); view.perform("legal:stale");
    expect(onAction).not.toHaveBeenCalled();
    view.perform("legal:pass"); expect(onAction).toHaveBeenCalledTimes(1); expect(onAction).toHaveBeenCalledWith("legal:pass");
    expect(JSON.stringify(presentation.state)).toBe(before);
    expect(view.getActions().some(action => action.id === "draw")).toBe(false);
  });
  it("shows an ordered discard face-up and keeps an unordered pile from claiming a top card", () => {
    const ordered = observation();
    ordered.cards.push(card("older", "you", "discard", { name: "Older" }), card("newer", "you", "discard", { name: "Newer" }));
    ordered.discardCounts = { you: 2, other: 0, third: 0 };
    ordered.discardPiles = { you: { topToBottom: ["newer", "older"], complete: true } };
    const shown = matchPresentation(ordered, []).state.cards.filter(entry => entry.zone === "discard" && entry.seat === "player");
    expect(shown.map(entry => entry.instanceId)).toEqual(["newer", "older"]);
    const unordered = observation();
    unordered.cards.push(card("loose", "you", "discard", { name: "Loose" }));
    unordered.discardCounts = { you: 1 };
    unordered.discardPiles = { you: { topToBottom: [], complete: false } };
    const marker = matchPresentation(unordered, []).state.cards.find(entry => entry.seat === "player" && entry.zone === "discard");
    expect(marker?.instanceId).toBe("discard-pile:you");
    expect(matchPresentation(unordered, []).faces.some(face => face.id === "loose")).toBe(false);
  });
  it("renders only the confirmed top of a restored pile with an unordered tail", () => {
    const input = observation();
    input.cards.push(card("old", "you", "discard"), card("latest", "you", "discard"), card("their-top", "other", "discard"));
    input.discardCounts = { you: 32, other: 1 };
    input.discardPiles = {
      you: { topToBottom: ["latest"], complete: false, knownTopToBottom: ["latest"] },
      other: { topToBottom: ["their-top"], complete: true },
    };
    const presentation = matchPresentation(JSON.parse(JSON.stringify(input)), []);
    const discards = presentation.state.cards.filter(card => card.zone === "discard");
    const base = discards.find(card => card.instanceId === "discard-pile:you")!;
    expect(base).toMatchObject({ pileCount: 31, order: 1 });
    expect(discards.filter(card => card.seat === "player" && card.pileCount === undefined).map(card => card.instanceId)).toEqual(["latest"]);
    expect(discards.filter(card => card.seat === "opponent").map(card => card.instanceId)).toEqual(["their-top"]);
    expect(presentation.faces.some(face => face.id === "old")).toBe(false);
    const camera = frameCamera("medium", 16 / 9);
    const height = visualCardPose(presentation.state, "latest", camera).position.y;
    const anonymous = matchPresentation({ ...input, discardPiles: {} }, []).state;
    const marker = anonymous.cards.find(card => card.instanceId === "discard-pile:you")!;
    expect(visualCardPose(anonymous, marker.instanceId, camera).position.y + pileExtraHeight(marker)).toBeCloseTo(height);
    input.discardCounts.you = 2;
    expect(visualCardPose(matchPresentation(input, []).state, "latest", camera).position.y).toBeLessThan(height);
  });

  it("opens a public discard pile and inspects a listed card", () => {
    const view = new TablePreviewScreen({} as HTMLCanvasElement, { onExit() {}, onAccessibility() {}, onContextLost() {} });
    const presentation = matchPresentation(observation(), []);
    const onAction = vi.fn();
    Reflect.set(view, "state", presentation.state);
    Reflect.set(view, "live", {
      presentation, status: "", actions: [], onAction, onCard() {},
      discardPiles: [{ seatId: "you", title: "Your discard pile", examineLabel: "Examine your discard (1)", ordered: true, count: 1, cards: [{ viewRef: "gone", name: "Gone" }] }],
    });
    expect(view.getActions().some(action => action.id === "discard:you")).toBe(true);
    view.perform("discard:you");
    expect(view.getActions().some(action => action.label === "Inspect discarded Top: Gone")).toBe(true);
    view.perform("inspect:gone");
    expect(onAction).toHaveBeenCalledWith("inspect:gone");
    view.perform("discard:close");
    expect(view.getActions().some(action => action.id.startsWith("inspect:"))).toBe(false);
  });
});

it("publishes a streamed face before the batch finishes and never uploads it twice",async()=>{
 let complete!:(value:Map<string,HTMLCanvasElement>)=>void;
 let publish!:NonNullable<cardTextures.FaceRenderWork["onFace"]>;
 const render=vi.spyOn(cardTextures,"renderFaceCanvases").mockImplementation((_faces,_outline,_texture,_yield,_width,_keepGoing,work)=>{publish=work!.onFace!;return new Promise(resolve=>complete=resolve);});
 try{
  const screen=new TablePreviewScreen({}as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}}),first=matchPresentation(observation(),[]);
  Reflect.set(screen,"state",first.state);Reflect.set(screen,"scene",{});Reflect.set(screen,"buildCards",vi.fn());Reflect.set(screen,"applyPose",vi.fn());Reflect.set(screen,"syncView",vi.fn());
  const update=vi.fn(),texture={getSize:()=>({width:512,height:733}),getContext:()=>({clearRect:vi.fn(),drawImage:vi.fn()}),update};Reflect.get(screen,"faceTextures").set("ambassador",texture);
  const pending=screen.updateLive({presentation:first,status:"",actions:[],onAction(){},onCard(){}});
  const face=first.faces.find(f=>f.id==="ambassador")!,canvas={width:512,height:733}as HTMLCanvasElement;publish(face,canvas);
  expect(update).toHaveBeenCalledOnce();expect(Reflect.get(screen,"faceCanvases").get(face.id)).toBe(canvas);expect(Reflect.get(screen,"cachedFaces").has(face.id)).toBe(true);
  complete(new Map([[face.id,canvas]]));await pending;expect(update).toHaveBeenCalledOnce();
 }finally{render.mockRestore();}
});
it("rejects a streamed callback after a newer projection or disposal",async()=>{
 let complete!:(value:Map<string,HTMLCanvasElement>)=>void;let publish!:NonNullable<cardTextures.FaceRenderWork["onFace"]>;
 const render=vi.spyOn(cardTextures,"renderFaceCanvases").mockImplementation((_faces,_o,_t,_y,_w,_k,work)=>{publish=work!.onFace!;return new Promise(resolve=>complete=resolve);});
 try{
  const screen=new TablePreviewScreen({}as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}}),first=matchPresentation(observation(),[]);
  Reflect.set(screen,"state",first.state);Reflect.set(screen,"scene",{});Reflect.set(screen,"buildCards",vi.fn());Reflect.set(screen,"applyPose",vi.fn());Reflect.set(screen,"syncView",vi.fn());
  const pending=screen.updateLive({presentation:first,status:"",actions:[],onAction(){},onCard(){}}),oldPublish=publish,oldComplete=complete;
  const input=observation();input.cards=[];input.hand=[];const latest=matchPresentation(input,[]);
  await screen.updateLive({presentation:latest,status:"",actions:[],onAction(){},onCard(){}});
  const face=first.faces.find(f=>f.id==="support")!,canvas={}as HTMLCanvasElement;oldPublish(face,canvas);expect(Reflect.get(screen,"cachedFaces").has(face.id)).toBe(false);
  Reflect.set(screen,"closing",true);oldPublish(face,canvas);oldComplete(new Map([[face.id,canvas]]));await pending;expect(Reflect.get(screen,"faceCanvases").has(face.id)).toBe(false);
 }finally{render.mockRestore();}
});

it("grows a lightweight loading texture to the full board resolution before publishing artwork",async()=>{
 let complete!:(value:Map<string,HTMLCanvasElement>)=>void;let publish!:NonNullable<cardTextures.FaceRenderWork["onFace"]>;
 const render=vi.spyOn(cardTextures,"renderFaceCanvases").mockImplementation((_f,_o,_t,_y,_w,_k,work)=>{publish=work!.onFace!;return new Promise(resolve=>complete=resolve);});
 try{
  const screen=new TablePreviewScreen({}as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}}),first=matchPresentation(observation(),[]);
  Reflect.set(screen,"state",first.state);Reflect.set(screen,"scene",{});Reflect.set(screen,"buildCards",vi.fn());Reflect.set(screen,"applyPose",vi.fn());Reflect.set(screen,"syncView",vi.fn());
  const size={width:256,height:367},scaleTo=vi.fn((w:number,h:number)=>{size.width=w;size.height=h;}),update=vi.fn();
  Reflect.get(screen,"faceTextures").set("ambassador",{getSize:()=>size,scaleTo,getContext:()=>({clearRect:vi.fn(),drawImage:vi.fn()}),update});
  const pending=screen.updateLive({presentation:first,status:"",actions:[],onAction(){},onCard(){}}),face=first.faces.find(f=>f.id==="ambassador")!,canvas={width:512,height:733}as HTMLCanvasElement;
  publish(face,canvas);expect(scaleTo).toHaveBeenCalledWith(512,733);expect(update).toHaveBeenCalledOnce();complete(new Map([[face.id,canvas]]));await pending;expect(scaleTo).toHaveBeenCalledOnce();
 }finally{render.mockRestore();}
});
