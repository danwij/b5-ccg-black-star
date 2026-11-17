import { describe, expect, it } from "vitest";
import { OWNER_POOL } from "@b5/card-catalog";
import { Engine } from "@b5/engine-kernel";
import { characterMarkCount, factionMarkCount } from "../../engine-kernel/src/stats";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { injectCard } from "./card-matrix/inject";
import { characterPolicyCard, characterPolicySetup } from "./character-policy-fixtures";
import { statPeer } from "./faction-stat-fixtures";

// R1 Bonuses and Blanking / Boldface; R2 Londo (1999-01-27), p65.
// Expected values come from each printing, not from its behavior descriptor.
const cases = [
  { id: "owner:94", name: "Assassination Device", idle: 1, participating: 1, damage: 8 },
  { id: "owner:258", name: "Concealed Weapon", idle: 2, participating: 2, damage: 8 },
  { id: "owner:911", name: "Minbari Fighting Pike", idle: 2, participating: 3, damage: 10 },
  { id: "owner:1059", name: "PPG Rifle", idle: 2, participating: 2, damage: 9 },
];

describe("Every catalog Weapon enhancement / Security Detail blanking", () => {
  it("covers the complete catalog Weapon enhancement inventory", () => {
    const weapons = OWNER_POOL.filter(c => c.primaryType === "enhancement" && c.boldTraits.some(t => /weapon/i.test(t)));
    expect(weapons.map(c => c.id).sort()).toEqual(cases.map(c => c.id).sort());
    for (const card of weapons) expect(card.coverageByRuleset["published-original-v1"]).toBe("enabled");
  });

  for (const spec of cases) {
    function setup() {
      const s = characterPolicySetup("owner:820");
      // A Ranger Londo is an independently legal Pike host; printed identity stays Centauri.
      if (spec.id === "owner:911") s.engine["applyOps"](HUMAN, s.subject, [{ op: "grantTrait", trait: "Ranger" }], [s.subject.id]);
      const weapon = injectCard(s.engine, HUMAN, characterPolicyCard(spec.id), "hand");
      weapon.marks = {};
      must(chooseAction(s.engine, HUMAN, `sponsor:${weapon.id}`));
      if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
      if (s.engine.state.pending?.chooserSeat === HUMAN && s.engine.state.pending.options.some(o => o.id === s.subject.id)) must(play(s.engine, HUMAN, s.subject.id));
      expect(weapon.attachedTo).toBe(s.subject.id);
      expect(s.subject.marks.strife).toBe(1);
      const check = (engine: Engine, total: number) => {
        const host = engine.state.instances[s.subject.id];
        expect(host.marks.strife).toBe(1);
        expect(engine["markTotal"](host, "strife")).toBe(total);
        expect(characterMarkCount(engine.state, host, "strife", engine["deps"].catalog)).toBe(total);
        expect(factionMarkCount(engine.state, factionOf(engine, HUMAN), "strife", engine["deps"].catalog)).toBe(total);
      };
      check(s.engine, spec.idle);
      const detail = injectCard(s.engine, HUMAN, characterPolicyCard("owner:1302"), "hand");
      s.sponsor.rotated = false;
      must(chooseAction(s.engine, HUMAN, `sponsor:${detail.id}`));
      if (s.engine.state.pending?.resume.flow === "sponsor-pick") must(play(s.engine, HUMAN, s.sponsor.id));
      expect(detail.zone).toBe("support");
      const enemy = statPeer(s, "Narn", "character", 20);
      const conflict = conflictFor(s.engine, enemy.id, "intrigue");
      must(chooseAction(s.engine, HUMAN, `support:${s.subject.id}:${conflict.id}`));
      check(s.engine, spec.participating);
      return { ...s, weapon, detail, enemy, conflict, check };
    }

    function blank(s: ReturnType<typeof setup>) {
      const before = factionOf(s.engine, HUMAN).appliedInfluence;
      must(chooseAction(s.engine, HUMAN, `activate:${s.detail.id}`));
      if (s.engine.state.pending?.resume.flow === "activate-target") must(play(s.engine, HUMAN, s.conflict.id));
      expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(before + 6);
      expect(s.engine["hostTextBlanked"](s.engine.state.instances[s.weapon.id])).toBe(true);
      s.check(s.engine, 1);
    }

    it(`${spec.name}: blanks all weapon marks, retains personal Strife and exclusivity, restores next turn`, () => {
      const s = setup();
      blank(s);
      const second = injectCard(s.engine, HUMAN, characterPolicyCard("owner:258"), "hand");
      expect(s.engine["effectiveBoldTraits"](s.weapon)).toContain("Weapon.");
      expect(s.engine["enhancementAttachmentLegal"](second, s.subject)).toBe(false);
      const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
      const restarted = new Engine(snapshot.matchId, snapshot.manifest, [], 1, { catalog: s.engine["deps"].catalog }, snapshot);
      s.check(restarted, 1);
      for (const engine of [s.engine, restarted]) {
        factionOf(engine, HUMAN).influenceRating = 19;
        factionOf(engine, NARN).influenceRating = 10;
        const turn = engine.state.turn;
        for (let step = 0; engine.state.turn === turn && step < 50; step++) {
          const p = engine.state.pending!;
          const option = p.options.find(o => o.id === "pass") ?? p.options.find(o => o.id === "decline");
          expect(option, p.prompt).toBeDefined();
          must(play(engine, p.chooserSeat, option!.id));
        }
        expect(engine.state.turn).toBe(turn + 1);
        expect(engine["hostTextBlanked"](engine.state.instances[s.weapon.id])).toBe(false);
        s.check(engine, spec.idle); // Pike's conditional mark ends with the conflict.
      }
      for (const seat of [HUMAN, NARN, "spectator"]) expect(restarted.project(seat)).toEqual(s.engine.project(seat));
    });

    it(`${spec.name}: native attack loses weapon damage and mark bonuses while blanked`, () => {
      const s = setup();
      const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()));
      for (const suppressed of [false, true]) {
        s.engine.restore(snapshot);
        if (suppressed) blank(s);
        // Set up a ready participant, as after a readying effect; attack legality stays enforced.
        s.engine.state.instances[s.subject.id].rotated = false;
        must(chooseAction(s.engine, HUMAN, `attack:${s.subject.id}:${s.enemy.id}:${s.conflict.id}`));
        expect(s.engine.state.instances[s.enemy.id].normalDamage).toBe(suppressed ? 6 : spec.damage);
      }
    });
  }
});
