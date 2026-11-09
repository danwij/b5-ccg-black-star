import { describe, expect, it } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { hitTable, layoutMatchTable, pageTableActions } from "./table-layout";

function baseObservation(extraFactions: SeatObservation["factions"] = []): SeatObservation {
  return {
    recipient: "seat-1",
    status: "playing",
    phase: "action",
    turn: 1,
    activeSeat: "seat-1",
    hand: [
      {
        viewRef: "h1",
        name: "Diplomat",
        primaryType: "character",
        ownerSeat: "seat-1",
        controllerSeat: "seat-1",
        zone: "hand",
        rotated: false,
        neutralized: false,
        normalDamage: 0,
        severeDamage: 0,
        marks: {},
        hidden: false,
      },
    ],
    cards: [
      {
        viewRef: "b1",
        name: "Ambassador",
        primaryType: "character",
        ownerSeat: "seat-1",
        controllerSeat: "seat-1",
        zone: "innerCircle",
        rotated: false,
        neutralized: false,
        normalDamage: 0,
        severeDamage: 0,
        marks: {},
        hidden: false,
      },
      {
        viewRef: "o1",
        name: "Enemy Fleet",
        primaryType: "fleet",
        ownerSeat: "seat-2",
        controllerSeat: "seat-2",
        zone: "support",
        rotated: false,
        neutralized: false,
        normalDamage: 0,
        severeDamage: 0,
        marks: {},
        hidden: false,
      },
    ],
    factions: [
      {
        seatId: "seat-1",
        displayName: "You",
        race: "Human",
        factionId: "human-1",
        influenceRating: 10,
        appliedInfluence: 0,
        temporaryInfluence: 0,
        availableInfluence: 10,
        power: 0,
        unrest: 0,
        ambassadorViewRef: "b1",
        innerCircle: 1,
        eliminated: false,
        forfeitCause: null,
        designations: [],
      },
      {
        seatId: "seat-2",
        displayName: "Scripted",
        race: "Narn",
        factionId: "narn-2",
        influenceRating: 10,
        appliedInfluence: 0,
        temporaryInfluence: 0,
        availableInfluence: 10,
        power: 0,
        unrest: 0,
        ambassadorViewRef: null,
        innerCircle: 0,
        eliminated: false,
        forfeitCause: null,
        designations: [],
      },
      ...extraFactions,
    ],
    opponentHandCounts: { "seat-2": 3, "seat-3": 2, "seat-4": 4 },
    deckCounts: { "seat-1": 40, "seat-2": 40, "seat-3": 40, "seat-4": 40 },
    discardCounts: { "seat-1": 0, "seat-2": 0, "seat-3": 0, "seat-4": 0 },
    legalActions: [{ id: "pass", label: "Pass", explanation: "Pass" }],
    pending: null,
  } as unknown as SeatObservation;
}

it.each([390,1280])("makes every large-hand card reachable without overflowing at width %s", width => {
  const input=baseObservation();
  input.hand=Array.from({length:19},(_,index)=>({...input.hand[0],viewRef:`hand-${index}`,name:`Card ${index}`}));
  const first=layoutMatchTable(width,844,input,null,0,0,true,undefined,{hideActionBar:true});
  const seen:string[]=[];
  for(let page=0;page<first.handPages!;page++){
    const layout=layoutMatchTable(width,844,input,null,0,0,true,undefined,{handPage:page,hideActionBar:true});
    for(const card of layout.ownHand){
      expect(card.x).toBeGreaterThanOrEqual(0);expect(card.x+card.w).toBeLessThanOrEqual(width);
      seen.push(card.card.viewRef);
    }
    expect(layout.hits.some(hit=>hit.kind==="action"&&!hit.id.startsWith("hand-page:"))).toBe(false);
    const next=layout.hits.find(hit=>hit.id==="hand-page:next");
    if(page+1<first.handPages!){expect(next).toBeDefined();expect(hitTable(layout.hits,next!.x+next!.w/2,next!.y+next!.h/2)?.id).toBe(next!.id);}
  }
  expect(seen).toEqual(input.hand.map(card=>card.viewRef));
});

