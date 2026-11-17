import { describe, expect, it } from "vitest";
import { Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import { characterPolicyCard, characterPolicySetup, equipWeapon, weaponFor } from "./character-policy-fixtures";
import { statPeer } from "./faction-stat-fixtures";
import { factionMarkCount, characterMarkCount } from "../../engine-kernel/src/stats";

// published-original-v1: R1 Boldface / Bonuses and Blanking; R2 p65,
// Londo Mollari, 1999-01-27: his additional Strife survives losing the weapon.
describe("Londo / Security Detail / persistent personal Strife", () => {
  function setup() {
    const s = characterPolicySetup("owner:820");
    const weapon = equipWeapon(s);
    expect(s.subject.marks.strife).toBe(1);
    expect(s.engine["markTotal"](s.subject, "strife")).toBe(2);
    const detail = injectCard(s.engine, HUMAN, characterPolicyCard("owner:1302"), "hand");
    s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, `sponsor:${detail.id}`));
    if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(detail.zone).toBe("support");
    const target = statPeer(s, "Narn");
    const conflict = conflictFor(s.engine, target.id, "intrigue");
    must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
    const before = s.seat.appliedInfluence;
    must(chooseAction(s.engine, HUMAN, `activate:${detail.id}`));
    if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, conflict.id));
    expect(s.seat.appliedInfluence).toBe(before + 6);
    expect(s.engine["hostTextBlanked"](weapon)).toBe(true);
    expect(weapon.attachedTo).toBe(s.subject.id);
    expect(s.engine["effectiveBoldTraits"](weapon)).toContain("Weapon.");
    expect(s.subject.marks.strife).toBe(1);
    expect(s.engine["markTotal"](s.subject, "strife")).toBe(1);
    expect(characterMarkCount(s.engine.state, s.subject, "strife", s.engine["deps"].catalog)).toBe(1);
    expect(factionMarkCount(s.engine.state, s.seat, "strife", s.engine["deps"].catalog)).toBe(1);
    return { ...s, weapon, detail };
  }

  it("keeps Londo's mark and rejects another weapon while the first is blanked", () => {
    const s = setup();
    const second = weaponFor(s);
    // Keep multiple legal alternative hosts so sponsorship opens a target choice.
    statPeer(s, "Centauri", "character", 10, HUMAN);
    expect(s.engine["enhancementAttachmentLegal"](second, s.subject)).toBe(false);
    s.sponsor.rotated = false;
    must(chooseAction(s.engine, HUMAN, `sponsor:${second.id}`));
    if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
    expect(s.engine.state.pending?.chooserSeat).toBe(HUMAN);
    expect(s.engine.state.pending?.options.some(o => o.id === s.subject.id)).toBe(false);
    const snapshot = s.engine.snapshot();
    const applied = factionOf(s.engine, HUMAN).appliedInfluence;
    s.engine.restore(snapshot);
    expect(play(s.engine, HUMAN, s.subject.id).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(applied);
    expect(s.engine.state.instances[second.id].attachedTo).toBeNull();
    expect(s.engine.state.instances[s.subject.id].marks.strife).toBe(1);
    expect(s.engine["markTotal"](s.engine.state.instances[s.subject.id], "strife")).toBe(1);
  });

  it("restores the weapon next turn without granting Londo another personal mark, including restart/replay", () => {
    const s = setup();
    // Keep the test below the victory threshold while advancing real round boundaries.
    factionOf(s.engine, HUMAN).influenceRating = 19;
    factionOf(s.engine, NARN).influenceRating = 10;
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
    const advance = (engine: Engine) => {
      const turn = engine.state.turn;
      for (let step = 0; engine.state.turn === turn && step < 50; step++) {
        const p = engine.state.pending!;
        expect(p).toBeDefined();
        const option = p.options.find(o => o.id === "pass") ?? p.options.find(o => o.id === "decline");
        expect(option, p.prompt).toBeDefined();
        must(play(engine, p.chooserSeat, option!.id));
      }
      expect(engine.state.turn).toBe(turn + 1);
      const londo = engine.state.instances[s.subject.id];
      expect(engine["hostTextBlanked"](engine.state.instances[s.weapon.id])).toBe(false);
      expect(londo.marks.strife).toBe(1);
      expect(engine["markTotal"](londo, "strife")).toBe(2);
      return [HUMAN, NARN, "spectator"].map(seat => engine.project(seat));
    };
    const expected = advance(s.engine);
    const restarted = new Engine(snapshot.matchId, snapshot.manifest, [], 1, { catalog: s.engine["deps"].catalog }, snapshot);
    expect(restarted["markTotal"](restarted.state.instances[s.subject.id], "strife")).toBe(1);
    expect(advance(restarted)).toEqual(expected);
  });
});
