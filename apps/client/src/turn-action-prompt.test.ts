import { describe, expect, it, vi } from "vitest";
import { Checkbox, StackPanel, TextBlock } from "@babylonjs/gui";
import type { SeatObservation } from "@b5/rules-api";
import { ACTION_MENU, type ActionObservation, decisionActionAppearance, DecisionDockPlacement, layoutDecisionDock, layoutTurnActionPrompt, turnPromptPage, turnActionPrompt } from "./turn-action-prompt";
import { TablePreviewScreen } from "./table-preview/table-preview-screen";
import { createDemoState } from "./table-preview/demo-state";
import { actionSheetLayout } from "./action-phase-sheet";
import { ChoiceSelection } from "./choice-selection";

function observation(version = 1): SeatObservation {
  return { recipient: "you", version, legalActions: [
    { id: "pass", label: "Pass", explanation: "" },
    { id: "next", label: "Continue", explanation: "" },
    { id: "sponsor:card", label: "Sponsor Character", explanation: "" },
  ] } as SeatObservation;
}

function setup(width = 1280, height = 800) {
  const canvas = { clientWidth: width, clientHeight: height, getBoundingClientRect: () => ({left:0,top:0,width,height}) } as HTMLCanvasElement;
  const view = new TablePreviewScreen(canvas, { onExit() {}, onAccessibility() {}, onContextLost() {} });
  const onAction = vi.fn();
  const live = { turnPrompt: turnActionPrompt(observation()),
    actions: observation().legalActions.map(action => ({ ...action, id: `legal:${action.id}`, disabled: false })),
    presentation: { publicCards: new Map(), crystalInfluence: [], diplomaticStates: "" }, status: "Your action", onAction };
  Object.assign(view, { live, state: createDemoState([]), ui: { addControl: vi.fn(), removeControl: vi.fn() },
    liveActions: new StackPanel(), liveStatus: new TextBlock() });
  const sync = () => Reflect.get(view, "syncTurnPrompt").call(view);
  sync();
  return { view, live, onAction, sync };
}

