import { describe, expect, it } from "vitest";
import { HUMAN, NARN, factionOf, play } from "./helpers";
import { clearContingencies, declareInspection, finishReview, inspectionTable, placeAgenda, placeContingency, scoreMargin } from "./inspection-conflicts-fixtures";

// Read through a parameter: a direct `state.pending` read stays narrowed to the null set before the prompt.
const offered=(engine:{state:{pending:{options:{id:string}[]}|null}},id:string)=>Boolean(engine.state.pending?.options.some(o=>o.id===id));
function declaredConflict(table: ReturnType<typeof inspectionTable>) {
  const conflict = table.engine.state.conflicts.find(entry => entry.cardInstanceId === table.card.id);
  if (!conflict) throw new Error("The inspection conflict was not declared.");
  return conflict;
}

function factionGate(table: ReturnType<typeof inspectionTable>) {
  const gate = table.engine["behavior"](table.card)?.conflict?.targetFaction;
  if (!gate) throw new Error("Missing faction target.");
  return gate;
}

describe("Inspection conflicts", () => {
  it("puts one Deep Scan card on the bottom of the draw pile for each 10 of margin", () => {
    const table = inspectionTable("owner:327");
    expect(table.engine["factionConflictTargetLegal"](HUMAN, factionOf(table.engine, HUMAN), factionGate(table), { type: "psi", behaviorId: "conflict.deep-scan" })).toBe(false);
    declareInspection(table);
    expect(declaredConflict(table).targetFactionSeat).toBe(NARN);
    scoreMargin(table.engine, table.card.id, 9);
    expect(table.engine.state.pending?.resume.flow).not.toBe("hand-inspection");
    const again = inspectionTable("owner:327");
    declareInspection(again);
    const before = again.engine.snapshot();
    scoreMargin(again.engine, again.card.id, 10);
    finishReview(again.engine);
    const shown = Object.values(again.engine.state.instances).find(card => card.ownerSeat === NARN && card.zone === "hand");
    expect(shown).toBeTruthy();
    expect(play(again.engine, HUMAN, shown!.id).ok).toBe(true);
    expect(again.engine.state.instances[shown!.id].zone).toBe("deck");
    expect(again.engine["deck"](NARN).at(-1)?.id).toBe(shown!.id);
    again.engine.restore(before);
    expect(again.engine.state.instances[shown!.id].zone).toBe("hand");
  });

  it("lets No Surprises review contingencies and discard one per 10, and rejects a faction with none", () => {
    const table = inspectionTable("owner:1006");
    clearContingencies(table.engine);
    const hidden = placeContingency(table.engine, NARN);
    expect(table.engine["factionConflictTargetLegal"](HUMAN, factionOf(table.engine, HUMAN), factionGate(table), { type: "psi", behaviorId: "conflict.no-surprises" })).toBe(false);
    expect(table.engine["factionConflictTargetLegal"](HUMAN, factionOf(table.engine, NARN), factionGate(table), { type: "psi", behaviorId: "conflict.no-surprises" })).toBe(true);
    declareInspection(table);
    expect(declaredConflict(table).targetFactionSeat).toBe(NARN);
    scoreMargin(table.engine, table.card.id, 10);
    finishReview(table.engine);
    expect(play(table.engine, HUMAN, "done").ok).toBe(true);
    expect(table.engine.state.instances[hidden.id].zone).toBe("support");
    const discarded = inspectionTable("owner:1006");
    clearContingencies(discarded.engine);
    const contingency = placeContingency(discarded.engine, NARN);
    declareInspection(discarded);
    scoreMargin(discarded.engine, discarded.card.id, 10);
    finishReview(discarded.engine);
    expect(play(discarded.engine, HUMAN, contingency.id).ok).toBe(true);
    expect(discarded.engine.state.instances[contingency.id].zone).toBe("discard");
    expect(discarded.engine.state.instances[contingency.id].faceDown).toBe(false);
  });

  it("reveals a hidden agenda for Plans Revealed and discards it only when the title is correct, including the owner's own agenda", () => {
    const own = inspectionTable("owner:1103");
    const mine = placeAgenda(own.engine, HUMAN, false, true);
    const theirs = placeAgenda(own.engine, NARN, false, true);
    const revealed = placeAgenda(own.engine, NARN, false, false);
    declareInspection(own);
    const options = own.engine.state.pending?.options.map(option => option.id) ?? [];
    expect(options).toContain(`agenda-target:${mine.id}`);
    expect(options).toContain(`agenda-target:${theirs.id}`);
    expect(options).not.toContain(`agenda-target:${revealed.id}`);
    expect(play(own.engine, HUMAN, `agenda-target:${revealed.id}`).ok).toBe(false);
    expect(play(own.engine, HUMAN, `agenda-target:${theirs.id}`).ok).toBe(true);
    scoreMargin(own.engine, own.card.id, 1);
    const wrong = own.engine.state.pending?.options.find(option => option.label !== own.engine["def"](theirs).name);
    expect(wrong).toBeTruthy();
    expect(play(own.engine, HUMAN, wrong!.id).ok).toBe(true);
    expect(own.engine.state.instances[theirs.id].zone).toBe("agenda");
    expect(own.engine.state.instances[theirs.id].faceDown).toBe(false);
    const correct = inspectionTable("owner:1103");
    const major = placeAgenda(correct.engine, NARN, true, true);
    declareInspection(correct);
    expect(declaredConflict(correct).targetCardId).toBe(major.id);
    scoreMargin(correct.engine, correct.card.id, 1);
    const title = correct.engine.state.pending?.options.find(option => option.label === correct.engine["def"](major).name);
    expect(title).toBeTruthy();
    expect(play(correct.engine, HUMAN, title!.id).ok).toBe(true);
    expect(correct.engine.state.instances[major.id].zone).toBe("discard");
  });

  it("lets the agenda owner discard or accept Statement of Position, and blocks every replacement except a Major Agenda", () => {
    const major = inspectionTable("owner:1395");
    placeAgenda(major.engine, NARN, true, false);
    factionOf(major.engine, HUMAN).conflictDeclared = false;
    major.engine.state.phase = "conflict";
    major.engine.state.cursor = Math.max(0, major.engine["turnOrder"]().indexOf(HUMAN));
    major.engine.state.pending = null;
    major.engine["promptConflict"]();
    expect(offered(major.engine, `declare:${major.card.id}`)).toBe(false);
    const rejected = play(major.engine, HUMAN, `declare:${major.card.id}`);
    expect(rejected.ok).toBe(false);
    expect(offered(major.engine, `declare:${major.card.id}`)).toBe(false);
    const table = inspectionTable("owner:1395");
    const agenda = placeAgenda(table.engine, NARN, false, false);
    declareInspection(table);
    expect(declaredConflict(table).targetCardId).toBe(agenda.id);
    scoreMargin(table.engine, table.card.id, 1);
    expect(table.engine.state.pending?.chooserSeat).toBe(NARN);
    expect(play(table.engine, NARN, "discard").ok).toBe(true);
    expect(table.engine.state.instances[agenda.id].zone).toBe("discard");
    const locked = inspectionTable("owner:1395");
    const host = placeAgenda(locked.engine, NARN, false, false);
    declareInspection(locked);
    scoreMargin(locked.engine, locked.card.id, 1);
    expect(play(locked.engine, NARN, "lock").ok).toBe(true);
    const aftermath = locked.engine.state.instances[locked.card.id];
    expect(aftermath.convertedCardType).toBe("aftermath");
    expect(aftermath.attachedTo).toBe(host.id);
    const narn = factionOf(locked.engine, NARN);
    narn.influenceRating = 30;
    narn.appliedInfluence = 0;
    const ordinary = placeAgenda(locked.engine, NARN, false, false);
    ordinary.zone = "hand";
    ordinary.faceDown = true;
    const replacement = placeAgenda(locked.engine, NARN, true, false);
    replacement.zone = "hand";
    replacement.faceDown = true;
    expect(locked.engine["canSponsor"](narn, ordinary)).toBe(false);
    expect(locked.engine["canSponsor"](narn, replacement)).toBe(true);
    locked.engine["removeInstance"](host, "discard");
    expect(locked.engine.state.instances[host.id].zone).toBe("agenda");
    aftermath.suppressed = true;
    locked.engine["removeInstance"](host, "discard");
    expect(locked.engine.state.instances[host.id].zone).toBe("discard");
  });

  it("discards Exposed's agenda, including a Major Agenda, at the end of the second following resolution unless that player won a conflict", () => {
    const table = inspectionTable("owner:482");
    const agenda = placeAgenda(table.engine, NARN, true, false);
    declareInspection(table);
    const conflict = declaredConflict(table);
    expect(conflict.targetFactionSeat).toBe(NARN);
    expect(conflict.alternateOppositionAbilities).toEqual(expect.arrayContaining(["diplomacy", "intrigue"]));
    scoreMargin(table.engine, table.card.id, 1);
    const deadline = table.engine.state.exposedDeadlines?.find(entry => entry.seatId === NARN);
    expect(deadline?.dueTurn).toBe(table.engine.state.turn + 2);
    table.engine.state.turn = deadline!.dueTurn;
    table.engine["applyExposedDeadlines"]();
    expect(table.engine.state.instances[agenda.id].zone).toBe("discard");
    const saved = inspectionTable("owner:482");
    const kept = placeAgenda(saved.engine, NARN, true, false);
    declareInspection(saved);
    scoreMargin(saved.engine, saved.card.id, 1);
    const due = saved.engine.state.exposedDeadlines!.find(entry => entry.seatId === NARN)!;
    saved.engine.state.turn = due.startTurn + 1;
    saved.engine["applyConflictCardRewards"]({ id: "narn-win", initiatorSeat: NARN, type: "diplomacy", cardInstanceId: null, behaviorId: "conflict.military", status: "resolved", won: true, support: 1, opposition: 0, commitments: [], sides: {}, multiSide: false } as never);
    saved.engine.state.turn = due.dueTurn;
    saved.engine["applyExposedDeadlines"]();
    expect(saved.engine.state.instances[kept.id].zone).toBe("agenda");
    const sameTurn = inspectionTable("owner:482");
    const lost = placeAgenda(sameTurn.engine, NARN, true, false);
    declareInspection(sameTurn);
    scoreMargin(sameTurn.engine, sameTurn.card.id, 1);
    const started = sameTurn.engine.state.exposedDeadlines!.find(entry => entry.seatId === NARN)!;
    sameTurn.engine["applyConflictCardRewards"]({ id: "same-turn-narn-win", initiatorSeat: NARN, type: "diplomacy", cardInstanceId: null, behaviorId: "conflict.military", status: "resolved", won: true, support: 1, opposition: 0, commitments: [], sides: {}, multiSide: false } as never);
    sameTurn.engine.state.turn = started.dueTurn;
    sameTurn.engine["applyExposedDeadlines"]();
    expect(sameTurn.engine.state.instances[lost.id].zone).toBe("discard");
  });
});
