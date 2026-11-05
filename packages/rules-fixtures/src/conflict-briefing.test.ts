import { describe, expect, it } from "vitest";
import { HUMAN, NARN, cards, must, play, startAction } from "./helpers";

function setup() {
  const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
  const conflict = engine.state.conflicts.find(entry => entry.initiatorSeat === HUMAN)!;
  return { engine, conflict };
}

describe("public conflict briefing", () => {
  it("shows live support, opposition, and who is on each side", () => {
    const { engine, conflict } = setup();
    const supporter = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const opposer = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    must(play(engine, HUMAN, `support:${supporter.id}:${conflict.id}`));
    must(play(engine, NARN, `oppose:${opposer.id}:${conflict.id}`));
    const view = engine.project(HUMAN).conflicts[0];
    expect(view.name).toBe("Fixture Diplomacy Conflict");
    expect(view.currentStrength!.support).toBeGreaterThan(0);
    expect(view.currentStrength!.opposition).toBeGreaterThan(0);
    expect(view.briefing?.standing).toMatchObject({
      concealed: false,
      support: view.currentStrength!.support,
      opposition: view.currentStrength!.opposition,
    });
    expect(view.briefing?.participants).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: "support", amount: expect.any(Number) }),
      expect.objectContaining({ role: "oppose", amount: expect.any(Number) }),
    ]));
    expect(view.briefing?.participants.every(participant => participant.name)).toBe(true);
    expect(view.support).toBe(0);
    expect(view.opposition).toBe(0);
  });

  it("names the conflict and each faction when a side is chosen", () => {
    const { engine, conflict } = setup();
    conflict.multiSide = true;
    conflict.behaviorId = "conflict.power-politics-generated";
    const supporter = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    must(play(engine, HUMAN, `support:${supporter.id}:${conflict.id}`));
    expect(engine.state.pending?.resume.flow).toBe("participation-side");
    const decision = engine.project(HUMAN).pending!.decision!;
    const cardName = engine.project(HUMAN).cards.find(card => card.viewRef === supporter.id)?.name;
    expect(decision.conflictId).toBe(conflict.id);
    expect(decision.prompt).toContain(cardName);
    expect(decision.prompt).toContain("Human");
    expect(decision.options.map(option => option.id).sort()).toEqual([HUMAN, NARN].sort());
    for (const option of decision.options) {
      expect(option.label.startsWith("Support the ")).toBe(true);
      expect(option.label).toContain("that side is");
      expect(option.label).not.toContain(conflict.id);
    }
    expect(engine.project(NARN).pending?.decision?.conflictId).toBe(conflict.id);
    expect(engine.project(NARN).pending?.decision?.options).toEqual([]);
  });

  it("withholds numbers and the hidden conflict identity", () => {
    const { engine, conflict } = setup();
    const secret = engine.state.instances[conflict.cardInstanceId!]!;
    const secretName = engine["def"](secret).name as string;
    conflict.faceDown = true;
    secret.faceDown = true;
    const other = engine.project(NARN).conflicts[0];
    expect(other.name).toBeUndefined();
    expect(other.currentStrength).toBeUndefined();
    expect(other.briefing?.targetLabel).toBeUndefined();
    expect(other.briefing?.standing).toEqual({ concealed: true });
    expect(JSON.stringify(other)).not.toContain(secretName);
    conflict.faceDown = false;
    secret.faceDown = false;
    const hidden = Object.values(engine.state.instances).find(card => card.ownerSeat === NARN && card.zone === "hand")!;
    hidden.zone = "support";
    hidden.faceDown = true;
    const concealed = engine.project(HUMAN).conflicts[0];
    expect(concealed.currentStrength).toBeUndefined();
    expect(concealed.briefing?.standing).toEqual({ concealed: true });
    expect(concealed.briefing?.participants.every(participant => participant.amount === undefined)).toBe(true);
  });
});
