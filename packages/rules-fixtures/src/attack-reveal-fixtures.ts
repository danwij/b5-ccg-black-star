import { OWNER_POOL, catalogMap } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import { Engine, type CardInstance } from "@b5/engine-kernel";
import { effectiveRace } from "../../engine-kernel/src/stats";
import { invariantProblems } from "../../engine-kernel/src/invariants";
import type { CardDefinition, CardType } from "@b5/rules-api";
import { expect } from "vitest";
import { HUMAN, NARN, cards, command, must, play, startAction } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";

export const attackRevealRefs: Record<string, true> = { "owner:657": true, "owner:739": true, "owner:399": true };
const RULESET = "published-original-v1";
const BEHAVIOR: Record<string, string> = {
  "owner:657": "contingency.how-dare-you",
  "owner:739": "contingency.judgement",
  "owner:399": "contingency.double-cross",
};

function bind(engine: Engine, card: CardDefinition): CardDefinition {
  const definition: CardDefinition = {
    ...card,
    coverageByRuleset: { ...card.coverageByRuleset, [RULESET]: "enabled" },
    behaviorRefsByRuleset: { ...card.behaviorRefsByRuleset, [RULESET]: BEHAVIOR[card.id] },
  };
  engine["deps"].catalog.set(card.id, definition);
  return definition;
}

function face(id: string): CardDefinition {
  return OWNER_POOL.find(card => card.id === id)!;
}

function ready(card: CardInstance): CardInstance {
  card.zone = card.zone === "innerCircle" ? "innerCircle" : "support";
  card.faceDown = false;
  card.rotated = false;
  card.neutralized = false;
  card.neutralizedAtTurn = null;
  card.normalDamage = 0;
  return card;
}

function conflictBetween(engine: Engine, initiator: string, supporter: CardInstance | undefined, target: CardInstance) {
  const id = `attack-reveal-${engine.state.nextSerial++}`;
  engine.state.conflicts = [{
    id, origin: "card", initiatorSeat: initiator, type: "diplomacy", cardInstanceId: null, revealedCardId: null,
    behaviorId: "conflict.diplomacy", faceDown: false, status: "initiated", resolveFirst: false, rewardMargin: null,
    multiSide: false, war: false, automaticOpposition: 0, targetLocationId: null, targetFactionSeat: null, targetCardId: null,
    alternateParticipationAbilities: [], participantHalfDamageSeats: [],
    commitments: [
      ...(supporter ? [{ instanceId: supporter.id, seatId: supporter.controllerSeat, sideSeat: initiator, entryGeneration:supporter.entryGeneration, role: "support" as const, sourceAbility: "diplomacy" as const, asAbility: "diplomacy" as const }] : []),
      { instanceId: target.id, seatId: target.controllerSeat, sideSeat: target.controllerSeat, entryGeneration:target.entryGeneration, role: target.controllerSeat===initiator?"support" as const:"oppose" as const, sourceAbility: "diplomacy" as const, asAbility: "diplomacy" as const },
    ],
    won: null, rewardThresholdMet: null, contested: null, support: 0, opposition: 0, sides: {}, declarationOrder: 0,
    immediateAftermaths: [], selectedFilter: null, locationsCapturedIds: [], locationsNeutralizedIds: [],
  }];
  return id;
}

function settle(engine: Engine, revealId?: string, follow?: (engine: Engine) => void): void {
  for (let guard = 0; guard < 16 && engine.state.pending; guard++) {
    const pending = engine.state.pending;
    if (pending.resume.flow === "discard-command-order") {
      must(play(engine, pending.chooserSeat, pending.options[0].id));
      continue;
    }
    if (pending.resume.flow === "attack-mark-choice" || pending.resume.flow === "attack-hand-discard") {
      if (!follow) return;
      follow(engine);
      continue;
    }
    if (pending.resume.flow === "attack-ability") { must(play(engine, pending.chooserSeat, pending.options[0].id)); continue; }
    if (pending.kind !== "response") break;
    const reveal = revealId ? pending.options.find(option => option.id === `reveal:${revealId}`) : undefined;
    must(play(engine, pending.chooserSeat, reveal?.id ?? "decline"));
  }
}