describe("match table layout", () => {
  it.each([390, 1280])("keeps generated conflict cards inspectable in the canvas fallback at width %s", width => {
    const input = baseObservation();
    const token = {...input.hand[0]!, viewRef: "conflict-token:pawn", zone: "support" as const, primaryType: "conflict", name: "The Secret Masters",
      conflictToken: {conflictId: "pawn", type: "Intrigue and Psi", participationAbilities: ["intrigue", "psi"] as const, oppositionAbilities: ["psi"] as const}};
    input.conflicts = [{id: "pawn", initiatorSeat: input.recipient, type: "untyped", name: "Pawn", faceDown: false, status: "initiated", tokenCard: token}] as unknown as SeatObservation["conflicts"];
    const layout = layoutMatchTable(width, 900, input);
    expect(layout.conflicts[0]?.tokenCard?.viewRef).toBe(token.viewRef);
    expect(layout.conflicts[0]?.text).toContain("Intrigue and Psi");
    const hit = layout.hits.find(entry => entry.kind === "conflict")!;
    expect(hit.viewRef).toBe(token.viewRef);
    expect(hit.x).toBeGreaterThanOrEqual(0);
    expect(hit.x + hit.w).toBeLessThanOrEqual(width);
    expect(hit.h).toBeGreaterThan(64 * 510 / 356);
    input.conflicts[0]!.status = "resolved";
    expect(layoutMatchTable(width, 900, input).conflicts).toHaveLength(0);
  });
  it.each([390, 1280])("keeps tutorial card actions on cards at width %s while leaving table choices visible", width => {
    const observation = baseObservation();
    observation.legalActions.unshift({ id: "build:b1", label: "Build influence", explanation: "Build" });
    const normal = layoutMatchTable(width, 844, observation);
    expect(normal.hits.some(hit => hit.id === "action:build:b1")).toBe(true);
    const guided = layoutMatchTable(width, 844, observation, null, 0, 0, true);
    expect(guided.hits.some(hit => hit.id === "action:build:b1")).toBe(false);
    expect(guided.hits.some(hit => hit.id === "action:pass")).toBe(true);
    expect(guided.legalViewRefs.has("b1")).toBe(true);
    expect(guided.hits.some(hit => hit.kind === "card" && hit.viewRef === "b1")).toBe(true);
  });
  it("uses duel dual-band layout for one opponent", () => {
    const layout = layoutMatchTable(1200, 800, baseObservation());
    expect(layout.arrangement).toBe("duel");
    expect(layout.opponents).toHaveLength(1);
    expect(layout.opponents[0].role).toBe("facing");
    expect(layout.ownHand[0].y).toBeGreaterThan(layout.ownBoard[0].y);
    expect(layout.opponentBoard[0].y).toBeLessThan(layout.ownBoard[0].y);
    expect(layout.opponentHandBacks).toHaveLength(3);
    expect(layout.opponentHandBacks[0].y).toBeLessThan(layout.opponentBoard[0].y);
  });

  it("does not mirror duel bands for multiple opponents", () => {
    const layout = layoutMatchTable(
      1200,
      800,
      baseObservation([
        {
          seatId: "seat-3",
          displayName: "Centauri",
          race: "Centauri",
          factionId: "centauri-3",
          influenceRating: 10,
          appliedInfluence: 0,
          temporaryInfluence: 0,
          availableInfluence: 8,
          power: 0,
          unrest: 0,
          ambassadorViewRef: null,
          innerCircle: 0,
          eliminated: false,
          forfeitCause: null,
          designations: [],
        },
        {
          seatId: "seat-4",
          displayName: "Minbari",
          race: "Minbari",
          factionId: "minbari-4",
          influenceRating: 10,
          appliedInfluence: 0,
          temporaryInfluence: 0,
          availableInfluence: 9,
          power: 0,
          unrest: 0,
          ambassadorViewRef: null,
          innerCircle: 0,
          eliminated: false,
          forfeitCause: null,
          designations: [],
        },
      ]),
    );
    expect(layout.arrangement).toBe("multi-pending");
    expect(layout.opponents).toHaveLength(3);
    expect(layout.opponents.every((lane) => lane.board.length === 0)).toBe(true);
    expect(layout.prompt.text).toMatch(/Multi-seat/);
  });

  it("gives each initiated conflict a center strip with its standing", () => {
    const observation = baseObservation();
    observation.conflicts = [{
      id: "c1",
      initiatorSeat: "seat-1",
      type: "diplomacy",
      faceDown: false,
      name: "Diplomacy",
      status: "initiated",
      resolveFirst: false,
      support: 0,
      opposition: 0,
      sides: {},
      won: null,
      rewardThresholdMet: null,
      contested: null,
      cardViewRef: "war-card",
      briefing: {
        targetLabel: "Scripted",
        standing: { concealed: false, support: 4, opposition: 1, requiredMargin: 1 },
        participants: [{ viewRef: "b1", name: "Ambassador", role: "support", sideSeat: "seat-1", amount: 4, kind: "commitment" }],
      },
    }];
    const layout = layoutMatchTable(1200, 800, observation);
    const hit = layout.hits.find(entry => entry.id === "conflict:c1");
    expect(hit?.kind).toBe("conflict");
    expect(hit?.band).toBe("center");
    expect(hit?.viewRef).toBe("war-card");
    expect(layout.conflicts[0].text).toContain("Support 4 · Opposition 1");
    expect(layout.conflicts[0].text).toContain("Ambassador supports You (4)");
    expect(layout.conflicts[0].y + layout.conflicts[0].h).toBeLessThanOrEqual(layout.prompt.y);
    observation.pending = {
      youAreChooser: true,
      decision: { chooserSeat: "seat-1", conflictId: "c1", prompt: "Choose which side Ambassador supports in Diplomacy.", options: [], min: 1, max: 1 },
    } as unknown as SeatObservation["pending"];
    const choosing = layoutMatchTable(1200, 800, observation);
    expect(choosing.prompt.text).toContain("Choose which side Ambassador supports in Diplomacy");
    expect(choosing.conflicts[0].highlighted).toBe(true);
  });

  it("places a discard pile beside each deck", () => {
    const observation = baseObservation();
    observation.discardCounts = { "seat-1": 2, "seat-2": 1, "seat-3": 0, "seat-4": 0 };
    const layout = layoutMatchTable(1200, 800, observation);
    const own = layout.hits.find(hit => hit.id === "pile:own-discard");
    const other = layout.hits.find(hit => hit.id === "pile:discard:seat-2");
    expect(own?.label).toBe("Discard 2");
    expect(other?.label).toBe("Discard 1");
    expect(own && own.x).toBeGreaterThan(layout.ownDeck.x);
    expect(other?.x).toBe(layout.opponentDeck.x);
    expect(other && other.y).toBeLessThan(layout.opponentDeck.y);
    expect(hitTable(layout.hits, own!.x + own!.w / 2, own!.y + own!.h / 2)?.id).toBe("pile:own-discard");
    expect(hitTable(layout.hits, other!.x + other!.w / 2, other!.y + other!.h / 2)?.id).toBe("pile:discard:seat-2");
    const multi = layoutMatchTable(1200, 800, baseObservation([
      { ...observation.factions[1], seatId: "seat-3", displayName: "Centauri", factionId: "centauri-3" },
    ]));
    expect(multi.hits.filter(hit => hit.id.startsWith("pile:discard:")).map(hit => hit.seatId).sort()).toEqual(["seat-2", "seat-3"]);
  });

  it("hits own hand cards for selection", () => {
    const layout = layoutMatchTable(1200, 800, baseObservation());
    const hand = layout.ownHand[0];
    expect(hitTable(layout.hits, hand.x + 8, hand.y + 8)?.id).toBe("card:h1");
  });

  it("lays out All/DM chat chrome when social is enabled", () => {
    const layout = layoutMatchTable(1200, 800, baseObservation(), {
      enabled: true,
      you: "seat-1",
      channel: "all",
      humans: [
        { seatId: "seat-1", displayName: "Host" },
        { seatId: "seat-2", displayName: "Guest" },
      ],
    });
    expect(layout.chat).not.toBeNull();
    expect(layout.chat?.tabs.some((tab) => tab.id === "all")).toBe(true);
    expect(layout.chat?.tabs.some((tab) => tab.id === "seat-2")).toBe(true);
    expect(hitTable(layout.hits, layout.chat!.mic.x + 2, layout.chat!.mic.y + 2)?.id).toBe("chat:mic");
  });
});


