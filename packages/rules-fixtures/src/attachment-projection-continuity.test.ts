import {it,expect} from "vitest";
import {drakhSearchSetup,HUMAN,NARN,injectCard,conflictFor} from "./drakh-search-five-fixtures";

it("projects lasting Forced Impairment using the agenda's recipient-visible reference across Ready and restore",()=>{
  const {engine,catalog}=drakhSearchSetup();
  const agenda=injectCard(engine,NARN,catalog.get("owner:1269")!,"agenda");agenda.faceDown=false;
  const forced=injectCard(engine,HUMAN,catalog.get("owner:543")!,"submitted");
  const conflict=conflictFor(engine,agenda.id,"intrigue");conflict.status="resolved";conflict.targetCardId=agenda.id;conflict.cardInstanceId=forced.id;
  engine["applyOps"](HUMAN,forced,[{op:"attachSelfAsEnhancementOnConflictTarget"}],[]);
  engine["cleanupConflict"](conflict);
  const check=()=>{
    const view=engine.project(HUMAN),parent=view.cards.find(card=>card.zone==="agenda" && card.controllerSeat===NARN)!;
    const child=view.cards.find(card=>card.viewRef===forced.id)!;
    expect(child.attachedTo).toBe(parent.viewRef);
    expect(forced.attachedTo).toBe(agenda.id);
    expect(forced.zone).toBe("support");
    expect(engine["hostTextBlanked"](agenda)).toBe(true);
  };
  check();agenda.faceDown=true;engine.state.turn++;engine["beginReady"]();check();
  const snapshot=engine.snapshot();engine.restore(snapshot);check();
  const owner=engine.project(NARN);
  expect(owner.cards.find(card=>card.viewRef===forced.id)?.attachedTo).toBe(agenda.id);
});