function place(engine: Engine, actor: string, definition: CardDefinition, host: CardInstance): CardInstance {
  const card = injectCard(engine, actor, definition, "hand");
  must(chooseAction(engine, actor, `place:${card.id}`));
  expect(engine.state.pending?.resume.flow).toBe("attach-contingency");
  expect(engine.state.pending?.options.some(option => option.id === host.id)).toBe(true);
  must(play(engine, actor, host.id));
  expect(card.faceDown).toBe(true);
  expect(card.attachedTo).toBe(host.id);
  return card;
}

export function probeAttackRevealCore(card: CardDefinition): void {
  const engine = startAction();
  const definition = bind(engine, card);
  if (card.id === "owner:657") {
    const host = ready(cards(engine.state, HUMAN, "fixture.human.diplomat")[0]);
    host.marks = { destiny: 2 };
    const attacker = ready(cards(engine.state, NARN, "fixture.narn.diplomat")[0]);
    attacker.printedDelta.diplomacy = 4;
    host.printedDelta.diplomacy = 4;
    const kept = injectCard(engine, NARN, catalogMap().get("fixture.event.gain-one")!, "hand");
    const discarded = [injectCard(engine, NARN, catalogMap().get("fixture.event.gain-one")!, "hand"), injectCard(engine, NARN, catalogMap().get("fixture.event.lose-two")!, "hand")];
    const before = Object.values(engine.state.instances).filter(entry => entry.ownerSeat === NARN && entry.zone === "hand").length;
    expect(before).toBeGreaterThan(2);
    const conflictId = conflictBetween(engine, HUMAN, undefined, host);
    const contingency = place(engine, HUMAN, definition, host);
    must(chooseAction(engine, NARN, `attack:${attacker.id}:${host.id}:${conflictId}`));
    settle(engine, contingency.id, current => {
      const pending = current.state.pending!;
      expect(pending.chooserSeat).toBe(NARN);
      expect(pending.visibility).toBe("chooser");
      expect(pending.min).toBe(2);
      must(command(current, NARN, "submitChoice", { decisionId: pending.decisionId, optionIds: discarded.map(entry => entry.id) }));
    });
    expect(engine.state.instances[contingency.id].zone).toBe("discard");
    expect(discarded.every(entry => engine.state.instances[entry.id].zone === "discard")).toBe(true);
    expect(engine.state.instances[kept.id].zone).toBe("hand");
    expect(Object.values(engine.state.instances).filter(entry => entry.ownerSeat === NARN && entry.zone === "hand").length).toBe(before - 2);
    expect(engine.state.pending?.resume.flow).not.toBe("discard-command-order");
    expect(engine.state.events.some(entry => entry.type === "public" && entry.summary === "Narn discards 2 cards.")).toBe(true);
    expect(attacker.rotated).toBe(true);
    return;
  }
  if (card.id === "owner:739") {
    const diplomat = catalogMap().get("fixture.human.diplomat")!;
    const host = ready(injectCard(engine, NARN, diplomat, "support"));
    const attacker = ready(cards(engine.state, HUMAN, "fixture.human.diplomat")[0]);
    host.printedDelta.diplomacy = 3;
    attacker.printedDelta.diplomacy = 3;
    const conflictId = conflictBetween(engine, NARN, undefined, host);
    const contingency = place(engine, NARN, definition, host);
    must(chooseAction(engine, HUMAN, `attack:${attacker.id}:${host.id}:${conflictId}`));
    settle(engine, contingency.id);
    expect(engine.state.instances[attacker.id].zone).toBe("discard");
    expect(engine.state.instances[host.id].zone).toBe("support");
    expect(engine.state.instances[contingency.id].zone).toBe("discard");
    expect(invariantProblems(engine.state)).toEqual([]);
    return;
  }
  const destiny = revealCross(definition, "destiny");
  const strife = revealCross(definition, "strife");
  const baseline = revealCross(definition);
  expect(baseline.attacker.normalDamage).toBeGreaterThan(1);
  expect(baseline.attacker.neutralized).toBe(false);
  expect(destiny.attacker.normalDamage).toBe(Math.ceil(baseline.attacker.normalDamage / 2));
  expect(destiny.attacker.severeDamage).toBe(baseline.attacker.severeDamage);
  expect(destiny.attacker.normalDamage).toBe(Math.ceil(baseline.attacker.normalDamage / 2));
  expect(strife.attacker.normalDamage).toBe(destiny.attacker.normalDamage);
  expect(strife.target.normalDamage).toBe(destiny.target.normalDamage);
  expect(strife.target.severeDamage).toBe(destiny.target.severeDamage);
  expect(destiny.target.severeDamage).toBe(baseline.target.severeDamage);
  expect(destiny.attacker.marks.destiny ?? 0).toBe(1);
  expect(strife.attacker.marks.strife ?? 0).toBe(1);
  expect(strife.attacker.marks.destiny ?? 0).toBe(0);
  expect(invariantProblems(destiny.engine.state)).toEqual([]);
}