describe("private shown-hand geometry", () => {
  it.each([[1200,800,2],[390,844,2],[390,844,3]])("%s by %s with %s seats exposes only privately shown foreign deck cards",(width,height,seats)=>{
    const observation=baseObservation();if(seats===3)observation.factions.push({...observation.factions[1],seatId:"seat-3"});
    observation.cards.push(...Array.from({length:3},(_,index)=>({...observation.hand[0],viewRef:`deck-shown-${index}`,ownerSeat:"seat-2",controllerSeat:"seat-2",zone:"deck" as const})));
    observation.pending={decisionId:"review-deck",chooserSeat:"seat-1",youAreChooser:true,publicPrompt:"Reviewing a deck",decision:{decisionId:"review-deck",kind:"hand-inspection",optional:false,prompt:"Review shown deck",chooserSeat:"seat-1",min:1,max:1,options:[{id:"done",label:"Finished reviewing"}]}};
    const layout=layoutMatchTable(width,height,observation),lane=layout.opponents.find(l=>l.seatId==="seat-2")!;expect(lane.board.map(entry=>entry.card.viewRef)).toEqual(["deck-shown-0","deck-shown-1","deck-shown-2"]);
    for(const card of lane.board){expect(card.y+card.h).toBeLessThanOrEqual(layout.prompt.y);expect(hitTable(layout.hits,card.x+card.w/2,card.y+card.h/2)?.viewRef).toBe(card.card.viewRef);}
  });

  it.each([[1200, 700], [390, 844]])("%s by %s keeps multi-seat shown cards clear of other decks", (width, height) => {
    const observation = baseObservation(); observation.factions.push({ ...observation.factions[1], seatId: "seat-3" });
    observation.cards.push(...Array.from({ length: 3 }, (_, index) => ({ ...observation.hand[0], viewRef: "shown-" + index, ownerSeat: "seat-2", controllerSeat: "seat-2", zone: "hand" as const })));
    observation.pending = { decisionId: "review", chooserSeat: "seat-1", youAreChooser: true, publicPrompt: "Reviewing a hand", decision: { decisionId: "review", kind: "hand-inspection", optional: false, prompt: "Review shown cards", chooserSeat: "seat-1", min: 1, max: 1, options: [{ id: "done", label: "Finished reviewing" }] } };
    const layout = layoutMatchTable(width, height, observation); expect(layout.prompt.text).toBe("Review shown cards");
    for (const card of layout.opponents[0].board) { expect(card.y + card.h).toBeLessThanOrEqual(layout.prompt.y); expect(hitTable(layout.hits, card.x + card.w / 2, card.y + card.h / 2)?.viewRef).toBe(card.card.viewRef); }
  });
  it.each([[1200, 800], [390, 844], [320, 700]])("%s by %s keeps every shown card inspectable", (width, height) => {
    const observation = baseObservation();
    observation.cards.push(...Array.from({ length: 3 }, (_, index) => ({ ...observation.hand[0], viewRef: "shown-" + index, ownerSeat: "seat-2", controllerSeat: "seat-2", zone: "hand" as const })));
    observation.pending = { decisionId: "review", chooserSeat: "seat-1", youAreChooser: true, publicPrompt: "Reviewing a hand", decision: { decisionId: "review", kind: "hand-inspection", optional: false, prompt: "Review shown cards", chooserSeat: "seat-1", min: 1, max: 1, options: [{ id: "done", label: "Finished reviewing" }] } };
    const layout = layoutMatchTable(width, height, observation);
    expect(layout.opponentHandBacks).toHaveLength(0);
    for (const index of [0, 1, 2]) {
      const card = layout.opponents[0].board.find(entry => entry.card.viewRef === "shown-" + index)!;
      expect(card).toBeDefined(); expect(card.x).toBeGreaterThanOrEqual(0); expect(card.x + card.w).toBeLessThanOrEqual(width);
      expect(hitTable(layout.hits, card.x + card.w / 2, card.y + card.h / 2)?.viewRef).toBe(card.card.viewRef);
    }
    expect(layout.ownHand.map(entry => entry.card.viewRef)).toEqual(["h1"]);
  });
});


