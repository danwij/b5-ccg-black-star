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
      for (const seat of s.engine.state.factions) {
        const expected: string[] = [];
        for (const candidate of Object.values(s.engine.state.instances).filter(c => c.controllerSeat === seat.seatId && !c.uncontrolledGlobal)) {
          for (const role of ["support", "oppose"] as const) {
            if (role === "oppose" && s.conflict.multiSide) continue;
            if (s.engine["canParticipate"](candidate, s.conflict, role)) expected.push(`${role}:${candidate.id}:${s.conflict.id}`);
          }
        }
        expect(s.engine["participationOptions"](seat.seatId, s.conflict).map(option => option.id)).toEqual(expected);
      }
      for (const attacker of Object.values(s.engine.state.instances)) {
        for (const paidRotation of [false, true]) {
          const expected = s.engine["calculateAttackTargets"](attacker, s.conflict, attacker.controllerSeat, paidRotation);
          expect(s.engine["attackTargets"](attacker, s.conflict, attacker.controllerSeat, paidRotation)).toEqual(expected);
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
