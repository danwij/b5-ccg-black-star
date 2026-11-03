import {expect, it, vi} from "vitest";
import {withProjectionStatCache, withoutProjectionStatCache} from "../../engine-kernel/src/stats";
import {startAction, HUMAN, NARN, factionOf, must, play} from "./helpers";
import {chooseAction} from "./passive-wave-fixtures";
import {injectCard} from "./card-matrix/inject";

function setup() {
  const engine = startAction(), catalog = engine["deps"].catalog, seat = factionOf(engine, HUMAN);
  seat.influenceRating = 20; seat.appliedInfluence = 0;
  const sponsor = injectCard(engine, HUMAN, catalog.get("fixture.human.diplomat")!, "innerCircle");
  const card = injectCard(engine, HUMAN, catalog.get("fixture.human.cruiser")!, "hand");
  return {engine, catalog, seat, sponsor, card};
}

it("reuses identical quotes but separates definition, faction, host, sponsor and assistant inputs", () => {
  const {engine, catalog, seat, sponsor, card} = setup(), definition = catalog.get(card.definitionId)!;
  const definitions = [definition, {...definition, printedCost: null, undefinedInfluenceCost: true}];
  const oracle = engine["calculateSponsorCost"].bind(engine);
  const calls = vi.spyOn(engine as any, "calculateSponsorCost");
  const before = engine.snapshot();
  let combinations = 0;
  try {
    withProjectionStatCache(engine.state, catalog, () => {
      for (const def of definitions) for (const faction of [seat, factionOf(engine, NARN)])
        for (const host of [undefined, sponsor.id]) for (const source of [undefined, "faction", sponsor.id])
          for (const discount of [0, 1]) {
            const args = [faction, def, host, source, discount] as const;
            const first = engine["sponsorCost"](...args);
            expect(engine["sponsorCost"](...args)).toBe(first);
            expect(first).toBe(oracle(...args));
            combinations++;
          }
    });
    expect(calls).toHaveBeenCalledTimes(combinations);
  } finally { calls.mockRestore(); }
  expect(engine.snapshot()).toEqual(before);
  expect(engine["sponsorCost"](seat, definitions[1])).toBe("illegal");
});

it("refreshes quotes after scope exit and speculative mutations, including exceptions", () => {
  const {engine, catalog, seat, card} = setup(), definition = catalog.get(card.definitionId)!;
  const read = () => {
    const actual = engine["sponsorCost"](seat, definition);
    expect(actual).toBe(engine["calculateSponsorCost"](seat, definition));
    return actual;
  };
  const baseline = read(); expect(typeof baseline).toBe("number");
  withProjectionStatCache(engine.state, catalog, () => {
    expect(read()).toBe(baseline);
    expect(() => withoutProjectionStatCache(engine.state, () => {
      seat.bankedSponsorshipDiscount = 1;
      expect(read()).toBe(Number(baseline) - 1);
      throw new Error("preview failed");
    })).toThrow("preview failed");
    expect(read()).toBe(Number(baseline) - 1);
  });
  seat.bankedSponsorshipDiscount = 0; expect(read()).toBe(baseline);
});

it("preserves complete action quotes against uncached pricing", () => {
  const {engine} = setup(), before = engine.snapshot();
  const actual = engine["actionOptions"](HUMAN);
  const bypass = vi.spyOn(engine as any, "sponsorCost").mockImplementation((...args: any[]) =>
    engine["calculateSponsorCost"](args[0], args[1], args[2], args[3], args[4]));
  try { expect(actual).toEqual(engine["actionOptions"](HUMAN)); }
  finally { bypass.mockRestore(); }
  expect(engine.snapshot()).toEqual(before);
});

it("replays the priced sponsor choice to identical state and recipient views", () => {
  const {engine, card, sponsor} = setup();
  must(chooseAction(engine, HUMAN, `sponsor:${card.id}`));
  expect(engine.state.pending?.resume.flow).toBe("sponsor-pick");
  const snapshot = engine.snapshot();
  const command = {matchId: engine.state.matchId, commandId: "sponsor-quote-replay", expectedVersion: engine.state.version,
    kind: "submitChoice", args: {decisionId: engine.state.pending!.decisionId, optionIds: [sponsor.id]}};
  must(engine.apply(HUMAN, command));
  const settled = engine.snapshot(), views = [engine.project(HUMAN), engine.project(NARN), engine.project("spectator")];
  engine.restore(snapshot); must(engine.apply(HUMAN, command));
  expect(engine.snapshot()).toEqual(settled);
  expect([engine.project(HUMAN), engine.project(NARN), engine.project("spectator")]).toEqual(views);
});

it("charges the current price instead of trusting the saved sponsor quote", () => {
  const {engine, card, sponsor, seat} = setup();
  must(chooseAction(engine, HUMAN, `sponsor:${card.id}`));
  seat.bankedSponsorshipDiscount = 1;
  const expected = engine["calculateSponsorCost"](seat, engine["deps"].catalog.get(card.definitionId)!, card.sponsorshipHostId, sponsor.id);
  expect(typeof expected).toBe("number");
  const applied = seat.appliedInfluence;
  must(play(engine, HUMAN, sponsor.id));
  expect(factionOf(engine, HUMAN).appliedInfluence - applied).toBe(expected);
});

it("rejects sponsorship when the offered price is no longer affordable", () => {
  const {engine, card, sponsor, seat} = setup();
  must(chooseAction(engine, HUMAN, `sponsor:${card.id}`));
  seat.influenceRating = 0;
  const before = engine.snapshot();
  expect(play(engine, HUMAN, sponsor.id).ok).toBe(false);
  expect({...engine.snapshot(), receipts: before.receipts}).toEqual(before);
});