describe("complete private choice paging", () => {
  it.each([true, false])("keeps every option reachable, phone=%s", phone => {
    const actions = Array.from({ length: 41 }, (_, index) => ({ id: String(index), label: "Apply " + index }));
    const pages = pageTableActions(actions, phone).pages;
    const reached = Array.from({ length: pages }, (_, page) => pageTableActions(actions, phone, page).choices).flat();
    expect(reached).toEqual(actions);
    expect(pageTableActions(actions, phone, 999).page).toBe(pages - 1);
    expect(pageTableActions(actions, phone, -1).page).toBe(0);
  });
  it("shows the discard cards corresponding to the current mobile choice page", () => {
    const observation = baseObservation(); observation.hand = Array.from({ length: 9 }, (_, index) => ({ ...observation.hand[0], viewRef: "hand-" + index }));
    observation.pending = { decisionId: "discard", chooserSeat: "seat-1", youAreChooser: true, publicPrompt: "Choosing discards", decision: { decisionId: "discard", kind: "hand-discard", optional: false, prompt: "Choose a card", chooserSeat: "seat-1", min: 1, max: 1, options: observation.hand.map(card => ({ id: card.viewRef, label: card.name! })) } };
    const layout = layoutMatchTable(390, 844, observation, null, 0, 3);
    expect(layout.ownHand.map(entry => entry.card.viewRef)).toEqual(["hand-6", "hand-7"]);
    expect(layout.hits.filter(hit => hit.kind === "action").map(hit => hit.id)).toContain("action:hand-7");
    expect(layout.hits.filter(hit => hit.kind === "action").map(hit => hit.id)).toContain("action:local:actions:next");
  });
});