export function probeAttackRevealMechanism(card: CardDefinition): void {
  const engine = startAction();
  const definition = bind(engine, card);
  if (card.id === "owner:657") {
    const host = ready(cards(engine.state, HUMAN, "fixture.human.diplomat")[0]);
    const attacker = ready(cards(engine.state, NARN, "fixture.narn.diplomat")[0]);
    const hand = Object.values(engine.state.instances).filter(entry => entry.ownerSeat === NARN && entry.zone === "hand").length;
    const conflictId = conflictBetween(engine, HUMAN, undefined, host);
    const contingency = place(engine, HUMAN, definition, host);
    contingency.suppressed = true;
    must(chooseAction(engine, NARN, `attack:${attacker.id}:${host.id}:${conflictId}`));
    expect(engine.state.pending?.options.some(option => option.id === `reveal:${contingency.id}`)).toBe(false);
    settle(engine);
    expect(contingency.zone).toBe("support");
    expect(Object.values(engine.state.instances).filter(entry => entry.ownerSeat === NARN && entry.zone === "hand").length).toBe(hand);
    return;
  }
  if (card.id === "owner:739") {
    const diplomat = catalogMap().get("fixture.human.diplomat")!;
    const host = ready(injectCard(engine, NARN, diplomat, "support"));
    const attacker = ready(cards(engine.state, HUMAN, "fixture.human.ambassador")[0]);
    expect(attacker.zone).toBe("innerCircle");
    host.printedDelta.diplomacy = 3;
    const conflictId = conflictBetween(engine, NARN, undefined, host);
    const contingency = place(engine, NARN, definition, host);
    const humanDiplomat = ready(cards(engine.state, HUMAN, "fixture.human.diplomat")[0]);
    const neutralDefinition = OWNER_POOL.find(entry => entry.primaryType === "character" && entry.printedRace === "Neutral")!;
    engine["deps"].catalog.set(neutralDefinition.id, neutralDefinition);
    const neutral = ready(injectCard(engine, HUMAN, neutralDefinition, "support"));
    const subject = injectCard(engine, HUMAN, definition, "hand");
    must(chooseAction(engine, HUMAN, `place:${subject.id}`));
    expect(engine.state.pending?.options.some(option => option.id === neutral.id)).toBe(false);
    expect(engine.state.pending?.options.some(option => option.id === humanDiplomat.id)).toBe(true);
    must(play(engine, HUMAN, humanDiplomat.id));
    must(chooseAction(engine, HUMAN, `attack:${attacker.id}:${host.id}:${conflictId}`));
    expect(engine.state.pending?.options.some(option => option.id === `reveal:${contingency.id}`)).toBe(false);
    settle(engine);
    expect(attacker.zone).toBe("innerCircle");
    expect(contingency.zone).toBe("support");
    return;
  }
  const supporter = ready(cards(engine.state, HUMAN, "fixture.human.diplomat")[0]);
  const target = ready(cards(engine.state, NARN, "fixture.narn.diplomat")[0]);
  const conflictId = conflictBetween(engine, NARN, undefined, target);
  const contingency = place(engine, HUMAN, definition, supporter);
  must(chooseAction(engine, HUMAN, `attack:${supporter.id}:${target.id}:${conflictId}`));
  expect(engine.state.pending?.options.some(option => option.id === `reveal:${contingency.id}`)).toBe(false);
  settle(engine);
  expect(contingency.zone).toBe("support");
  expect(supporter.marks.destiny ?? 0).toBe(0);
  expect(getBehavior(BEHAVIOR[card.id])?.contingency?.attackFollowup).toBe("half-damage-mark");
}

