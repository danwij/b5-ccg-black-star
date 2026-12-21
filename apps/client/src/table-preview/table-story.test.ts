import { describe, expect, it } from "vitest";
import type { SeatObservation } from "@b5/rules-api";
import { createTurnRecap, sidesLabel, storyEvents, strengthLabel, tableStory } from "./table-story";

const faction = (seatId: string, displayName: string, race: string, extra = {}) => ({ seatId, factionId: seatId, displayName, race, unrest: 1,
  influenceRating: 8, availableInfluence: 5, appliedInfluence: 3, temporaryInfluence: 0, power: 10, ...extra });
const card = (viewRef: string, controllerSeat: string, name: string, extra = {}) => ({ viewRef, name, controllerSeat, ownerSeat: controllerSeat, zone: "support", hidden: false,
  neutralized: false, normalDamage: 0, severeDamage: 0, ...extra });
const conflict = (id: string, initiatorSeat: string, extra = {}) => ({ id, initiatorSeat, type: "military", faceDown: false, name: "Border Raid", status: "declared", cardViewRef: `card-${id}`,
  support: 0, opposition: 0, sides: {}, won: null, briefing: { participants: [] }, ...extra });
const observe = (extra: Record<string, unknown> = {}) => ({ recipient: "you", turn: 4, phase: "action", activeSeat: "narn", pending: null,
  factions: [faction("you", "Earth Alliance", "Human"), faction("narn", "Narn Regime", "Narn")],
  cards: [card("bester", "you", "Bester"), card("gkar", "narn", "G'Kar")], conflicts: [], tensions: [{ from: "Narn", to: "Human", value: 2 }],
  globals: { babylon5Influence: 5, shadowInfluence: 3, vorlonInfluence: 2 }, ...extra }) as unknown as SeatObservation;

