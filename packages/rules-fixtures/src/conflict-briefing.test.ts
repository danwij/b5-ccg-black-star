import { describe, expect, it } from "vitest";
import { HUMAN, NARN, cards, must, play, startAction } from "./helpers";
import { responseSetup, chooseAction } from "./conflict-responses-five-fixtures";
import { setup as strengthSetup, sponsor, conflict as strengthConflict } from "./applied-strength-five-fixtures";

function setup() {
  const engine = startAction({ humanThird: "fixture.conflict.diplomacy", declareHuman: true });
  const conflict = engine.state.conflicts.find(entry => entry.initiatorSeat === HUMAN)!;
  return { engine, conflict };
}

describe("public conflict briefing", () => {
  it("names conflicts in an event target list", () => {
    const { engine, subject, conflict } = responseSetup();
    const second = { ...structuredClone(conflict), id: "second-event-target" };
    engine.state.conflicts.push(second);
    must(chooseAction(engine, HUMAN, `play:${subject.id}`));
    const decision = engine.project(HUMAN).pending!.decision!;
    expect(decision.kind).toBe("target");
    const visible = decision.options.find(option => option.id === conflict.id)!;
    const other = decision.options.find(option => option.id === second.id)!;
    expect(visible.label).toContain("started by Narn against Human");
    expect(visible.conflictId).toBe(conflict.id);
    expect(other.label).toContain("started by Narn against Human");
    expect(visible.label).not.toContain(conflict.id);
    expect(other.label).not.toContain(second.id);
  });

  it("names conflicts in an activated strength target list", () => {
    const s = strengthSetup("owner:1411");
    sponsor(s);
    const conflict = strengthConflict(s);
    const second = { ...structuredClone(conflict), id: "second-ability-target", initiatorSeat: NARN };
    s.e.state.conflicts.push(second);
    must(chooseAction(s.e, HUMAN, `activate:${s.source.id}`));
    expect(s.e.state.pending?.resume.flow).toBe("activate-target");
    const options = s.e.project(HUMAN).pending!.decision!.options;
    expect(options.find(option => option.id === conflict.id)?.label).toContain("started by Human");
    expect(options.find(option => option.id === second.id)?.label).toContain("started by Narn");
    for (const option of options) {
      expect(option.conflictId).toBe(option.id);
      expect(option.label).not.toContain(option.id);
    }
  });

  it("shows live support, opposition, and who is on each side", () => {
    const { engine, conflict } = setup();
    const supporter = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const opposer = cards(engine.state, NARN, "fixture.narn.ambassador")[0];
    must(play(engine, HUMAN, `support:${supporter.id}:${conflict.id}`));
    expect(engine.project(NARN).conflicts[0].briefing?.standing).toMatchObject({ contested: false });
    must(play(engine, NARN, `oppose:${opposer.id}:${conflict.id}`));
    const view = engine.project(HUMAN).conflicts[0];
    expect(view.name).toBe("Fixture Diplomacy Conflict");
    expect(view.currentStrength!.support).toBeGreaterThan(0);
    expect(view.currentStrength!.opposition).toBeGreaterThan(0);
    expect(view.briefing?.standing).toMatchObject({
      concealed: false,
      contested: true,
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

  it("distinguishes participation in simultaneous conflicts by initiator and target", () => {
    const { engine, conflict } = setup();
    conflict.targetFactionSeat = NARN;
    const second = { ...structuredClone(conflict), id: "another-conflict", initiatorSeat: NARN, targetFactionSeat: HUMAN };
    engine.state.conflicts.push(second);
    engine["promptAction"](false);
    const supporter = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    const options = engine.project(HUMAN).legalActions;
    const first = options.find(option => option.id === `support:${supporter.id}:${conflict.id}`)!;
    const other = options.find(option => option.id === `support:${supporter.id}:${second.id}`)!;
    expect(first.label).toContain("Fixture Diplomacy Conflict");
    expect(first.label).toContain("started by Human against Narn");
    expect(other.label).toContain("started by Narn against Human");
    expect(first.label).not.toContain(conflict.id);
    expect(other.label).not.toContain(second.id);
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
    const label = engine["supportSideLabel"](conflict, NARN, HUMAN);
    expect(label).toContain("a face-down conflict, started by Human");
    expect(label).not.toContain(secretName);
    expect(label).not.toContain(conflict.id);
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