export function doubleCrossPending(peer?:CardDefinition,configure?:(card:CardInstance)=>void) {
  const engine = startAction();
  const definition = bind(engine, face("owner:399"));
  const supporter = ready(peer?injectCard(engine,HUMAN,peer,"support"):cards(engine.state, HUMAN, "fixture.human.diplomat")[0]);
  const target = ready(cards(engine.state, NARN, "fixture.narn.diplomat")[0]);
  supporter.printedDelta.diplomacy = 10;
  configure?.(supporter);
  target.printedDelta.diplomacy = 6;
  const conflictId = conflictBetween(engine, NARN, supporter, target);
  const contingency = place(engine, HUMAN, definition, supporter);
  must(chooseAction(engine, HUMAN, `attack:${supporter.id}:${target.id}:${conflictId}`));
  settle(engine, contingency.id);
  expect(engine.state.pending?.resume.flow).toBe("attack-mark-choice");
  return { engine, supporter, target, contingency };
}

function revealCross(definition: CardDefinition, mark?: "destiny" | "strife") {
  const engine = startAction();
  bind(engine, definition);
  const attacker = ready(cards(engine.state, HUMAN, "fixture.human.diplomat")[0]);
  const target = ready(cards(engine.state, NARN, "fixture.narn.diplomat")[0]);
  attacker.printedDelta.diplomacy = 10;
  target.printedDelta.diplomacy = 6;
  const conflictId = conflictBetween(engine, NARN, attacker, target);
  if (mark) {
    const contingency = place(engine, HUMAN, definition, attacker);
    must(chooseAction(engine, HUMAN, `attack:${attacker.id}:${target.id}:${conflictId}`));
    settle(engine, contingency.id, current => must(play(current, HUMAN, mark)));
  } else {
    must(chooseAction(engine, HUMAN, `attack:${attacker.id}:${target.id}:${conflictId}`));
    settle(engine);
  }
  return { engine, attacker, target };
}

/** Fixed survival modifiers keep the printing's text and defenses active. */
function sampledAttack(card:CardDefinition,counterpart:CardDefinition){
  const engine=startAction(),definition=bind(engine,card);
  engine["deps"].catalog.set(counterpart.id,counterpart);
  const peer=ready(injectCard(engine,HUMAN,counterpart,"support"));
  peer.marks={destiny:card.id==="owner:657"?2:1};peer.printedDelta.leadership=100;peer.printedDelta.diplomacy=10;
  const enemy=ready(cards(engine.state,NARN,"fixture.narn.diplomat")[0]);
  enemy.printedDelta.leadership=100;enemy.printedDelta.diplomacy=6;
  const race=effectiveRace(peer,counterpart,engine.state,engine["deps"].catalog);
  const blocked=Boolean(getBehavior(counterpart.behaviorRefsByRuleset[RULESET])?.character?.cannotHostContingency);
  const allowed=!blocked && (card.id!=="owner:739" || Boolean(race && race!=="Neutral"));
  if(card.id==="owner:739")enemy.loyaltyRace=race??undefined;
  const attacker=card.id==="owner:399"?peer:enemy,target=card.id==="owner:399"?enemy:peer;
  const conflictId=conflictBetween(engine,NARN,card.id==="owner:399"?peer:undefined,target);
  const subject=injectCard(engine,HUMAN,definition,"hand");
  const discarded=injectCard(engine,NARN,catalogMap().get("fixture.event.gain-one")!,"hand");
  injectCard(engine,NARN,catalogMap().get("fixture.event.lose-two")!,"hand");
  must(chooseAction(engine,HUMAN,`place:${subject.id}`));
  if(engine.state.pending?.resume.flow==="attach-contingency"){
    expect(engine.state.pending.options.some(option=>option.id===peer.id)).toBe(allowed);
    if(allowed)must(play(engine,HUMAN,peer.id));
  }
  expect(engine.state.instances[subject.id].attachedTo===peer.id).toBe(allowed);
  return {engine,peer,attacker,target,subject,discarded,conflictId,allowed};
}

