import { describe, expect, it } from "vitest";
import type { CardDefinition } from "@b5/rules-api";
import { cosmicLocationRefs, cosmicTable, probeCosmicLocationCore, probeCosmicLocationMechanism, probeCosmicLocationProperty, declineCosmicResponses, sponsorLocation } from "./cosmic-locations-fixtures";
import { HUMAN, command, factionOf, must, play } from "./helpers";

const ids = Object.keys(cosmicLocationRefs);

describe("cosmic locations", () => {
  it.each(ids)("sponsors %s through the legal command path", (id) => {
    probeCosmicLocationCore({ id } as CardDefinition);
  });

  it.each(ids)("resolves the printed clauses of %s", (id) => {
    probeCosmicLocationMechanism({ id } as CardDefinition);
  });

  it.each(ids)("restores %s from a snapshot", (id) => {
    probeCosmicLocationProperty({ id } as CardDefinition);
  });

  it("lets the player rotate Vorlon Space for the play that prompted it", () => {
    const engine = cosmicTable();
    const ambassador = Object.values(engine.state.instances).find(card => card.id === factionOf(engine, HUMAN).ambassadorInstanceId)!;
    ambassador.marks = { ...ambassador.marks, vorlon: 3 };
    must(command(engine, HUMAN, "setPreference", { autoDeclineOptional: false }));
    const before = engine.state.vorlonInfluence;
    const location = sponsorLocation(engine, HUMAN, "owner:1641");
    declineCosmicResponses(engine);
    expect(engine.state.pending?.options.some(option => option.id === `loc:${location.id}:vorlon`)).toBe(true);
    must(play(engine, HUMAN, `loc:${location.id}:vorlon`));
    expect(location.rotated).toBe(true);
    expect(engine.state.vorlonInfluence).toBe(before + 1);
  });
});
