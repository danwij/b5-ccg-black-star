import { describe, expect, it } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { currentAbility } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { fleetMilitary, probeSecurityFleet, securityCard, securityFleetIds, securitySetup } from "./security-fleet-fixtures";

const setup = (id: string, sponsor = true) => securitySetup(securityCard(id), sponsor);
const securityIds = securityFleetIds.filter((id) => id !== "owner:1662");

describe("Security Fleets / Warlock Destroyers: R1 sponsorship, used ability, C17 C20 C24", () => {
  it.each(securityFleetIds)("%s executes its complete printed behavior", (id) => { probeSecurityFleet(securityCard(id)); });

  it.each(securityIds)("%s cannot be sponsored with only one active faction of its race", (id) => {
    const s = setup(id, false); factionOf(s.engine, NARN).race = "Non-Aligned";
    expect(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
    expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
  });

  it.each(securityIds)("%s does not count an eliminated faction", (id) => {
    const s = setup(id, false); factionOf(s.engine, NARN).eliminated = true;
    expect(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`).ok).toBe(false);
  });

  it.each(["owner:1303", "owner:1306"])("%s uses Military for support, resolution, and incoming attacks", (id) => {
    const s = setup(id); const type = id === "owner:1303" ? "intrigue" : "diplomacy";
    const target = cards(s.engine.state, NARN, "fixture.narn.cruiser")[0]; target.zone = "support";
    const conflict = conflictFor(s.engine, target.id, "military"); conflict.type = type;
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
    expect(conflict.commitments.find((entry) => entry.instanceId === s.subject.id)?.asAbility).toBe("military");
    const scorer = s.engine as unknown as { scoreConflict(value: typeof conflict): void };
    scorer.scoreConflict(conflict);
    expect(conflict.support).toBe(fleetMilitary(s));
    // Restore the unresolved conflict for its attack action.
    conflict.status = "initiated";
    const attacker = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support");
    attacker.printedDelta.military = 1;
    const damage = currentAbility(s.engine.state, attacker, catalogMap().get(attacker.definitionId)!, "military", catalogMap());
    must(chooseAction(s.engine, NARN, `attack:${attacker.id}:${s.subject.id}:${conflict.id}`));
    expect(s.subject.normalDamage === damage || s.subject.neutralized).toBe(true);
  });

  it.each(["owner:1303", "owner:1306"])("%s can oppose with Military but cannot use its special permission while blanked", (id) => {
    const s = setup(id); const target = cards(s.engine.state, NARN, "fixture.narn.cruiser")[0]; target.zone = "support";
    const conflict = conflictFor(s.engine, target.id); conflict.type = id === "owner:1303" ? "intrigue" : "diplomacy";
    s.subject.suppressed = true;
    expect(chooseAction(s.engine, HUMAN, `oppose:${s.subject.id}:${conflict.id}`).ok).toBe(false);
    s.engine.state.instances[s.subject.id].suppressed = false;
    must(chooseAction(s.engine, HUMAN, `oppose:${s.subject.id}:${conflict.id}`));
    expect(s.engine.state.conflicts[0].commitments.find((entry) => entry.instanceId === s.subject.id)?.sourceAbility).toBe("military");
  });

  it.each(["owner:1303", "owner:1306"])("%s cannot use its Military permission for a different conflict type", (id) => {
    const s = setup(id); const target = cards(s.engine.state, NARN, "fixture.narn.cruiser")[0]; target.zone = "support";
    const conflict = conflictFor(s.engine, target.id); conflict.type = id === "owner:1303" ? "diplomacy" : "intrigue";
    expect(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });

  it("the two-faction requirement is only a sponsorship gate", () => {
    const s = setup("owner:1303"); factionOf(s.engine, NARN).race = "Human";
    const target = cards(s.engine.state, NARN, "fixture.narn.cruiser")[0]; target.zone = "support";
    const conflict = conflictFor(s.engine, target.id); conflict.type = "intrigue";
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
    expect(s.subject.rotated).toBe(true);
  });

  it("Minbari Security Fleet counts a named fleet anywhere in play once, including neutralized/blanked", () => {
    const s = setup("owner:1305"); const base = fleetMilitary(s);
    const def = OWNER_POOL.find((card) => card.name === "Grey Council Fleet")!;
    const first = injectCard(s.engine, NARN, def, "support"); first.neutralized = true; first.suppressed = true;
    expect(fleetMilitary(s)).toBe(base + 2);
    const second = injectCard(s.engine, HUMAN, def, "support"); expect(fleetMilitary(s)).toBe(base + 2);
    first.zone = "discard"; second.zone = "hand"; expect(fleetMilitary(s)).toBe(base);
    second.zone = "support"; s.subject.suppressed = true; expect(fleetMilitary(s)).toBe(base);
  });

  it("Minbari Security Fleet rechecks its damage threshold when the named fleet leaves", () => {
    const s = setup("owner:1305"); const base = fleetMilitary(s);
    const peer = injectCard(s.engine, NARN, OWNER_POOL.find((card) => card.name === "Grey Council Fleet")!, "support");
    s.subject.normalDamage = base + 1;
    expect(s.subject.neutralized).toBe(false);
    peer.zone = "discard";
    must(chooseAction(s.engine, HUMAN, "pass"));
    expect(s.engine.state.instances[s.subject.id].neutralized).toBe(true);
  });

  it.each([0, 1, 2, 3])("Warlock Destroyers requires membership or three actual marks; marks=%s", (marks) => {
    const s = setup("owner:1662", false); s.sponsor.marks.vorlon = marks;
    const result = chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`);
    if (marks < 3) expect(result.ok).toBe(false);
    else {
      must(result);
      while (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
      expect(s.subject.zone).toBe("support");
    }
  });

  it("Warlock Destroyers accepts active ISA membership without marks", () => {
    const s = setup("owner:1662", false); s.sponsor.marks.vorlon = 0;
    s.engine.state.isa.exists = true; s.engine.state.isa.members = [HUMAN];
    must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
    while (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.subject.zone).toBe("support");
  });

  it("Warlock Destroyers does not double-count printed marks or count off-board marks", () => {
    const s = setup("owner:1662", false); s.sponsor.marks.vorlon = 0;
    const def = OWNER_POOL.find((card) => (card.printedMarks.vorlon ?? 0) > 0)!;
    const peer = injectCard(s.engine, HUMAN, def, "support"); peer.marks = { vorlon: 2 };
    const offboard = injectCard(s.engine, HUMAN, catalogMap().get("fixture.human.diplomat")!, "hand"); offboard.marks.vorlon = 10;
    expect(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`).ok).toBe(false);
  });

  it("Warlock Destroyers keeps working after its sponsorship condition disappears", () => {
    const s = setup("owner:1662"); s.sponsor.marks.vorlon = 0;
    const target = cards(s.engine.state, NARN, "fixture.narn.cruiser")[0]; target.zone = "support";
    const conflict = conflictFor(s.engine, target.id, "military");
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
    expect(s.subject.rotated).toBe(true);
  });

  it("Human Security Fleet deals non-attack damage through armor", () => {
    const s = setup("owner:1304");
    const target = injectCard(s.engine, NARN, catalogMap().get("fixture.human.diplomat")!, "support");
    target.attackDamageResistUntilEot = 10;
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, target.id));
    expect(target.normalDamage).toBe(1); expect(s.subject.rotated).toBe(true);
  });

  it("Human Security Fleet rejects an illegal race and rechecks a departed target", () => {
    const s = setup("owner:1304");
    const human = injectCard(s.engine, NARN, catalogMap().get("fixture.human.diplomat")!, "support");
    const nonHuman = cards(s.engine.state, NARN, "fixture.narn.ambassador")[0];
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    expect(s.engine.state.pending?.options.some((option) => option.id === nonHuman.id)).toBe(false);
    human.zone = "discard";
    expect(play(s.engine, HUMAN, human.id).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });

  it.each(["blank", "neutralized-this-turn", "left-play"])("Human Security Fleet cannot activate when %s", (mode) => {
    const s = setup("owner:1304");
    if (mode === "blank") s.subject.suppressed = true;
    if (mode === "neutralized-this-turn") s.subject.neutralizedAtTurn = s.engine.state.turn;
    if (mode === "left-play") s.subject.zone = "discard";
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false);
  });

  it("Human Security Fleet resumes its target choice from a serialized snapshot", () => {
    const s = setup("owner:1304");
    const target = injectCard(s.engine, NARN, catalogMap().get("fixture.human.diplomat")!, "support");
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())); s.engine.restore(snapshot);
    must(play(s.engine, HUMAN, target.id));
    expect(s.engine.state.instances[target.id].normalDamage).toBe(1);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);
  });
});