function completeSample(s:ReturnType<typeof sampledAttack>,restoreChoices=false):void{
  const engine=s.engine;
  must(chooseAction(engine,s.attacker.controllerSeat,`attack:${s.attacker.id}:${s.target.id}:${s.conflictId}`));
  for(let guard=0;guard<40 && engine.state.pending;guard++){
    if(engine.state.pending.resume.flow==="action")return;
    if(restoreChoices)engine.restore(engine.snapshot());
    const pending=engine.state.pending!;
    if(pending.kind==="response")must(play(engine,pending.chooserSeat,pending.options.some(option=>option.id===`reveal:${s.subject.id}`)?`reveal:${s.subject.id}`:"decline"));
    else if(pending.resume.flow==="attack-mark-choice")must(play(engine,pending.chooserSeat,pending.options.some(option=>option.id==="destiny")?"destiny":pending.options[0].id));
    else if(pending.resume.flow==="attack-hand-discard")must(command(engine,pending.chooserSeat,"submitChoice",{decisionId:pending.decisionId,optionIds:pending.options.slice(0,pending.min).map(option=>option.id)}));
    else if(["discard-command-order","discard-order","attack-ability"].includes(String(pending.resume.flow)))must(play(engine,pending.chooserSeat,pending.options[0].id));
    else throw new Error(`Unexpected attack probe choice ${pending.resume.flow}`);
  }
  if(engine.state.pending && engine.state.pending.resume.flow!=="action")throw new Error("Attack probe did not settle.");
}

export function probeAttackRevealProperty(card: CardDefinition): void {
  const s=sampledAttack(card,catalogMap().get("fixture.human.diplomat")!);
  expect(s.allowed).toBe(true);
  const initial=s.engine.snapshot();
  completeSample(s,true);
  expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
  const views=[s.engine.project(HUMAN),s.engine.project(NARN)];
  s.engine.restore(initial);completeSample(s,true);
  expect([s.engine.project(HUMAN),s.engine.project(NARN)]).toEqual(views);
  expect(invariantProblems(s.engine.state)).toEqual([]);
}