describe("nonmodal match command prompts", () => {
  it.each([1, 2])("renders a separate checkbox for each of %s sustain options and confirms explicitly", count => {
    const f = setup(390, 700), input = observation(), selection = new ChoiceSelection();
    const options = [
      { id: "sustain:telepaths", label: "Commercial Telepaths\n+3 Diplomacy for Bester" },
      { id: "sustain:pilot", label: "Pilot\nLead Black Omega Squadron" },
    ].slice(0, count);
    input.pending = { decisionId: "sustain", chooserSeat: "you", youAreChooser: true, publicPrompt: "Sustain decisions are being made.",
      decision: { decisionId: "sustain", chooserSeat: "you", kind: "sustain", optional: true,
        prompt: "Check the actions you want to continue.", min: 1, max: count,
        options: [{ id: "sustain:none", label: "Sustain nothing" }, ...options] } };
    const sync = () => { f.live.turnPrompt = turnActionPrompt(selection.view(input)); f.sync(); };
    sync();
    const buttons = Reflect.get(f.view, "turnPromptButtons");
    const rowId = "local:selection:toggle:sustain:telepaths";
    const row = () => buttons.get(`legal:${rowId}`);
    const box = () => row().children.find((child: unknown) => child instanceof Checkbox) as Checkbox;
    expect(f.live.turnPrompt?.label).toBe("Sustain actions");
    expect(f.live.turnPrompt?.actions).toHaveLength(count);
    expect(f.live.turnPrompt?.commit?.label).toBe("Sustain nothing");
    expect(row().textBlock.text).toBe(options[0].label);
    expect(box().isChecked).toBe(false);
    expect(selection.choose(input, rowId)).toBeUndefined();
    sync();
    expect(box().isChecked).toBe(true);
    f.view.setChatSheetOpen(true);
    expect(row()).toBeUndefined();
    f.view.setChatSheetOpen(false);
    expect(box().isChecked).toBe(true);
    expect(f.onAction).not.toHaveBeenCalled();
    expect(row().textBlock.text).toBe(options[0].label);
    if (count === 2) selection.choose(input, "local:selection:toggle:sustain:pilot");
    expect(selection.choose(input, "local:selection:confirm")).toEqual(options.map(option => option.id));
    const empty = new ChoiceSelection();
    expect(empty.choose(input, "local:selection:confirm")).toEqual(["sustain:none"]);
  });
  it("pages illustrated follow-up choices while keeping their exact labels and commands", () => {
    const input = observation();
    const inspected = Array.from({ length: 10 }, (_, index) => ({ viewRef: `card-${index}`, name: "Duplicate", hidden: false }));
    const options = [{ id: "decline", label: "Leave the deck in its original order" },
      ...inspected.map((card, index) => ({ id: card.viewRef, label: `Duplicate (original position ${index + 1})` }))];
    input.legalActions = options.map(option => ({ ...option, explanation: "" }));
    input.pending = { decisionId: "ordering", chooserSeat: "you", youAreChooser: true, publicPrompt: "Ordering cards",
      decision: { decisionId: "ordering", chooserSeat: "you", kind: "list", optional: false, prompt: "Choose the next card", min: 1, max: 1, options,
        inspectionChoices: inspected.map(card => ({ optionId: card.viewRef, card: card as SeatObservation["cards"][number] })) } };
    const f = setup(390, 700);
    const prompt = turnActionPrompt(input)!;
    f.live.turnPrompt = prompt;
    Object.assign(f.live, { boardChoiceActions: options.map(option => ({ ...option, id: `legal:${option.id}`, disabled: false })) });
    f.sync();
    const buttons = Reflect.get(f.view, "turnPromptButtons");
    expect(buttons.get("legal:decline").textBlock.paddingLeftInPixels).toBe(0);
    expect(buttons.get("legal:card-0").textBlock.paddingLeftInPixels).toBeGreaterThan(0);
    const board = { x: 0, y: 0, w: 390, h: 648 };
    const first = turnPromptPage(prompt, board);
    const paged = Array.from({ length: first.pages }, (_, index) => turnPromptPage(prompt, board, index).actions).flat();
    expect(paged.map(({ id, label }) => ({ id, label }))).toEqual(options);
    expect(first.buttonHeight).toBeGreaterThan(first.faceHeight);
    f.view.perform("legal:card-0");
    expect(f.onAction).toHaveBeenCalledWith("legal:card-0");
    f.view.perform("turn-prompt:next");
    expect(buttons.has("legal:card-0")).toBe(false);
  });

  it.each([[1280, 800], [390, 700]])("keeps review cards and page controls reachable at %sx%s", (width, height) => {
    const f = setup(width, height);
    const onInspectCard = vi.fn();
    const review = { key: "review", question: "Review the shown hand (page 2 of 3). Tap a card to inspect it.",
      source: { viewRef: "scan", name: "Telepathic Scan" },
      actions: [{id: "page:0", label: "Previous cards"}, {id: "page:2", label: "Next cards"}, {id: "done", label: "Finished reviewing"}],
      inspectionCards: [{viewRef: "a", name: "First"}, {viewRef: "b", name: "Second"}, {viewRef: "c", name: "Third"}] };
    Object.assign(f.live, { onInspectCard, boardChoiceActions: review.actions.map(action => ({ ...action, id: `legal:${action.id}`, disabled: false })) });
    f.live.turnPrompt = review;
    f.sync();
    const buttons = Reflect.get(f.view, "turnPromptButtons");
    const tile = buttons.get("turn-prompt:review:b");
    const next = buttons.get("legal:page:2");
    expect(tile.topInPixels + tile.heightInPixels).toBeLessThan(next.topInPixels);
    expect(f.view.getActions()).toContainEqual({ id: "turn-prompt:review:b", label: "Inspect Second", disabled: false });
    tile.onPointerClickObservable.notifyObservers(undefined);
    expect(onInspectCard).toHaveBeenCalledWith("b");
    expect(f.onAction).not.toHaveBeenCalled();
    f.view.perform("legal:page:2");
    expect(f.onAction).toHaveBeenCalledWith("legal:page:2");
    f.live.turnPrompt = { ...review, contentKey: "new-page", inspectionCards: [{viewRef: "d", name: "Fourth"}] };
    f.sync();
    expect(buttons.has("turn-prompt:review:b")).toBe(false);
    f.view.perform("turn-prompt:review:b");
    expect(onInspectCard).toHaveBeenCalledTimes(1);
  });

  it("pulses the collapsed local action control in gold and stops on expansion or another player's turn", () => {
    const f = setup();
    f.live.turnPrompt = {key:"attention",compact:true,startCollapsed:true,attention:true,label:"Your action",actions:[{id:"pass",label:"Pass"}]};
    f.sync();
    const button = Reflect.get(f.view,"turnPromptButtons").get("turn-prompt:show");
    const initial = [button.color, button.thickness];
    for (let i=0;i<9;i++) Reflect.get(f.view,"pulseTurnPrompt").call(f.view,100);
    expect([button.color, button.thickness]).not.toEqual(initial);
    expect(button.thickness).toBeGreaterThan(2);
    expect(button.textBlock.text).toBe("Your action");
    expect(f.onAction).not.toHaveBeenCalled();
    f.view.perform("turn-prompt:show");
    expect(Reflect.get(f.view,"turnPromptAttention")).toBeNull();
    f.live.turnPrompt = null; f.sync();
    expect(Reflect.get(f.view,"turnPromptAttention")).toBeNull();
  });

  it("keeps the gold attention border steady with reduced motion", () => {
    const f=setup();
    Reflect.get(f.view,"state").reducedMotion=true;
    f.live.turnPrompt={key:"still",startCollapsed:true,attention:true,label:"Your action",actions:[{id:"pass",label:"Pass"}]};
    f.sync();
    const button=Reflect.get(f.view,"turnPromptButtons").get("turn-prompt:show");
    const before=[button.color,button.thickness];
    for(let i=0;i<9;i++)Reflect.get(f.view,"pulseTurnPrompt").call(f.view,100);
    expect([button.color,button.thickness]).toEqual(before);
  });

  it("changes only button colours for selection and restores the unselected appearance", () => {
    const f=setup();
    f.live.turnPrompt={key:"selection-colour",contentKey:"off",actions:[{id:"pick",label:"Bester",selected:false}]};f.sync();
    const before=Reflect.get(f.view,"turnPromptButtons").get("legal:pick");
    const background=before.background,rect=[before.left,before.top,before.width,before.height];
    f.live.turnPrompt={key:"selection-colour",contentKey:"on",actions:[{id:"pick",label:"Bester",selected:true}]};f.sync();
    const selected=Reflect.get(f.view,"turnPromptButtons").get("legal:pick");
    expect(selected.background).not.toBe(background);expect(selected.textBlock.text).toBe("Bester");
    expect([selected.left,selected.top,selected.width,selected.height]).toEqual(rect);
    f.live.turnPrompt={key:"selection-colour",contentKey:"off-again",actions:[{id:"pick",label:"Bester",selected:false}]};f.sync();
    expect(Reflect.get(f.view,"turnPromptButtons").get("legal:pick").background).toBe(background);
    expect(f.onAction).not.toHaveBeenCalled();
  });
  it("starts targeting on the board while keeping every answer available in the dialogue", () => {
    const input=observation();
    input.cards=[{viewRef:"target",name:"Target",zone:"support",hidden:false}] as SeatObservation["cards"]; input.hand=[];
    input.pending={decisionId:"targeting",chooserSeat:"you",youAreChooser:true,publicPrompt:"Choose a target",decision:{decisionId:"targeting",kind:"target",chooserSeat:"you",prompt:"Choose a target",min:1,max:1,optional:true,options:[{id:"target",label:"Target"},{id:"decline",label:"Decline"}]}};
    input.legalActions=[{id:"target",label:"Target",explanation:""},{id:"decline",label:"Decline",explanation:""}];
    const f=setup(); f.live.turnPrompt=turnActionPrompt(input); f.sync();
    expect(f.live.turnPrompt!.startCollapsed).toBe(true);
    expect(Reflect.get(f.view,"turnPromptButtons").has("turn-prompt:show")).toBe(true);
    f.view.perform("turn-prompt:show");
    expect(Reflect.get(f.view,"turnPromptButtons").has("legal:target")).toBe(true);
    expect(Reflect.get(f.view,"turnPromptButtons").has("legal:decline")).toBe(true);
    expect(f.onAction).not.toHaveBeenCalled();
  });

  it("previews a dialogue name on pointer movement without selecting or changing preview settings", () => {
    const f=setup(),state=createDemoState(Array.from({length:8},(_,i)=>({id:`face-${i}`,name:`Card ${i}`})));
    const card=state.cards.find(card=>card.zone==="table")!;
    f.live.turnPrompt={key:"hover",actions:[{id:"pick",label:card.name,viewRef:card.instanceId}]};
    Reflect.set(f.view,"state",state); f.sync();
    const button=Reflect.get(f.view,"turnPromptButtons").get("legal:pick");
    const preview=vi.fn(),request=vi.fn();
    Reflect.set(f.view,"scene",{}); Reflect.set(f.view,"previewStyle","place");
    Reflect.set(f.view,"showSidePreview",preview); Reflect.set(f.view,"requestInspectionFace",request);
    Reflect.set(f.view,"guiContains",(control:unknown)=>control===button);
    Reflect.get(f.view,"onCanvasMove").call(f.view,{pointerType:"mouse",clientX:100,clientY:100});
    expect(preview).toHaveBeenCalledWith(card); expect(request).toHaveBeenCalledWith(card);
    expect(Reflect.get(f.view,"dialogueHover")).toBe(card.instanceId);
    expect(Reflect.get(f.view,"previewStyle")).toBe("place"); expect(f.onAction).not.toHaveBeenCalled();
    Reflect.get(f.view,"releaseHover").call(f.view);
    expect(Reflect.get(f.view,"dialogueHover")).toBeNull();
    f.live.presentation.publicCards.set("off-board",{viewRef:"off-board",hidden:false});
    Reflect.get(f.view,"previewDialogueCard").call(f.view,"off-board");
    expect(preview).toHaveBeenLastCalledWith({instanceId:"off-board",definitionId:"off-board"});
    Reflect.get(f.view,"releaseHover").call(f.view);
    preview.mockClear(); f.live.presentation.publicCards.set("secret",{viewRef:"secret",hidden:true});
    Reflect.get(f.view,"previewDialogueCard").call(f.view,"secret");
    expect(preview).not.toHaveBeenCalled();
  });

  it("keeps Commit available in the board-first dock for multi-target selection", () => {
    const input=observation(); input.cards=[{viewRef:"target",name:"Target",zone:"support",hidden:false}] as SeatObservation["cards"]; input.hand=[];
    input.pending={decisionId:"multi",chooserSeat:"you",youAreChooser:true,publicPrompt:"Choose targets",decision:{decisionId:"multi",kind:"target",chooserSeat:"you",prompt:"Choose targets",min:1,max:2,optional:false,
      options:[{id:"local:selection:toggle:target",label:"Target"}]}};
    input.legalActions=[{id:"local:selection:toggle:target",label:"Target",explanation:""}];
    const f=setup(); f.live.turnPrompt=turnActionPrompt(input); f.sync();
    expect(f.live.turnPrompt!.startCollapsed).toBe(true);
    const before=Reflect.get(f.view,"turnPromptRect"),buttons=Reflect.get(f.view,"turnPromptButtons");
    expect(buttons.get("legal:local:selection:confirm").isEnabled).toBe(false);
    input.legalActions.push({id:"local:selection:confirm",label:"Confirm 1 selection",explanation:""});
    Object.assign(input,{localSelectedOptionIds:["target"]});
    f.live.turnPrompt=turnActionPrompt(input); f.sync();
    expect(Reflect.get(f.view,"turnPromptRect")).toEqual(before);
    expect(buttons.get("legal:local:selection:confirm").isEnabled).toBe(true);
    expect(f.onAction).not.toHaveBeenCalled();
  });

  it("clamps the saved page when a continuing decision has fewer answers", () => {
    const f=setup(390,844);
    f.live.turnPrompt={key:"same",contentKey:"many",actions:Array.from({length:50},(_,i)=>({id:`answer-${i}`,label:`Answer ${i}`}))};
    f.sync();Reflect.set(f.view,"turnPromptPageIndex",4);f.sync();
    f.live.turnPrompt={key:"same",contentKey:"one",actions:[{id:"answer-0",label:"Answer 0"}]};f.sync();
    expect(Reflect.get(f.view,"turnPromptPageIndex")).toBe(0);
    expect(Reflect.get(f.view,"turnPromptButtons").has("legal:answer-0")).toBe(true);
  });
  it("keeps a small optional offer explicit and labels it as a decision rather than a target", () => {
    const input=observation();
    input.pending={decisionId:"offer",chooserSeat:"you",youAreChooser:true,publicPrompt:"Draw a card?",
      decision:{decisionId:"offer",kind:"list",optional:true,min:1,max:1,chooserSeat:"you",prompt:"Draw a card?",options:[]}};
    input.legalActions=[{id:"draw",label:"Draw a card",explanation:""},{id:"decline",label:"Skip",explanation:""}];
    expect(turnActionPrompt(input)).toMatchObject({compact:true,startCollapsed:false,label:"Decision pending",question:"Draw a card?",
      actions:[{id:"draw",label:"Draw a card"},{id:"decline",label:"Skip"}]});
  });
  it("keeps a hidden decision collapsed through content refreshes but opens a new choice", () => {
    const input = observation();
    input.pending = {decisionId:"choice-1",youAreChooser:true,chooserSeat:"you",publicPrompt:"Choose a payment",decision:null};
    const f = setup(); f.live.turnPrompt = turnActionPrompt(input); f.sync();
    f.view.perform("turn-prompt:hide");
    const first = f.live.turnPrompt!;
    input.version++; input.legalActions = [{id:"pay",label:"Pay 2 influence",explanation:""}];
    f.live.turnPrompt = turnActionPrompt(input); f.sync();
    expect(f.live.turnPrompt!.key).toBe(first.key);
    expect(f.live.turnPrompt!.contentKey).not.toBe(first.contentKey);
    expect(Reflect.get(f.view,"turnPromptButtons").has("turn-prompt:show")).toBe(true);
    f.view.perform("turn-prompt:show");
    expect(Reflect.get(f.view,"turnPromptButtons").has("legal:pay")).toBe(true);
    f.view.perform("turn-prompt:hide"); input.pending.decisionId = "choice-2";
    f.live.turnPrompt = turnActionPrompt(input); f.sync();
    expect(Reflect.get(f.view,"turnPromptButtons").has("legal:pay")).toBe(true);
    expect(f.onAction).not.toHaveBeenCalled();
  });
  it("starts the action menu folded, opens it with available groups, keeps Pass separate, and retains each legal move", () => {
    const input = observation();
    input.pending = {decisionId:"action",youAreChooser:true,chooserSeat:"you",publicPrompt:"Your action",decision:{decisionId:"action",kind:"action",chooserSeat:"you",options:[],min:1,max:1,optional:false,prompt:"Take an action or pass."}};
    const f = setup(); f.live.turnPrompt = turnActionPrompt(input); f.sync();
    // Folded: the table stays in view, with a button that opens the list and Pass beside it.
    expect(Reflect.get(f.view,"turnPromptButtons").has("turn-prompt:show")).toBe(true);
    expect(Reflect.get(f.view,"turnPromptButtons").has("legal:pass")).toBe(true);
    f.view.perform("turn-prompt:show");
    expect(Reflect.get(f.view,"turnPromptButtons").has("turn-prompt:show")).toBe(false);
    expect(Reflect.get(f.view,"turnPromptButtons").has("legal:pass")).toBe(true);
    input.hand=[{viewRef:"card",zone:"hand",name:"Vir Cotto",hidden:false}] as SeatObservation["hand"];
    expect(turnActionPrompt(input)!.actions.map(action=>action.id)).toEqual([ACTION_MENU+"hand",ACTION_MENU+"other"]);
    const hand: ActionObservation = {...input,actionMenuGroup:"hand"};
    expect(turnActionPrompt(hand)!.actions.map(action=>action.id)).toEqual([ACTION_MENU,"sponsor:card"]);
    expect(turnActionPrompt(hand)!.commit?.id).toBe("pass");
    input.legalActions = input.legalActions.filter(a=>a.id !== "pass");
    expect(turnActionPrompt(input)!.commit).toBeUndefined();
  });
  it.each([[1440,800,false], [390,550,true], [844,150,true]] as const)("fits illustrated action controls in the available viewport at %s × %s", (w,h,compact) => {
    const input = observation();
    input.hand = [{viewRef:"card", zone:"hand", name:"Vir Cotto", hidden:false}] as SeatObservation["hand"];
    input.legalActions.push({id:"build",label:"Build influence. Apply 3, rating +1.",explanation:""});
    input.pending = {youAreChooser:true,decision:{kind:"action"}} as SeatObservation["pending"];
    const prompt = turnActionPrompt(input)!;
    const board = {x:0,y:140,w,h};
    const sheet = actionSheetLayout(prompt,board,compact,w/2,0);
    expect(sheet.gallery).toBe(!compact);
    expect(sheet.rect.x+sheet.rect.w/2).toBe(w/2);
    expect(sheet.rect.y).toBeGreaterThanOrEqual(0);
    expect(sheet.rect.y+sheet.rect.h).toBeLessThanOrEqual(board.y+h);
    const hand = sheet.controls.find(c=>c.id==="legal:"+ACTION_MENU+"hand");
    expect(hand?.entry?.artRef).toBe("card");
    expect(sheet.controls.some(c=>c.id==="legal:pass")).toBe(true);
    for(const box of sheet.controls) {
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.y+box.h).toBeLessThanOrEqual(sheet.rect.h);
    }
  });
  it("distinguishes decline without changing the authorized label or command", () => {
    expect(decisionActionAppearance({id: "decline", label: "Leave it"})).toEqual({decline: true, label: "× Leave it"});
    expect(decisionActionAppearance({id: "no", label: "Decline the reward"}).decline).toBe(true);
    expect(decisionActionAppearance({id: "pass", label: "Pass"}).decline).toBe(false);
    const f = setup();
    f.live.turnPrompt = {key: "decline-style", actions: [{id: "accept", label: "Apply 3 influence"}, {id: "decline", label: "Do not draw"}]};
    f.live.actions = f.live.turnPrompt.actions.map(action => ({...action, id: `legal:${action.id}`, disabled: false, explanation: ""}));
    f.sync();
    const buttons = Reflect.get(f.view, "turnPromptButtons");
    expect(buttons.get("legal:decline").background).not.toBe(buttons.get("legal:accept").background);
    expect(buttons.get("legal:decline").textBlock.text).toBe("× Do not draw");
    f.view.focusAction("legal:accept");
    expect(buttons.get("legal:decline").color).toBe("#e8ad8a");
    expect(buttons.get("legal:decline").thickness).toBe(2);
    buttons.get("legal:decline").onPointerClickObservable.notifyObservers({});
    expect(f.onAction).toHaveBeenCalledExactlyOnceWith("legal:decline");
    expect(f.live.turnPrompt.actions[1]!.label).toBe("Do not draw");
  });
  it("opens the question's card for inspection without choosing it or dismissing the question", () => {
    const f = setup(390, 844), onCard = vi.fn();
    f.live.turnPrompt = { key: "card-question", question: "Choose a target.",
      source: { viewRef: "source", name: "Mass Rioting" }, actions: [{ id: "source", label: "Select this card" }] };
    Reflect.set(f.live, "onCard", onCard);
    f.sync();
    const inspect = Reflect.get(f.view, "turnPromptButtons").get("turn-prompt:inspect");
    expect(inspect).toBeDefined();
    Reflect.set(f.view, "scene", {});
    Reflect.set(f.view, "pointerPoint", () => ({ x: 200, y: 220, width: 390, height: 844 }));
    Reflect.set(f.view, "guiContains", (control: unknown) => control === inspect);
    Reflect.get(f.view, "activateTouch").call(f.view, {});
    expect(f.onAction).toHaveBeenCalledExactlyOnceWith("inspect:source");
    expect(onCard).not.toHaveBeenCalled();
    expect(Reflect.get(f.view, "dismissedTurnPrompt")).toBe("");
    f.sync();
    expect(Reflect.get(f.view, "turnPromptButtons").has("legal:source")).toBe(true);
    f.live.turnPrompt = null; f.sync(); f.onAction.mockClear();
    f.view.perform("turn-prompt:inspect"); expect(f.onAction).not.toHaveBeenCalled();
  });
  it("gives long answers full-width buttons and room for every wrapped line", () => {
    const prompt = { key: "long", question: "Choose a payment.", actions: [
      { id: "pay", label: "Build influence with Fixture Human Ambassador. Apply 3, rating +1; rotate this character." },
      { id: "decline", label: "Decline" },
    ] };
    const page = turnPromptPage(prompt, { x: 0, y: 80, w: 390, h: 310 });
    expect(page.columns).toBe(1);
    expect(page.buttonHeight).toBeGreaterThan(60);
    expect(page.height).toBeLessThanOrEqual(286);
    expect(page.pages).toBe(2);
    expect(turnPromptPage(prompt, { x: 0, y: 80, w: 390, h: 310 }, 1).actions[0]?.id).toBe("decline");
  });
  it("shows card questions with every authorized answer and hides choices from other seats", () => {
    const input = observation();
    input.pending = { decisionId: "card-question", chooserSeat: "you", youAreChooser: true,
      publicPrompt: "Spend influence for this card?", decision: null };
    input.legalActions = [{ id: "yes", label: "Spend 2 influence", explanation: "" }, { id: "no", label: "Decline", explanation: "" }];
    expect(turnActionPrompt(input)).toMatchObject({ question: "Spend influence for this card?", actions: input.legalActions.map(({id,label}) => ({id,label})) });
    const f = setup(); f.live.turnPrompt = turnActionPrompt(input);
    f.live.actions = input.legalActions.map(action => ({...action, id: `legal:${action.id}`, disabled: false})); f.sync();
    expect(Reflect.get(f.view, "turnPromptButtons").has("legal:yes")).toBe(true);
    f.view.perform("legal:yes"); expect(f.onAction).toHaveBeenCalledWith("legal:yes");
    input.pending.youAreChooser = false;
    expect(turnActionPrompt(input)).toBeNull();
  });

  it("pages dense card questions inside a phone board without losing answers", () => {
    const prompt = { key: "many", question: "Choose a card to discard.", actions: Array.from({length: 30}, (_, i) => ({id: `card-${i}`, label: `Card ${i}`})) };
    const board = {x: 0, y: 80, w: 390, h: 310};
    const first = turnPromptPage(prompt, board);
    const answers = [];
    for (let i = 0; i < first.pages; i++) {
      const page = turnPromptPage(prompt, board, i);
      expect(page.height).toBeLessThanOrEqual(board.h - 24);
      answers.push(...page.actions);
    }
    expect(answers).toEqual(prompt.actions);
  });

  it("offers every projected command and changes context with the snapshot", () => {
    expect(turnActionPrompt(observation())!.actions.map(action => action.id)).toEqual(["pass", "next", "sponsor:card"]);
    expect(turnActionPrompt(observation(2))!.key).not.toBe(turnActionPrompt(observation())!.key);
    const input = observation(); input.legalActions = [];
    expect(turnActionPrompt(input)).toBeNull();
  });

  it.each([[320,568], [390,844], [844,390], [1280,800]])("keeps the prompt in its board at %sx%s", (w,h) => {
    const board = { x: 0, y: 100, w, h: h - 152 };
    const rect = layoutTurnActionPrompt(board, 2);
    expect(rect.x).toBeGreaterThanOrEqual(board.x);
    expect(rect.y).toBeGreaterThanOrEqual(board.y);
    expect(rect.x + rect.w).toBeLessThanOrEqual(board.x + board.w);
    expect(rect.y + rect.h).toBeLessThanOrEqual(board.y + board.h);
  });

  it("places the prompt away from a card when another corner is clear", () => {
    const card = { x: 900, y: 10, w: 100, h: 200 };
    const rect = layoutTurnActionPrompt({ x: 292, y: 0, w: 988, h: 800 }, 1);
    expect(rect.x + rect.w <= card.x || rect.x >= card.x + card.w || rect.y >= card.y + card.h).toBe(true);
  });

  it("keeps other legal actions enabled and rejects an action removed by a newer snapshot", () => {
    const f = setup();
    expect(Reflect.get(f.view, "turnPromptPanel")).not.toBeNull();
    expect(Reflect.get(f.view, "overControls").call(f.view, 350, 100)).toBe(false);
    f.view.perform("legal:sponsor:card");
    expect(f.onAction).toHaveBeenCalledWith("legal:sponsor:card");
    f.view.perform("legal:pass");
    expect(f.onAction).toHaveBeenCalledWith("legal:pass");
    f.onAction.mockClear(); f.live.actions = [];
    f.view.perform("legal:pass");
    expect(f.onAction).not.toHaveBeenCalled();
  });

  it("dismisses without submitting a command and returns for the next snapshot", () => {
    const f = setup();
    f.view.perform("turn-prompt:hide");
    expect(Reflect.get(f.view, "turnPromptButtons").has("turn-prompt:show")).toBe(true);
    expect(f.onAction).not.toHaveBeenCalled();
    expect(f.view.getActions().some(action => action.id === "legal:pass")).toBe(true);
    f.sync(); expect(Reflect.get(f.view, "turnPromptButtons").has("turn-prompt:show")).toBe(true);
    f.view.perform("turn-prompt:show");
    expect(Reflect.get(f.view, "turnPromptButtons").has("legal:pass")).toBe(true);
    expect(f.onAction).not.toHaveBeenCalled();
    f.view.perform("turn-prompt:hide");
    f.live.turnPrompt = turnActionPrompt(observation(2)); f.sync();
    expect(Reflect.get(f.view, "turnPromptPanel")).not.toBeNull();
  });

  it("shows commands even when none are named Pass or Continue", () => {
    const input = observation();
    input.legalActions = [{id:"build:ambassador",label:"Build influence",explanation:""},
      {id:"vote:yes",label:"Vote in favor",explanation:""}];
    const prompt = turnActionPrompt(input)!;
    expect(prompt.actions.map(action=>action.id)).toEqual(["build:ambassador","vote:yes"]);
    const f = setup(); f.live.turnPrompt = prompt;
    f.live.actions = input.legalActions.map(action=>({...action,id:`legal:${action.id}`,disabled:false}));
    f.sync();
    for (const action of input.legalActions) {
      const button = Reflect.get(f.view,"turnPromptButtons").get(`legal:${action.id}`);
      expect(button).toBeDefined();
      button.onPointerClickObservable.notifyObservers({});
      expect(f.onAction).toHaveBeenCalledWith(`legal:${action.id}`);
    }
    expect(Reflect.get(f.view,"drawerExpanded")).toBe(false);
  });

  it("routes a phone tap to the prompt button without opening the action drawer", () => {
    const f = setup(390, 844);
    const buttons = Reflect.get(f.view, "turnPromptButtons");
    const pass = buttons.get("legal:pass");
    Reflect.set(f.view, "scene", {});
    Reflect.set(f.view, "pointerPoint", () => ({ x: 200, y: 220, width: 390, height: 844 }));
    Reflect.set(f.view, "guiContains", (control: unknown) => control === pass);
    const target = Reflect.get(f.view, "touchTarget").call(f.view, {});
    expect(target).toBe("action:legal:pass");
    Reflect.get(f.view, "activateTouch").call(f.view, {});
    expect(f.onAction).toHaveBeenCalledExactlyOnceWith("legal:pass");
    expect(Reflect.get(f.view, "drawerExpanded")).toBe(false);
  });
});

