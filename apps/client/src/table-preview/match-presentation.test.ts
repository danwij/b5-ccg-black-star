import { describe, expect, it, vi } from "vitest";
import type { PublicCard, SeatObservation } from "@b5/rules-api";
import { matchPresentation } from "./match-presentation";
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
  it("shows lasting pacts separately while discarded conflict cards leave the board", () => {
    const input = observation();
    input.cards.push(card("finished-conflict", "you", "discard", { primaryType: "conflict" }));
    input.states = [{ id: "pact", kind: "free-trade", parties: ["you", "other"], active: true }];
    input.factions[0]!.displayName = "Player";
    input.factions[1]!.displayName = "Computer";
    const view = matchPresentation(input, []);
    expect(view.state.cards.some(card => card.instanceId === "finished-conflict")).toBe(false);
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
      expect(buildCards).toHaveBeenCalledTimes(1);
      expect(Reflect.get(view, "state").cards).toEqual(latest.state.cards);
      const closing = view.updateLive(make(initial));
      Reflect.set(view, "closing", true);
      responses[2]!(new Map()); await closing;
      expect(buildCards).toHaveBeenCalledTimes(1);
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
  it("switches opponent focus and reflects departed cards without retaining hidden faces", () => {
    const input = observation();
    const view = matchPresentation(input, [], "third");
    expect(view.faces.map(face => face.id)).toContain("third");
    expect(view.faces.map(face => face.id)).not.toContain("opponent");
    expect(matchPresentation(input, [], "you").state.cards.filter(card => card.seat === "opponent" && card.zone === "hand")).toHaveLength(4);
    input.cards = [];
    expect(matchPresentation(input, []).faces.map(face => face.id)).toEqual(["hand"]);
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
});