export function probeHowDareEdges(card: CardDefinition): void {
  expect(card.id).toBe("owner:657");
  const none = startAction();
  const definition = bind(none, card);
  const quietHost = ready(cards(none.state, HUMAN, "fixture.human.diplomat")[0]);
  const quietAttacker = ready(cards(none.state, NARN, "fixture.narn.diplomat")[0]);
  const quietHand = Object.values(none.state.instances).filter(entry => entry.ownerSeat === NARN && entry.zone === "hand").length;
  const quietConflict = conflictBetween(none, HUMAN, undefined, quietHost);
  const quiet = place(none, HUMAN, definition, quietHost);
  must(chooseAction(none, NARN, `attack:${quietAttacker.id}:${quietHost.id}:${quietConflict}`));
  settle(none, quiet.id);
  expect(none.state.instances[quiet.id].zone).toBe("discard");
  expect(Object.values(none.state.instances).filter(entry => entry.ownerSeat === NARN && entry.zone === "hand").length).toBe(quietHand);
  const all = startAction();
  bind(all, card);
  const host = ready(cards(all.state, HUMAN, "fixture.human.diplomat")[0]);
  const attacker = ready(cards(all.state, NARN, "fixture.narn.diplomat")[0]);
  host.marks = { destiny: 50 };
  const injected = injectCard(all, NARN, catalogMap().get("fixture.event.gain-one")!, "hand");
  const before = Object.values(all.state.instances).filter(entry => entry.ownerSeat === NARN && entry.zone === "hand").length;
  expect(before).toBeGreaterThan(1);
  const conflictId = conflictBetween(all, HUMAN, undefined, host);
  const contingency = place(all, HUMAN, definition, host);
  must(chooseAction(all, NARN, `attack:${attacker.id}:${host.id}:${conflictId}`));
  settle(all, contingency.id);
  expect(all.state.instances[injected.id].zone).toBe("discard");
  expect(Object.values(all.state.instances).filter(entry => entry.ownerSeat === NARN && entry.zone === "hand")).toEqual([]);
  expect(all.state.pending?.resume.flow).not.toBe("discard-command-order");
  expect(all.state.events.some(entry => entry.type === "public" && entry.summary === `Narn discards ${before} cards.`)).toBe(true);
  expect(all.state.events.some(entry => entry.type === "public" && /Fixture Windfall|Fixture Shortfall/.test(entry.summary))).toBe(false);
  expect(all.state.events.some(entry => entry.type === "public" && /Fixture Windfall|Fixture Shortfall/.test(entry.summary))).toBe(false);
}

export function probeAttackRevealType(card: CardDefinition, counterpart: CardDefinition, interactType: CardType): void {
  expect(interactType).toBe("character");expect(counterpart.primaryType).toBe("character");
  const s=sampledAttack(card,counterpart);
  if(!s.allowed){expect(s.engine.state.instances[s.subject.id].faceDown).toBe(true);return;}
  const handBefore=Object.values(s.engine.state.instances).filter(entry=>entry.zone==="hand" && entry.ownerSeat===NARN).length;
  const behavior=getBehavior(counterpart.behaviorRefsByRuleset[RULESET])?.character;
  const destiny=behavior?.ignoredMarks?.includes("destiny")?0:2+(counterpart.printedMarks.destiny??0);
  // The existing resistance policy quotes this sampled printing's live armor stack;
  // the unarmored core fixture independently asserts ceil(return damage / 2).
  const returned=s.engine["outgoingDamage"](s.target,"diplomacy")+s.engine["strifeAttackDamage"](s.target,s.attacker)+s.engine["attackOutgoingBonus"](s.target);
  const half=s.engine["resist"](s.attacker,returned,"diplomacy",true,s.target,false,s.conflictId);
  const markBefore=s.peer.marks.destiny??0;
  completeSample(s);
  expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
  if(card.id==="owner:657")expect(Object.values(s.engine.state.instances).filter(entry=>entry.zone==="hand" && entry.ownerSeat===NARN)).toHaveLength(handBefore-Math.min(destiny,handBefore));
  else if(card.id==="owner:739"){
    expect(s.engine.state.instances[s.attacker.id].zone).toBe("discard");
    expect(s.engine.state.attackHistory?.at(-1)?.completed).toBe(true);
    expect(s.engine.state.attackHistory?.at(-1)?.damage).toBeGreaterThan(0);
  }else{
    expect(s.engine.state.instances[s.attacker.id].normalDamage).toBe(half);
    expect(s.engine.state.instances[s.peer.id].marks.destiny).toBe(markBefore+1);
  }
  expect(invariantProblems(s.engine.state)).toEqual([]);
}
export {bind as bindAttackReveal, ready as readyAttackCharacter, conflictBetween as attackRevealConflict, settle as settleAttackReveal, place as placeAttackReveal};