describe("archival board", () => {
  it("keeps in-play cards when the whole deck is revealed without an inspection", () => {
    const observation = baseObservation();
    observation.cards.push(...Array.from({ length: 12 }, (_, index) => ({ ...observation.hand[0]!, viewRef: `deck-${index}`, zone: "deck" as const })));
    observation.cards.push(...Array.from({ length: 8 }, (_, index) => ({ ...observation.cards[1]!, viewRef: `opp-deck-${index}`, ownerSeat: "seat-2", controllerSeat: "seat-2", zone: "deck" as const })));
    const layout = layoutMatchTable(1200, 800, observation);
    expect(layout.ownBoard.map(card => card.card.viewRef)).toEqual(["b1"]);
    expect(layout.opponents[0]!.board.map(card => card.card.viewRef)).toEqual(["o1"]);
    expect(layout.opponentHandBacks.length).toBeGreaterThan(0);
  });
});

describe("private deck inspection geometry", () => {
  it.each([[1200, 800], [390, 844], [320, 700]])("%s by %s shows three ordered deck cards with inspect hits", (width, height) => {
    const observation = baseObservation();
    observation.cards.push(...Array.from({ length: 3 }, (_, index) => ({ ...observation.hand[0], viewRef: "peek-" + index, zone: "deck" as const })));
    observation.pending = { decisionId: "peek", chooserSeat: "seat-1", youAreChooser: true, publicPrompt: "Reviewing cards", decision: { decisionId: "peek", kind: "hand-inspection", optional: false, prompt: "Review the shown deck", chooserSeat: "seat-1", min: 1, max: 1, options: [{ id: "done", label: "Finished reviewing" }] } };
    const layout = layoutMatchTable(width, height, observation); expect(layout.ownBoard.map(card => card.card.viewRef)).toEqual(["peek-0", "peek-1", "peek-2"]);
    for (const card of layout.ownBoard) expect(hitTable(layout.hits, card.x + card.w / 2, card.y + card.h / 2)?.viewRef).toBe(card.card.viewRef);
  });
});