describe("table story", () => {
  it("lists a conflict's support, opposition and attackers per card, merging a card's separate contributions", () => {
    const story = tableStory(observe({ conflicts: [conflict("c1", "narn", { briefing: { targetLabel: "Earth Alliance", standing: { concealed: false, support: 4, opposition: 1 },
      participants: [{ viewRef: "gkar", role: "support", amount: 2, sideSeat: null, kind: "commitment" }, { viewRef: "gkar", role: "support", amount: 1, sideSeat: null, kind: "applied" },
        { viewRef: "bester", role: "oppose", amount: 1, sideSeat: null, kind: "commitment" }, { viewRef: "fleet", role: "attack", amount: 3, sideSeat: null, kind: "commitment" }] } })] }), [], "Narn Regime acting");
    expect(story.conflicts).toMatchObject([{ id: "c1", ref: "card-c1", owner: "Narn Regime", race: "Narn", yours: false, againstYou: true, support: 4, opposition: 1,
      supportParts: [{ ref: "gkar", amount: 3, seat: "narn" }], opposeParts: [{ ref: "bester", amount: 1, seat: "you" }], attackParts: [{ ref: "fleet", amount: 3 }] }]);
    expect(story).toMatchObject({ turn: 4, phase: 2, yourMove: false, move: "Narn Regime acting" });
    expect(story.counters.map(counter => [counter.name, counter.value])).toEqual([["Babylon 5", 5], ["Shadow", 3], ["Vorlon", 2]]);
  });

  it("gives a many-sided conflict a strength per side, strongest first, in place of unknown support and opposition", () => {
    const sided = (sides: Record<string, number>) => tableStory(observe({ conflicts: [conflict("c1", "narn", { briefing: { participants: [], standing: { concealed: false, sides } } })] }), [], "").conflicts[0]!;
    expect(sided({ you: 1, narn: 3 }).sides).toEqual([{ name: "Narn", amount: 3 }, { name: "You", amount: 1 }]);
    expect(sidesLabel(sided({ you: 1, narn: 3 }))).toBe("Narn 3 · You 1");
    expect(sidesLabel(sided({}))).toBe("No strength on any side yet");
    expect(sidesLabel({ sides: null })).toBeUndefined();
  });

  it("groups the attacks made in a conflict by the card attacked and the attacking faction, with the damage they dealt in all", () => {
    const cards = [card("bester", "you", "Bester"), card("gkar", "narn", "G'Kar"), card("fleet", "narn", "Narn Fleet"), card("londo", "centauri", "Londo")];
    const story = tableStory(observe({ cards, conflicts: [conflict("c1", "narn", { briefing: { participants: [], attacks: [
      { attackerRef: "gkar", targetRef: "bester", damage: 2 }, { attackerRef: "fleet", targetRef: "bester", damage: 3 }, { attackerRef: "gkar", targetRef: "bester", damage: 1 },
      { attackerRef: "londo", targetRef: "bester", damage: 5 }, { attackerRef: "bester", targetRef: "gkar", damage: 4 }] } }), conflict("c2", "you")] }), [], "");
    expect(story.conflicts.map(entry => entry.attacks)).toEqual([[{ to: "bester", from: ["gkar", "fleet"], damage: 6 }, { to: "bester", from: ["londo"], damage: 5 }, { to: "gkar", from: ["bester"], damage: 4 }], []]);
  });

  it("shows no numbers while a conflict's strength is concealed, and leaves out finished conflicts", () => {
    const story = tableStory(observe({ conflicts: [conflict("c1", "you", { briefing: { standing: { concealed: true }, participants: [{ viewRef: "bester", role: "support", sideSeat: null, kind: "commitment" }] } }),
      conflict("c2", "narn", { status: "resolved" })] }), [], "");
    expect(story.conflicts).toMatchObject([{ id: "c1", yours: true, againstYou: false, support: null, opposition: null, supportParts: [{ ref: "bester", amount: null }] }]);
  });

  it("reports what the others changed, and not what stayed the same or what you did yourself", () => {
    const before = observe();
    expect(storyEvents(before, observe())).toEqual([]);
    const now = observe({ cards: [card("bester", "you", "Bester", { normalDamage: 1 }), card("gkar", "narn", "G'Kar", { neutralized: true }), card("fleet", "narn", "Narn Fleet"), card("mine", "you", "My Fleet"), card("card-c1", "narn", "Border Raid")],
      conflicts: [conflict("c1", "narn", { briefing: { targetLabel: "Earth Alliance", participants: [] } }), conflict("c2", "you")], tensions: [{ from: "Narn", to: "Human", value: 4 }],
      factions: [faction("you", "Earth Alliance", "Human", { influenceRating: 9, unrest: 2 }), faction("narn", "Narn Regime", "Narn", { influenceRating: 9, power: 12 })],
      globals: { babylon5Influence: 5, shadowInfluence: 4, vorlonInfluence: 2 } });
    expect(storyEvents(before, now).map(event => `${event.who} ${event.what}`)).toEqual([
      "Narn Regime started Border Raid against you", "Your Bester took 1 damage", "G'Kar was neutralized", "Narn Regime brought Narn Fleet into play",
      "Narn tension toward Human rose to 4", "Your unrest rose to 2", "Narn Regime gained 1 influence", "Narn Regime power rose to 12", "Shadow influence rose to 4"]);
    expect(storyEvents(before, now).filter(event => event.ref).map(event => [event.ref, event.mark, event.hurt ?? false])).toEqual([
      ["card-c1", "New", false], ["bester", "−1", true], ["gkar", "Out", true], ["fleet", "New", false]]);
  });

  it("says when the others passed since the table it compares with, but not when you did", () => {
    const pass = (sequence: number, summary: string) => ({ sequence, type: "public", summary });
    const before = observe({ log: [pass(3, "Narn Regime passes.")] });
    const now = observe({ log: [pass(3, "Narn Regime passes."), pass(4, "Earth Alliance passes."), pass(5, "Narn Regime passes."), pass(6, "The measure passes."), pass(7, "Narn Regime passes.")] });
    expect(storyEvents(before, now).map(event => `${event.who} ${event.what}`)).toEqual(["Narn Regime passed 2 times"]);
    expect(storyEvents(before, observe({ log: [pass(3, "Narn Regime passes."), pass(4, "Narn Regime passes.")] })).map(event => `${event.who} ${event.what}`)).toEqual(["Narn Regime passed"]);
  });

  it("drops what it said about a card once the card has left play, and does not call a discarded card brought into play", () => {
    const before = observe(), hurt = card("bester", "you", "Bester", { normalDamage: 4 });
    expect(storyEvents(before, observe({ cards: [hurt, card("gkar", "narn", "G'Kar")] })).map(event => event.mark)).toEqual(["−4"]);
    const gone = observe({ cards: [{ ...hurt, zone: "discard" }, card("gkar", "narn", "G'Kar"), card("event", "narn", "Narn Event", { zone: "discard" })] });
    expect(storyEvents(before, gone)).toEqual([]);
    // Back from the discard pile, it is new to the table.
    expect(storyEvents(gone, observe({ cards: [card("gkar", "narn", "G'Kar"), card("event", "narn", "Narn Event")] })).map(event => [event.ref, event.mark])).toEqual([["event", "New"]]);
  });

  it("counts changes from where you left the game turn before, through every action of this one", () => {
    const recap = createTurnRecap(), hurt = { cards: [card("bester", "you", "Bester", { normalDamage: 1 }), card("gkar", "narn", "G'Kar")] };
    expect(recap(observe({ activeSeat: "you" }))).toEqual([]);
    expect(recap(observe({ activeSeat: "narn" }))).toEqual([]); // your action just ended: this is the table to compare with
    expect(recap(observe({ activeSeat: "narn", pending: { youAreChooser: true }, ...hurt }))).toHaveLength(1); // asked to respond
    expect(recap(observe({ activeSeat: "you", ...hurt }))).toHaveLength(1); // still shown during your next action
    expect(recap(observe({ activeSeat: "narn", ...hurt }))).toHaveLength(1); // and after it: one action does not clear the game turn's list
    expect(recap(observe({ activeSeat: "narn", turn: 99, ...hurt }))).toEqual([]); // a new game turn compares with where you last finished acting
    const worse = { cards: [card("bester", "you", "Bester", { normalDamage: 2 }), card("gkar", "narn", "G'Kar")] };
    expect(recap(observe({ activeSeat: "you", turn: 99, ...worse }))).toHaveLength(1);
  });

  it("still knows what changed after a reload, and ignores a saved table that is another seat's or from later", () => {
    let kept: SeatObservation | undefined;
    const store = { load: () => kept, save: (observation: SeatObservation) => { kept = observation; } };
    const hurt = { cards: [card("bester", "you", "Bester", { normalDamage: 1 }), card("gkar", "narn", "G'Kar")] };
    const first = createTurnRecap(store);
    first(observe({ activeSeat: "you", version: 4 }));
    first(observe({ activeSeat: "narn", version: 5 })); // your action ended: the table the next game turn compares with
    expect(kept?.version).toBe(4);
    first(observe({ activeSeat: "narn", version: 6, turn: 99 })); // the game turn changes: that table is saved
    expect(kept?.version).toBe(5);
    // The page reloads: a new recap starts from the saved table, in either player's action.
    expect(createTurnRecap(store)(observe({ activeSeat: "narn", version: 7, turn: 99, ...hurt }))).toHaveLength(1);
    expect(createTurnRecap(store)(observe({ activeSeat: "you", version: 8, turn: 99, ...hurt }))).toHaveLength(1);
    expect(kept?.version).toBe(5);
    expect(createTurnRecap(store)(observe({ activeSeat: "narn", version: 3, ...hurt }))).toEqual([]); // saved table is from later: another match
    kept = observe({ activeSeat: "narn", version: 5, recipient: "narn" });
    expect(createTurnRecap(store)(observe({ activeSeat: "narn", version: 7, ...hurt }))).toEqual([]); // another seat's
  });

  it("puts the strength a conflict would have at resolution in brackets", () => {
    const story = tableStory(observe({ conflicts: [conflict("c1", "narn", { currentStrength: { basis: "current-phase", support: 6, opposition: 2, requiredMargin: 1, resolutionSupport: 8, resolutionOpposition: 2 } })] }) as unknown as SeatObservation, [], "");
    expect(story.conflicts[0]).toMatchObject({ support: 6, resolutionSupport: 8 });
    expect(strengthLabel(6, 8)).toBe("6 (8)");
    expect(strengthLabel(2, 2)).toBe("2");
    expect(strengthLabel(2, null)).toBe("2");
  });
});