describe("edge decision dock", () => {
  it.each([[320,568],[390,844],[844,390],[1280,800]])("fits and prefers a free lower edge at %sx%s", (w,h) => {
    const board = {x:0,y:100,w,h:h-152};
    const right = {x:w-80,y:h-120,w:80,h:120};
    const rect = layoutDecisionDock(board,[right]);
    expect(rect.x).toBeGreaterThanOrEqual(board.x);
    expect(rect.x+rect.w).toBeLessThanOrEqual(board.x+board.w);
    expect(rect.y+rect.h).toBeLessThanOrEqual(board.y+board.h);
    expect(rect.y).toBeGreaterThan(board.y+board.h/2);
  });
  it("moves to another edge when both lower corners are blocked and stays stable during a decision", () => {
    const board = {x:0,y:0,w:1000,h:700};
    const blocker = {x:0,y:600,w:1000,h:100};
    const placement = new DecisionDockPlacement();
    const rect = placement.place("one",board,[blocker]);
    expect(rect.y).toBeLessThan(100);
    expect(placement.place("one",board,[])).toEqual(rect);
    expect(placement.place("two",board,[]).y).toBeGreaterThan(600);
  });
});

 describe("decision placement clear of public status", () => {
  it("left-aligns an expanded desktop decision while keeping its collapsed control at the top of the table", () => {
    const f=setup(1280,800);
    f.live.turnPrompt={key:"compact",compact:true,startCollapsed:true,label:"Your action",question:"Choose an action.",actions:[{id:"pass",label:"Pass"}]};
    f.sync();
    const dock=Reflect.get(f.view,"turnPromptRect");
    expect(dock.y).toBeLessThan(150);
    f.view.perform("turn-prompt:show");
    const expanded=Reflect.get(f.view,"turnPromptRect");
    expect(expanded.x + expanded.w/2).toBe(640);
    expect(expanded.y+expanded.h/2).toBe((800+Reflect.get(f.view,"resourceHud").call(f.view).height)/2);
    expect(expanded.y).toBeGreaterThan(dock.y);
  });
  it("anchors a decision beside open board space", () => {
    const board = {x: 292, y: 100, w: 900, h: 650};
    const rect = layoutTurnActionPrompt(board, 4);
    expect(rect.x + rect.w/2).toBe(board.x + board.w/2);
    expect(rect.y + rect.h / 2).toBe(board.y + board.h / 2);
  });
  it("reserves the desktop tension/influence column", () => {
    const f = setup(1600, 1000);
    Reflect.set(f.view, "statusWidget", {panel: {isVisible: true, widthInPixels: 279, heightInPixels: 420, scaleX: 1, scaleY: 1}});
    Reflect.set(f.view, "turnPromptKey", ""); f.sync();
    const rect = Reflect.get(f.view, "turnPromptRect");
    expect(rect.x + rect.w).toBeLessThan(1600 - 20 - 279);
  });
 });

describe("discarding directly from hand",()=>{
 it.each(["discard","hand-discard"] as const)("keeps Done for %s while retaining authorized hand actions",kind=>{
  const input=observation();
  input.hand=[{viewRef:"hand-one"},{viewRef:"hand-two"}] as SeatObservation["hand"];
  input.pending={youAreChooser:true,decision:{kind,chooserSeat:"you",options:[]}} as unknown as SeatObservation["pending"];
  input.legalActions=[{id:"done",label:"Done discarding",explanation:""},{id:"discard:hand-one",label:"Discard first",explanation:""},{id:"hand-two",label:"Discard second",explanation:""}];
  expect(turnActionPrompt(input)!.actions).toEqual([{id:"done",label:"Done discarding"}]);
  expect(input.legalActions).toHaveLength(3);
 });
});
