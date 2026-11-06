import { expect } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import type { CardDefinition } from "@b5/rules-api";
import { createComputerSmokeMatch } from "../../../tools/import/src/computer-player-smoke";
import { injectCard } from "./card-matrix/inject";

export function probeClark(counterpart?: CardDefinition) {
  const engine = createComputerSmokeMatch(23, { opponentDeckId: "human-home-politics" });
  const seat = engine.state.factions.find(seat => seat.seatId === "narn")!;
  const clark = engine.state.instances[seat.ambassadorInstanceId!];
  const coup = catalogMap().get("owner:1130")!;
  expect(seat.unrest).toBe(2);
  for (const mark of ["conspiracy", "doom", "shadow"] as const) expect(engine["markTotal"](clark, mark)).toBe(1);
  expect(engine["sponsorInnerCircleAllowed"]("narn", coup)).toBe(false);
  if (counterpart?.primaryType === "enhancement") expect(engine["sponsorInnerCircleAllowed"]("narn", counterpart)).toBe(counterpart.name !== coup.name);
  const body = counterpart?.primaryType === "character" ? counterpart : catalogMap().get("fixture.human.diplomat")!;
  const extras = Array.from({ length: 3 }, () => injectCard(engine, "narn", body, "innerCircle"));
  extras[0].neutralized = true;
  expect(engine["sponsorInnerCircleAllowed"]("narn", coup)).toBe(true);
  extras[2].zone = "support";
  expect(engine["sponsorInnerCircleAllowed"]("narn", coup)).toBe(false);
  clark.neutralized = true;
  expect(engine["sponsorInnerCircleAllowed"]("narn", coup)).toBe(false);
  clark.suppressed = true;
  expect(engine["sponsorInnerCircleAllowed"]("narn", coup)).toBe(true);
  clark.suppressed = false;
  expect(seat.unrest).toBe(2);
  const saved = engine.snapshot();
  clark.zone = "discard";
  expect(engine["sponsorInnerCircleAllowed"]("narn", coup)).toBe(true);
  engine.restore(saved);
  expect(engine["sponsorInnerCircleAllowed"]("narn", coup)).toBe(false);
  expect(coup.coverageByRuleset["published-original-v1"]).toBe("enabled");
  expect(coup.behaviorRefsByRuleset["published-original-v1"]).toBe("enhancement.presidential-coup");
}
