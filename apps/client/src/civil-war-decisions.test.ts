import { describe, expect, it } from "vitest";
import { HUMAN, NARN, LEAGUE, setup, play, must, fleet } from "../../../packages/rules-fixtures/src/war-deck-completion-five-fixtures";
import { ChoiceSelection } from "./choice-selection";
import { turnActionPrompt } from "./turn-action-prompt";
import { civilWarNotice } from "./politics-model";
import { cardTargetOption } from "./card-actions";

function table(civil = false) {
  const s = setup("owner:161", "hand");
  const londo = s.other, refa = s.engine.state.factions.find(f => f.seatId === LEAGUE)!;
  s.seat.displayName = "G’Kar";
  londo.displayName = "Londo"; refa.displayName = "Refa";
  londo.race = refa.race = "Centauri";
  s.engine.state.tensions[`${londo.factionId}->${refa.factionId}`] = 5;
  if (civil) s.engine.state.civilWarRaces.push(londo.race);
  return {...s, londo, refa};
}

describe("civil-war politics and Border Raid", () => {
  it("keeps the hand inspection private and clears the notice on a changed public state", () => {
    const {engine, londo, refa} = table();
    const owner = engine.project(NARN);
    const card = {...owner.hand[0], viewRef:"private-war", definitionId:"owner:323", hidden:false} as typeof owner.hand[number];
    owner.hand = [card];
    expect(civilWarNotice(owner)).toMatchObject({own:true, inspectRef:"private-war"});
    const outsider = engine.project(HUMAN);
    expect(civilWarNotice(outsider)).toMatchObject({own:false, title:"Londo → Refa · 5", inspectRef:undefined});
    owner.hand = [];
    expect(civilWarNotice(owner)?.inspectRef).toBeUndefined();
    engine.state.civilWarRaces.push("Centauri");
    expect(civilWarNotice(engine.project(NARN))).toBeUndefined();
    engine.state.civilWarRaces = [];
    engine.state.tensions[`${londo.factionId}->${refa.factionId}`] = 4;
    expect(civilWarNotice(engine.project(HUMAN))).toBeUndefined();
  });

  it("limits the uncontested loss to the target when the initiator belongs to the same race", () => {
    const { engine, seat, subject, londo, refa } = table();
    seat.race = londo.race;
    for (const other of [londo, refa]) {
      engine.state.tensions[`${seat.factionId}->${other.factionId}`] = 4;
      engine.state.tensions[`${other.factionId}->${seat.factionId}`] = 4;
    }
    engine.state.phase = "conflict";
    engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
    seat.conflictDeclared = false;
    engine["promptConflict"]();
    must(play(engine, HUMAN, `declare:${subject.id}`));
    const targetId = `faction-target:${NARN}`;
    const targets = engine.project(HUMAN).pending!.decision!.borderRaidTargets!;
    expect(targets[targetId].lossSeats).toEqual([NARN]);
    const original = [seat.influenceRating, londo.influenceRating, refa.influenceRating];
    must(play(engine, HUMAN, targetId));
    const conflict = engine.state.conflicts.find(c => c.cardInstanceId === subject.id)!;
    engine.state.phase = "resolution";
    engine["scoreConflict"](conflict);
    expect([seat.influenceRating, londo.influenceRating, refa.influenceRating])
      .toEqual([original[0], original[1] - 1, original[2]]);
  });

  for (const civil of [false,true]) it(`previews the selected defender and loss, then resolves the confirmed raid (civil war ${civil})`, () => {
    const s = table(civil), {engine, londo, refa} = s;
    engine.state.phase = "conflict"; engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
    s.seat.conflictDeclared = false; engine["promptConflict"](); must(play(engine,HUMAN,`declare:${s.subject.id}`));
    const projected = engine.project(HUMAN), decision = projected.pending!.decision!;
    expect(engine.project(NARN).pending?.decision?.borderRaidTargets).toBeUndefined();
    const key = `faction-target:${LEAGUE}`, legal = decision.borderRaidTargets![key];
    expect([...legal.defendingSeats].sort()).toEqual((civil ? [LEAGUE] : [LEAGUE,NARN]).sort());
    expect([...legal.lossSeats].sort()).toEqual((civil ? [LEAGUE] : [LEAGUE,NARN]).sort());
    const selection = new ChoiceSelection();
    selection.view(projected);
    expect(selection.choose(projected,key)).toBeUndefined();
    const toggle = "local:selection:toggle:" + key;
    expect(cardTargetOption(selection.view(projected),refa.ambassadorInstanceId!)).toBe(toggle);
    expect(selection.choose(projected,toggle)).toBeUndefined();
    const prompt = turnActionPrompt(selection.view(projected))!;
    expect(prompt.question).toContain(civil ? "Refa loses 1 influence" : "each lose 1 influence");
    expect(prompt.commit?.label).toBe("Target Refa");
    expect(prompt.actions.find(a=>a.selected)?.id).toBe(toggle);
    const confirmed = selection.choose(projected,"local:selection:confirm");
    expect(confirmed).toEqual([key]);
    expect(selection.choose(projected,"local:selection:confirm")).toBeUndefined();
    must(play(engine,HUMAN,confirmed![0]));
    const conflict = engine.state.conflicts.find(c=>c.cardInstanceId===s.subject.id)!;
    expect(engine["canParticipate"](fleet(s,NARN),conflict,"oppose")).toBe(!civil);
    const ratings = [refa.influenceRating,londo.influenceRating];
    engine.state.phase="resolution"; engine["scoreConflict"](conflict);
    expect([refa.influenceRating,londo.influenceRating]).toEqual([ratings[0]-1,ratings[1]-(civil?0:1)]);
  });
});
