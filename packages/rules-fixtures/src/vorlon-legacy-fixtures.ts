import { OWNER_POOL } from "@b5/card-catalog";
import { invariantProblems } from "../../engine-kernel/src/invariants";
import type { CardDefinition, CardType } from "@b5/rules-api";
import { expect } from "vitest";
import { HUMAN, NARN, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
import { factionStatSetup, statPeer } from "./faction-stat-fixtures";

export const vorlonLegacyRefs: Record<string, true> = { "owner:1673": true };
const mentionsVorlon = (card: CardDefinition, ruleset: string) => card.primaryType !== "agenda" && /vorlon(?:'s)?\s+influence|Vorlons must have at least \d+ influence/i.test(card.effectiveTextByRuleset[ruleset] ?? card.printedText);

export function vorlonLegacyTable() {
  const id = "owner:1673";
  const s = factionStatSetup(id);
  const definition: CardDefinition = { ...s.definition, coverageByRuleset: { ...s.definition.coverageByRuleset, "published-original-v1": "enabled" }, behaviorRefsByRuleset: { ...s.definition.behaviorRefsByRuleset, "published-original-v1": "enhancement.we-have-always-been-here" } };
  s.engine["deps"].catalog.set(id, definition);
  s.seat.influenceRating = 80;
  s.seat.appliedInfluence = 0;
  must(chooseAction(s.engine, HUMAN, `sponsor:${s.subject.id}`));
  for (let n = 0; n < 8 && (s.subject.zone === "hand" || s.engine.state.pending?.resume.flow === "attach-enhancement"); n++) {
    const pending = s.engine.state.pending;
    if (!pending) break;
    const option = pending.options.some(entry => entry.id === s.sponsor.id) && pending.resume.flow === "sponsor-pick" ? s.sponsor.id : pending.options.find(entry => entry.id === `faction-target:${HUMAN}`)?.id ?? pending.options[0].id;
    must(play(s.engine, HUMAN, option));
  }
  for (let n = 0; n < 12 && s.engine.state.pending?.kind === "response"; n++) must(play(s.engine, s.engine.state.pending.chooserSeat, "decline"));
  expect(s.subject.zone).toBe("support");
  expect(s.subject.enhancedFactionSeat).toBe(HUMAN);
  expect(s.seat.appliedInfluence).toBe(4);
  const caster = statPeer(s, "Human", "character", 4, HUMAN);
  caster.marks = { vorlon: 8 };
  const target = statPeer(s, "Narn", "character", 20, NARN);
  const conflict = conflictFor(s.engine, target.id, "intrigue");
  const warning = injectCard(s.engine, HUMAN, OWNER_POOL.find(card => card.id === "owner:426")!, "hand");
  s.engine.state.vorlonInfluence = 2;
  s.engine.state.shadowInfluence = 2;
  s.engine.state.shadowWar = false;
  return { ...s, definition, caster, target, conflict, warning };
}
export type VorlonLegacy = ReturnType<typeof vorlonLegacyTable>;

export function finishWarning(s: VorlonLegacy, choice: "global" | "marks") {
  must(chooseAction(s.engine, HUMAN, `play:${s.warning.id}`));
  return resolveWarning(s,choice);
}

function resolveWarning(s:VorlonLegacy,choice:"global"|"marks") {
  for (let n = 0; n < 8; n++) {
    const pending = s.engine.state.pending;
    if (!pending || pending.resume.flow === "action") break;
    const flow = String(pending.resume.flow);
    const option = flow === "dark-legacy" ? choice : flow === "event-rotation-cost" ? s.caster.id : flow === "target" ? s.conflict.id : undefined;
    if (!option) throw new Error(`Unexpected prompt ${flow}`);
    must(play(s.engine, pending.chooserSeat, option));
  }
  const played = s.engine.state.instances[s.warning.id];
  expect(played.zone).toBe("discard");
  expect(s.engine.state.instances[s.caster.id].rotated).toBe(true);
  return played;
}

export function probeVorlonLegacyCore(card: CardDefinition) {
  expect(card.id).toBe("owner:1673");
  const s = vorlonLegacyTable();
  finishWarning(s, "marks");
  expect(s.conflict.strengthAdjustments?.[0].amount).toBe(8);
  expect(s.conflict.commitments).toHaveLength(1);
  expect(s.engine.state.vorlonInfluence).toBe(3);
  expect(s.engine.state.shadowInfluence).toBe(2);
  expect(s.engine.state.shadowWar).toBe(false);
}

export function probeVorlonLegacyMechanism(card: CardDefinition) {
  expect(card.id).toBe("owner:1673");
  const s = vorlonLegacyTable();
  const plain = injectCard(s.engine, HUMAN, OWNER_POOL.find(entry => entry.id === "owner:594")!, "hand");
  must(chooseAction(s.engine, HUMAN, `play:${plain.id}`));
  expect(s.engine.state.pending?.resume.flow).not.toBe("dark-legacy");
  must(play(s.engine, HUMAN, s.engine.state.pending!.options[0].id));
  for (let n = 0; n < 8 && s.engine.state.pending?.kind === "response"; n++) must(play(s.engine, s.engine.state.pending.chooserSeat, "decline"));
  expect(s.engine.state.vorlonInfluence).toBe(2);
  s.subject.suppressed = true;
  finishWarning(s, "marks");
  expect(s.conflict.strengthAdjustments?.[0].amount).toBe(2);
  expect(s.engine.state.vorlonInfluence).toBe(3);
  const agenda = injectCard(s.engine, HUMAN, OWNER_POOL.find(entry => entry.id === "owner:336")!, "hand");
  expect(s.engine["playVorlonInfluence"](HUMAN, agenda, true)).toBe(3);
  expect(s.engine["prepareDarkLegacy"](HUMAN, agenda, "play", agenda.id)).toBe(false);
  const brink = injectCard(s.engine, HUMAN, OWNER_POOL.find(entry => entry.id === "owner:1054")!, "hand");
  expect(s.engine["prepareDarkLegacy"](HUMAN, brink, "play", brink.id)).toBe(false);
}

export function probeVorlonLegacyProperty(card: CardDefinition) {
  expect(card.id).toBe("owner:1673");
  const s = vorlonLegacyTable();
  const initial=s.engine.snapshot();
  must(chooseAction(s.engine, HUMAN, `play:${s.warning.id}`));
  expect(s.engine.state.pending?.resume.flow).toBe("dark-legacy");
  expect(s.engine.state.pending?.resume.side).toBe("vorlon");
  expect(s.engine.state.pending?.options.map(option => option.id)).toEqual(["global", "marks"]);
  const pending=s.engine.snapshot();s.engine.restore(pending);
  expect(s.engine.state.pending?.resume).toEqual(pending.pending?.resume);
  resolveWarning(s,"marks");
  expect(s.engine.state.conflicts[0].strengthAdjustments?.[0].amount).toBe(8);
  expect(s.engine.state.vorlonInfluence).toBe(3);
  expect(s.engine.state.shadowInfluence).toBe(2);
  expect(s.engine.state.instances[s.warning.id].vorlonPlay).toBeUndefined();
  const views=[s.engine.project(HUMAN),s.engine.project(NARN)];
  s.engine.restore(initial);finishWarning(s,"marks");
  expect([s.engine.project(HUMAN),s.engine.project(NARN)]).toEqual(views);
  expect(invariantProblems(s.engine.state)).toEqual([]);
}

export function probeVorlonLegacyType(card: CardDefinition, counterpart: CardDefinition, interactType: CardType) {
  expect(card.id).toBe("owner:1673");
  expect(counterpart.primaryType).toBe(interactType);
  const s = vorlonLegacyTable();
  const stasis=counterpart.id==="owner:1393";
  if(stasis)s.caster.marks.vorlon=12;
  const peer = injectCard(s.engine, HUMAN, counterpart, "hand");
  const mentions = mentionsVorlon(counterpart, s.engine.state.manifest.rulesetId);
  expect(s.engine["playVorlonInfluence"](HUMAN, peer, true)).toBe(mentions ? (stasis?12:8) : 2);
  if(!mentions){
    expect(s.engine["prepareDarkLegacy"](HUMAN, peer, "play", peer.id)).toBe(false);
    expect(peer.vorlonPlay).toBeUndefined();
    expect(s.engine.state.vorlonInfluence).toBe(2);
    return;
  }
  if(counterpart.id==="owner:426"){
    s.warning=peer;finishWarning(s,"marks");
    expect(s.engine.state.conflicts[0].strengthAdjustments?.[0].amount).toBe(8);
    expect(s.engine.state.vorlonInfluence).toBe(3);
    return;
  }
  if(stasis){
    s.sponsor.rotated=false;
    must(chooseAction(s.engine,HUMAN,`sponsor:${peer.id}`));
    must(play(s.engine,HUMAN,"marks"));
    if(s.engine.state.pending?.resume.flow==="sponsor-pick")must(play(s.engine,HUMAN,s.sponsor.id));
    expect(s.engine.state.instances[peer.id].zone).toBe("support");
    expect(s.engine.state.factions.find(seat=>seat.seatId===HUMAN)!.appliedInfluence).toBe(11);
    expect(s.engine.state.vorlonInfluence).toBe(2);
    return;
  }
  if(interactType==="conflict"){
    if(counterpart.id==="owner:131"){
      injectCard(s.engine,HUMAN,OWNER_POOL.find(card=>card.name==="Lorien")!,"support");
      s.caster.marks.destiny=3;
    }
    if(counterpart.id==="owner:317"){s.engine.state.instances[s.seat.ambassadorInstanceId!].marks.destiny=5;injectCard(s.engine,NARN,OWNER_POOL.find(c=>c.id==="owner:69")!,"support");}
    if(counterpart.id==="owner:1674"){
      s.engine.state.isa.exists=true;s.engine.state.isa.members=[HUMAN,NARN];
    }
    s.engine.state.phase="conflict";s.engine.state.substep="declare";
    s.engine.state.cursor=s.engine["turnOrder"]().indexOf(HUMAN);
    s.engine.state.factions.find(seat=>seat.seatId===HUMAN)!.conflictDeclared=false;
    s.engine["promptConflict"]();
    expect(s.engine.state.pending?.options.some(option=>option.id===`declare:${peer.id}`)).toBe(true);
    must(play(s.engine,HUMAN,`declare:${peer.id}`));
    expect(s.engine.state.pending?.resume.side).toBe("vorlon");
    must(play(s.engine,HUMAN,"marks"));
    if(counterpart.id==="owner:317"){const victim=Object.values(s.engine.state.instances).find(c=>c.definitionId==="owner:69")!;expect(s.engine.state.conflicts.find(c=>c.cardInstanceId===peer.id)!.targetCardId).toBe(victim.id);expect(s.engine["conflictStrength"](s.engine.state.conflicts.find(c=>c.cardInstanceId===peer.id)!).opposition).toBe(8);}
    const conflict=s.engine.state.conflicts.find(entry=>entry.cardInstanceId===peer.id)!;
    expect(conflict).toBeDefined();
    expect(conflict.automaticOpposition).toBe(counterpart.id==="owner:131"?8:0);
    expect(s.engine.state.instances[peer.id].zone).toBe("support");
    expect(s.engine.state.vorlonInfluence).toBe(2);
    return;
  }
  if(interactType==="event"){
    const deck=s.engine.state.deckOrder[HUMAN].length;
    const babylon=s.engine.state.babylon5Influence;
    if(counterpart.id==="owner:1489")s.caster.marks.destiny=1;
    if(counterpart.id==="owner:1518"){
      s.caster.marks.vorlon=2;s.engine.state.vorlonInfluence=9;s.engine.state.babylon5Influence=5;
    }
    must(chooseAction(s.engine,HUMAN,`play:${peer.id}`));
    expect(s.engine.state.pending?.resume.side).toBe("vorlon");
    must(play(s.engine,HUMAN,"marks"));
    for(let guard=0;guard<30 && ["discard-command-order","discard-order","response"].includes(String(s.engine.state.pending?.resume.flow));guard++){
      const pending=s.engine.state.pending!;must(play(s.engine,pending.chooserSeat,pending.resume.flow==="response"?"decline":pending.options[0].id));
    }
    expect(s.engine.state.instances[peer.id].zone).toBe("discard");
    if(counterpart.id==="owner:1518"){
      expect(s.engine.state.turnRules?.some(rule=>rule.kind==="ban-vorlon-plays")).toBe(true);
      expect(s.engine.state.vorlonInfluence).toBe(9);
    }else if(counterpart.id==="owner:1489"){
      expect(s.engine.state.vorlonInfluence).toBe(1);
      expect(s.engine.state.shadowInfluence).toBe(1);
      expect(s.engine.state.babylon5Influence).toBe(babylon+1);
      expect(s.engine.state.instances[s.caster.id].marks.destiny).toBe(0);
    }else if(counterpart.id==="owner:1687"){
      expect(s.engine.state.deckOrder[HUMAN]).toHaveLength(Math.max(0,deck-10));
      expect(s.engine.state.vorlonInfluence).toBe(0);
      expect(s.engine.state.shadowInfluence).toBe(0);
    }else throw new Error(`Add a printed-outcome oracle for ${counterpart.id}`);
    return;
  }
  throw new Error(`Add a native substitution scenario for ${counterpart.id}`);
}
