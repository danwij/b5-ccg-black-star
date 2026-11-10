import { describe, expect, it } from "vitest";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { chooseAction } from "./passive-wave-fixtures";
import {
  commitmentFor,
  directedTable,
  fewestNarn,
  innerCircleCount,
  live,
  openedConflict,
  person,
  playCallForHelp,
  playHiddenPressures,
  playRacialCommand,
  resolveUpperHand,
  supportConflict,
  useRacialCommand,
} from "./directed-participation-fixtures";
import { injectCard } from "./card-matrix/inject";

describe("directed participation", () => {
  it("rotates the unique fewest Inner Circle character onto a race-restricted conflict", () => {
    const engine = directedTable();
    const narn = fewestNarn(engine);
    const conflict = openedConflict(engine, { id: "help-rally", behaviorId: "conflict.rally-the-people" });
    expect(engine["participationTextAllowsUncached"](narn, conflict)).toBe(false);
    playCallForHelp(engine, conflict, "support");
    const joined = live(engine, narn.id);
    const rally = engine.state.conflicts.find(entry => entry.id === conflict.id)!;
    expect(joined.rotated).toBe(true);
    expect(joined.controllerSeat).toBe(NARN);
    expect(commitmentFor(rally, narn.id)).toMatchObject({ seatId: NARN, sideSeat: HUMAN, role: "support" });
  });

  it("can decline the rotation and cannot be played into an Inner Circle tie", () => {
    const engine = directedTable();
    const narn = fewestNarn(engine);
    const conflict = openedConflict(engine, { id: "help-decline", behaviorId: "conflict.diplomacy" });
    playCallForHelp(engine, conflict, "decline");
    expect(live(engine, narn.id).rotated).toBe(false);
    expect(commitmentFor(conflict, narn.id)).toBeUndefined();

    const tied = directedTable();
    expect(innerCircleCount(tied, HUMAN)).toBe(innerCircleCount(tied, NARN));
    const event = injectCard(tied, HUMAN, tied["deps"].catalog.get("owner:4")!, "hand");
    const applied = factionOf(tied, HUMAN).appliedInfluence;
    expect(chooseAction(tied, HUMAN, `play:${event.id}`).ok).toBe(false);
    expect(live(tied, event.id).zone).toBe("hand");
    expect(factionOf(tied, HUMAN).appliedInfluence).toBe(applied);
  });

  it("changes an existing participant and rejects an equal or idle character", () => {
    const engine = directedTable();
    const target = person(engine, HUMAN, "Human", 20, "support");
    const higher = person(engine, NARN, "Narn", 30, "support");
    const conflict = openedConflict(engine, { id: "pressure-live", initiatorSeat: NARN });
    supportConflict(engine, HUMAN, target, conflict);
    playHiddenPressures(engine, target, "oppose", higher);
    expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === conflict.id)!, target.id)).toMatchObject({ role: "oppose", seatId: HUMAN, sideSeat: HUMAN });
    expect(live(engine, higher.id).rotated).toBe(true);
    expect(commitmentFor(conflict, higher.id)).toBeUndefined();
    const play = engine.state.eventPlays.find(entry => entry.definitionId === "owner:637")!;
    engine["reverseEventPlay"](HUMAN, play.id);
    expect(live(engine, higher.id).rotated).toBe(false);
    expect(commitmentFor(conflict, target.id)).toMatchObject({ role: "support", sideSeat: NARN });

    const equal = directedTable();
    const participant = person(equal, HUMAN, "Human", 30, "support");
    person(equal, NARN, "Narn", 30, "support");
    const idle = openedConflict(equal, { id: "pressure-equal" });
    supportConflict(equal, HUMAN, participant, idle);
    const event = injectCard(equal, NARN, equal["deps"].catalog.get("owner:637")!, "hand");
    expect(chooseAction(equal, NARN, `play:${event.id}`).ok).toBe(false);

    const absent = directedTable();
    person(absent, HUMAN, "Human", 20, "support");
    person(absent, NARN, "Narn", 30, "support");
    openedConflict(absent, { id: "pressure-idle" });
    const unused = injectCard(absent, NARN, absent["deps"].catalog.get("owner:637")!, "hand");
    expect(chooseAction(absent, NARN, `play:${unused.id}`).ok).toBe(false);
  });

  it("lets any player spend 5 to direct a supporting character of that player's race", () => {
    const engine = directedTable();
    const human = person(engine, NARN, "Human", 3, "support");
    const second = person(engine, NARN, "Human", 2, "support");
    const narn = person(engine, NARN, "Narn", 3, "support");
    const circle = person(engine, NARN, "Human", 3, "innerCircle");
    const conflict = openedConflict(engine, { id: "command-live" });
    const event = playRacialCommand(engine);
    useRacialCommand(engine, human, conflict);
    expect(live(engine, human.id).rotated).toBe(true);
    expect(live(engine, human.id).controllerSeat).toBe(NARN);
    expect(commitmentFor(conflict, human.id)?.seatId).toBe(HUMAN);
    const options = engine["racialCommandOptions"](HUMAN) as Array<{ id: string }>;
    expect(options.some(option => option.id.includes(second.id))).toBe(true);
    expect(options.some(option => option.id.includes(narn.id) || option.id.includes(circle.id))).toBe(false);
    expect(live(engine, event.id).zone).toBe("discard");

    const closed = directedTable();
    const again = person(closed, NARN, "Human", 3, "support");
    openedConflict(closed, { id: "command-closed" });
    const played = playRacialCommand(closed);
    closed["reverseEventPlay"](NARN, closed.state.eventPlays.find(entry => entry.sourceInstanceId === played.id)!.id);
    expect(closed["racialCommandOptions"](HUMAN)).toEqual([]);
    closed.state.turn += 1;
    playRacialCommand(closed);
    closed.state.turn += 1;
    expect(closed["racialCommandOptions"](HUMAN)).toEqual([]);
    expect(live(closed, again.id).rotated).toBe(false);
    expect(event.zone).toBe("discard");
  });

  it("becomes an enhancement after a win and directs only a ready host", () => {
    const engine = directedTable();
    const host = person(engine, NARN, "Narn", 3, "support");
    const printed = engine["deps"].catalog.get("owner:1514")!;
    const card = injectCard(engine, HUMAN, printed, "support");
    card.faceDown = false;
    const open = openedConflict(engine, { id: "upper-open" });
    resolveUpperHand(engine, card, host, true);
    const enhancement = live(engine, card.id);
    expect(enhancement.convertedCardType).toBe("enhancement");
    expect(enhancement.attachedTo).toBe(host.id);
    expect(enhancement.controllerSeat).toBe(HUMAN);
    expect(live(engine, host.id).controllerSeat).toBe(NARN);
    must(chooseAction(engine, HUMAN, `activate:${card.id}`));
    expect(engine.state.pending?.resume.flow).toBe("directed-host-role");
    const saved = engine.snapshot();
    engine.restore(saved);
    const rotated = live(engine, host.id);
    rotated.rotated = true;
    expect(chooseAction(engine, HUMAN, `activate:${card.id}`).ok).toBe(false);
    expect(live(engine, card.id).zone).toBe("support");
    engine.restore(saved);
    must(play(engine, HUMAN, "support"));
    expect(live(engine, card.id).zone).toBe("discard");
    expect(live(engine, host.id).rotated).toBe(true);
    expect(commitmentFor(engine.state.conflicts.find(entry => entry.id === open.id)!, host.id)).toMatchObject({ seatId: HUMAN, role: "support" });
    expect(live(engine, host.id).controllerSeat).toBe(NARN);

    const lost = directedTable();
    const other = person(lost, NARN, "Narn", 3, "support");
    const failed = injectCard(lost, HUMAN, lost["deps"].catalog.get("owner:1514")!, "support");
    failed.faceDown = false;
    resolveUpperHand(lost, failed, other, false);
    expect(live(lost, failed.id).zone).toBe("discard");
    expect(live(lost, failed.id).attachedTo).toBeNull();
  });
});
