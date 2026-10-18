import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { factionGroupIds, factionGroupCard, factionGroupSetup, factionGroupRating, groupConflict, resolveGroupConflict, probeFactionGroup } from "./faction-group-fixtures";
function value(s: ReturnType<typeof factionGroupSetup>) {
  if (s.definition.id === "owner:839") { const c = groupConflict(s); s.engine["scoreConflict"](c); return c.opposition; }
  if (s.definition.id === "owner:1695") return s.engine["sponsorCost"](factionOf(s.engine, HUMAN), factionGroupCard("owner:909"));
  if (s.definition.id === "owner:942") { groupConflict(s).war = true; return factionGroupRating(s, "leadership"); }
  return factionGroupRating(s, s.definition.id === "owner:1224" ? "diplomacy" : "leadership");
}
describe("faction groups / R1 sponsorship, continuous abilities and automatic opposition", () => {
  for (const id of factionGroupIds) {
    it(`${id}: full paid entry and printed effects`, () => { probeFactionGroup(factionGroupCard(id)); });
    for (const mode of ["blanked", "departed", "neutralized", "foreign"]) it(`${id}: ${mode} source stops affecting the original faction`, () => {
      const s = factionGroupSetup(id), before = value(s); if (mode === "blanked") s.subject.suppressed = true; else if (mode === "departed") s.subject.zone = "discard"; else if (mode === "neutralized") s.subject.neutralized = true; else s.subject.controllerSeat = NARN;
      expect(value(s)).not.toBe(before);
    });
    it(`${id}: passive text does not grant an activated action`, () => { const s = factionGroupSetup(id); expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false); });
    it(`${id}: snapshot reproduces resolution or a legal following action`, () => {
      const s = factionGroupSetup(id); const c = groupConflict(s); if (id === "owner:942") c.war = true; const snap = s.engine.snapshot();
      const run = () => { if (id === "owner:839") resolveGroupConflict(s); else must(chooseAction(s.engine, HUMAN, "pass")); };
      run(); const { receipts: a, ...first } = s.engine.snapshot(); s.engine.restore(snap); run(); const { receipts: b, ...second } = s.engine.snapshot(); expect(second).toEqual(first);
    });
  }
  it("Loyal Guardsmen uses automatic opposition, not participants, and excludes foreign targets or the wrong conflict type", () => {
    for (const mode of ["foreign", "wrong-type", "own-card", "faction", "targetless"]) { const s = factionGroupSetup("owner:839"); const c = groupConflict(s, mode === "faction" ? undefined : s.peer.id);
      if (mode === "targetless") { c.targetFactionSeat = null; c.targetCardId = null; }
      if (mode === "foreign") s.peer.controllerSeat = NARN; if (mode === "wrong-type") c.type = "diplomacy";
      resolveGroupConflict(s); expect(c.opposition).toBe(mode === "own-card" || mode === "faction" ? 3 : 0); expect(c.contested).toBe(false); expect(c.commitments).toHaveLength(0);
    }
  });
  it("Motivated Leaders applies to a war targeting an own location, but not a canceled war or another faction", () => {
    const s = factionGroupSetup("owner:942"); const location = injectCard(s.engine, HUMAN, factionGroupCard("owner:1146"), "support"); const c = groupConflict(s); c.war = true; c.targetFactionSeat = null; c.targetLocationId = location.id;
    expect(factionGroupRating(s, "leadership")).toBe(3); location.controllerSeat = NARN; expect(factionGroupRating(s, "leadership")).toBe(2); location.controllerSeat = HUMAN; c.status = "canceled"; expect(factionGroupRating(s, "leadership")).toBe(2);
  });
  it("caste auras filter control, race and caste, work while rotated, and do not create Psi or Military", () => {
    for (const id of ["owner:1224", "owner:1664"]) { const s = factionGroupSetup(id); s.subject.rotated = true; expect(factionGroupRating(s, "leadership")).toBe(id === "owner:1224" ? 1 : 3); expect(factionGroupRating(s, "psi")).toBe(0); expect(factionGroupRating(s, "military")).toBe(0);
      s.peer.controllerSeat = NARN; expect(factionGroupRating(s, "leadership")).toBe(id === "owner:1224" ? 0 : 2);
    }
  });
  it("Religious and Warrior Caste penalties include Worker Caste and never a foreign-controlled worker", () => {
    for (const id of ["owner:1224", "owner:1664"]) { const s = factionGroupSetup(id, factionGroupCard("owner:747")); expect(factionGroupRating(s, "psi")).toBe(4); expect(factionGroupRating(s, "diplomacy")).toBe(5); s.peer.controllerSeat = NARN; expect(factionGroupRating(s, "psi")).toBe(5); }
  });
  it("sponsorship raises unrest once, capped at five; putting a group into play does not rerun sponsorship", () => {
    for (const id of ["owner:1224", "owner:1664", "owner:1695"]) { const s = factionGroupSetup(id); expect(factionOf(s.engine, HUMAN).unrest).toBe(2); s.subject.zone = "discard"; expect(factionOf(s.engine, HUMAN).unrest).toBe(2); s.engine["enterPlay"](s.subject, "support", HUMAN, "putIntoPlay"); expect(factionOf(s.engine, HUMAN).unrest).toBe(2);
      factionOf(s.engine, HUMAN).unrest = 5; s.subject.zone = "hand"; s.sponsor.rotated = false; must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(factionOf(s.engine, HUMAN).unrest).toBe(5);
    }
  });
  it("Wind Swords discounts Minbari fleets or characters with printed Leadership, never promotion or foreign fleets", () => {
    const s = factionGroupSetup("owner:1695"), price = (id: string) => s.engine["sponsorCost"](factionOf(s.engine, HUMAN), factionGroupCard(id));
    expect(price("owner:245")).toBe(4); expect(price("owner:908")).toBe(factionGroupCard("owner:908").printedCost); const peer = s.peer, before = s.engine["promotionCost"](factionOf(s.engine, HUMAN), peer); s.subject.suppressed = true; expect(s.engine["promotionCost"](factionOf(s.engine, HUMAN), peer)).toBe(before);
  });
  it("caste and war bonuses disappearing recheck damage even after the last aura source leaves play", () => {
    for (const id of ["owner:1224", "owner:1664", "owner:942"]) {
      const s = factionGroupSetup(id); if (id === "owner:942") groupConflict(s).war = true;
      s.peer.normalDamage = id === "owner:1224" ? 3 : 2; expect(factionGroupRating(s, id === "owner:1224" ? "diplomacy" : "leadership")).toBe(1);
      s.subject.zone = "discard"; must(chooseAction(s.engine, HUMAN, "pass")); expect(s.engine.state.instances[s.peer.id].neutralized).toBe(true);
    }
  });
  it("a caste penalty neutralizes an injured opposing-caste character immediately after real sponsorship", () => {
    const s = factionGroupSetup("owner:1224", factionGroupCard("owner:909")); s.subject.zone = "hand"; s.peer.normalDamage = 1; s.sponsor.rotated = false;
    expect(factionGroupRating(s, "leadership")).toBe(1); must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(s.engine.state.instances[s.peer.id].neutralized).toBe(true);
    s.engine.state.instances[s.subject.id].suppressed = true; expect(s.engine.state.instances[s.peer.id].neutralized).toBe(true);
  });
  it("Religious and Warrior Caste combine their opposed bonuses and both penalize workers", () => {
    const s = factionGroupSetup("owner:1224", factionGroupCard("owner:747")); injectCard(s.engine, HUMAN, factionGroupCard("owner:1664"), "support"); expect(factionGroupRating(s, "psi")).toBe(3); expect(factionGroupRating(s, "diplomacy")).toBe(4);
    const religious = factionGroupSetup("owner:1224"); injectCard(religious.engine, HUMAN, factionGroupCard("owner:1664"), "support"); expect(factionGroupRating(religious, "diplomacy")).toBe(3); expect(factionGroupRating(religious, "leadership")).toBe(0);
  });
  it("Wind Swords increases every Minbari faction's unrest; caste groups increase only their sponsor's unrest", () => {
    for (const id of ["owner:1224", "owner:1664", "owner:1695"]) { const s = factionGroupSetup(id); factionOf(s.engine, HUMAN).unrest = 1; factionOf(s.engine, NARN).unrest = 1; factionOf(s.engine, NARN).race = "Minbari";
      s.subject.zone = "hand"; s.sponsor.rotated = false; must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`)); if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id)); expect(factionOf(s.engine, HUMAN).unrest).toBe(2); expect(factionOf(s.engine, NARN).unrest).toBe(id === "owner:1695" ? 2 : 1);
    }
  });
  it("a non-war conflict does not activate Motivated Leaders, and the bonus ends when the war is cleaned up", () => {
    const s = factionGroupSetup("owner:942"); const c = groupConflict(s); expect(factionGroupRating(s, "leadership")).toBe(2); c.war = true; expect(factionGroupRating(s, "leadership")).toBe(3);
    c.status = "resolved"; expect(factionGroupRating(s, "leadership")).toBe(3); s.engine.state.conflicts = []; expect(factionGroupRating(s, "leadership")).toBe(2);
  });
  it("blanking a recipient does not erase its boldface caste or another card's continuous bonus", () => {
    const s = factionGroupSetup("owner:1224"); s.peer.suppressed = true; expect(factionGroupRating(s, "diplomacy")).toBe(4); expect(factionGroupRating(s, "leadership")).toBe(1);
  });
  it("Wind Swords' discount follows the controller and does not refund completed payments", () => {
    const s = probeFactionGroup(factionGroupCard("owner:1695")); const paid = factionOf(s.engine, HUMAN).appliedInfluence; s.subject.controllerSeat = NARN; expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(paid);
    expect(s.engine["sponsorCost"](factionOf(s.engine, HUMAN), factionGroupCard("owner:909"))).toBe(factionGroupCard("owner:909").printedCost);
  });

  for (const id of factionGroupIds) it(`${id}: unaffordable sponsorship cannot spend influence, rotate or run an entry trigger`, () => {
    const s = factionGroupSetup(id); s.subject.zone = "hand"; s.sponsor.rotated = false; const seat = factionOf(s.engine, HUMAN); seat.influenceRating = 0; seat.appliedInfluence = 0; const unrest = seat.unrest;
    expect(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`).ok).toBe(false); expect(factionOf(s.engine, HUMAN).unrest).toBe(unrest); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(false); expect(s.engine.state.instances[s.subject.id].zone).toBe("hand");
  });
  it("a caste trait on a character of another racial loyalty does not meet the Minbari filter", () => {
    const s = factionGroupSetup("owner:1224"); s.peer.zone = "discard"; const definition = { ...s.peerDef, id: "fixture.foreign-caste", identityKey: "fixture.foreign-caste", printedRace: "Human" }; s.engine["deps"].catalog.set(definition.id, definition); s.peerDef = definition; s.peer = injectCard(s.engine, HUMAN, definition, "support");
    expect(factionGroupRating(s, "diplomacy")).toBe(3); expect(factionGroupRating(s, "leadership")).toBe(0);
  });

  it("Loyal Guardsmen protects itself without adding a second copy or creating a participant", () => { probeFactionGroup(factionGroupCard("owner:839"), factionGroupCard("owner:839")); });

});
