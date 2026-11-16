import { expect } from "vitest";
import { catalogMap, OWNER_POOL } from "@b5/card-catalog";
import { getBehavior } from "@b5/card-behaviors";
import type { AbilityName, CardDefinition } from "@b5/rules-api";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { characterCountSetup } from "./character-count-fixtures";
import { chooseAction, conflictFor } from "./passive-wave-fixtures";
export const homeworldIds = ["owner:219", "owner:427", "owner:906", "owner:973", "owner:1731"];
export const homeworldCard = (id: string) => OWNER_POOL.find(c => c.id === id)!;
export function homeworldSetup(id: string) {
  const s = characterCountSetup(homeworldCard(id));
  s.engine.state.preferences[HUMAN] = { autoDeclineOptional: false };
  s.engine.state.preferences[NARN] = { autoDeclineOptional: false };
  return s;
}
export function homeworldConflict(s: ReturnType<typeof homeworldSetup>, definition?: CardDefinition) {
  const known = definition ?? homeworldCard("owner:384");
  const card = injectCard(s.engine, HUMAN, known, "support");
  const behavior = getBehavior(known.behaviorRefsByRuleset["published-original-v1"])!.conflict!;
  const conflict = conflictFor(s.engine, s.sponsor.id, behavior.conflictType as AbilityName);
  conflict.cardInstanceId = card.id; conflict.behaviorId = known.behaviorRefsByRuleset["published-original-v1"];
  conflict.commitments = []; conflict.initiationAutomaticSupport = 20;
  conflict.multiSide = behavior.multiSide; conflict.rewardMargin = behavior.rewardMargin;
  conflict.war = behavior.war;
  if (behavior.targetFaction) {
    conflict.targetFactionSeat = NARN;
    const need = behavior.targetFaction.requireFactionMarks;
    if (need) {
      const ambassador = s.engine.state.instances[factionOf(s.engine, NARN).ambassadorInstanceId!];
      ambassador.marks[need.mark] = (ambassador.marks[need.mark] ?? 0) + need.amount;
    }
  }
  if(behavior.deathOfKosh){const victim=injectCard(s.engine,NARN,catalogMap().get("owner:69")!,"support");conflict.targetCardId=victim.id;conflict.targetCardGeneration=victim.entryGeneration;}
  if (behavior.targetAgenda) {
    const agendaDefinition=[...catalogMap().values()].find(card=>card.primaryType==="agenda" && !getBehavior(card.behaviorRefsByRuleset["published-original-v1"])?.agenda?.major)!;
    const agenda=injectCard(s.engine,NARN,agendaDefinition,"agenda");agenda.faceDown=false;conflict.targetCardId=agenda.id;
  }
  if (behavior.targetCharacter) conflict.targetCardId = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.ambassador")!, "support").id;
  if (behavior.targetFleet) conflict.targetCardId = injectCard(s.engine, NARN, catalogMap().get("fixture.narn.cruiser")!, "support").id;
  if (behavior.targetLocation) conflict.targetLocationId = injectCard(s.engine, NARN, [...catalogMap().values()].find(c => c.primaryType === "location" && !homeworldIds.includes(c.id))!, "support").id;
  return conflict;
}
export function resolveHomeworldConflict(s: ReturnType<typeof homeworldSetup>) {
  s.engine.state.pending = null; s.engine.state.resumeStack = []; s.engine.state.passMarks = []; s.engine.state.cursor = 0;
  must(chooseAction(s.engine, HUMAN, "pass"));
  must(play(s.engine, NARN, "pass"));
}
export function probeHomeworld(definition: CardDefinition, counterpart?: CardDefinition) {
  const s = homeworldSetup(definition.id);
  expect(s.subject.zone).toBe("support");
  expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(10);
  const before = factionOf(s.engine, HUMAN).influenceRating;
  homeworldConflict(s); resolveHomeworldConflict(s);
  expect(s.engine.state.pending?.resume.flow).toBe("homeworld-bonus");
  expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 1);
  must(play(s.engine, HUMAN, s.subject.id));
  expect(s.engine.state.instances[s.subject.id].rotated).toBe(true);
  expect(factionOf(s.engine, HUMAN).influenceRating).toBe(before + 2);
  if (counterpart) {
    // Resolve the actual sampled conflict; only its actual ledger gains permit the trigger.
    const t = homeworldSetup(definition.id); const conflict = homeworldConflict(t, counterpart);
    resolveHomeworldConflict(t);
    const gains = t.engine.state.operations.filter(op => op.kind === "gainInfluence" && op.conflictId === conflict.id && op.seatId === HUMAN && op.amount > 0);
    if (t.engine.state.pending?.resume.flow === "homeworld-bonus") {
      expect(gains.length).toBeGreaterThan(0);
      const prior = factionOf(t.engine, HUMAN).influenceRating; must(play(t.engine, HUMAN, t.subject.id));
      expect(factionOf(t.engine, HUMAN).influenceRating).toBe(prior + 1);
    } else if (gains.length === 0) expect(t.engine.state.instances[t.subject.id].rotated).toBe(false);
    else expect(t.engine.state.pending?.resume.flow).not.toBe("aftermath"); // a printed reward choice still precedes its triggers
  }
  return s;
}
