import { describe, it, expect } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, startAction, must } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";

describe("card-specific Build Influence", () => {
  it("builds with the selected legal Inner Circle character", () => {
    const engine = startAction();
    const seat = engine.state.factions.find(faction => faction.seatId === HUMAN)!;
    const builder = injectCard(engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "innerCircle");
    expect(engine["actionOptions"](HUMAN).some(action => action.id === `build:${builder.id}`)).toBe(true);
    const before = seat.influenceRating;
    must(chooseAction(engine, HUMAN, `build:${builder.id}`));
    expect(engine.state.instances[builder.id]!.rotated).toBe(true);
    expect(engine.state.instances[seat.ambassadorInstanceId!]!.rotated).toBe(false);
    expect(engine.state.factions.find(faction => faction.seatId === HUMAN)!.influenceRating).toBe(before + 1);
  });
  it("omits build for ineligible characters or a rating of ten", () => {
    const engine = startAction();
    const seat = engine.state.factions.find(faction => faction.seatId === HUMAN)!;
    const ambassador = engine.state.instances[seat.ambassadorInstanceId!]!;
    ambassador.rotated = true;
    expect(engine["actionOptions"](HUMAN).some(action => action.id === `build:${ambassador.id}`)).toBe(false);
    ambassador.rotated = false; seat.influenceRating = 10;
    expect(engine["actionOptions"](HUMAN).some(action => action.id.startsWith("build"))).toBe(false);
  });
});
