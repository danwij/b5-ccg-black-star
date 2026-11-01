import { describe, expect, it } from "vitest";
import { participationSetup, enterParticipation, participationUpgradeIds } from "./participation-upgrade-fixtures";

describe("read-only participation query", () => {
  it.each(participationUpgradeIds)("%s matches unscoped rules after state changes and with overrides", id => {
    const s = participationSetup(id); enterParticipation(s);
    const card = id === "owner:932" ? s.host : s.subject;
    const check = () => {
      const before = s.engine.snapshot();
      for (const role of ["support", "oppose"] as const) {
        for (const override of [undefined, {source: "military" as const, as: "military" as const}]) {
          const expected = s.engine["calculateParticipation"](card, s.conflict, role, card.controllerSeat, override);
          expect(s.engine["canParticipate"](card, s.conflict, role, card.controllerSeat, override)).toBe(expected);
        }
      }
      expect(s.engine.snapshot()).toEqual(before);
    };
    check(); card.rotated = true; check(); card.neutralized = true; check();
    card.rotated = false; card.neutralized = false; card.neutralizedAtTurn = s.engine.state.turn; check();
    card.suppressed = true; check(); card.zone = "hand"; check();
    card.zone = "support"; s.conflict.status = "resolved"; check();
  });
});
