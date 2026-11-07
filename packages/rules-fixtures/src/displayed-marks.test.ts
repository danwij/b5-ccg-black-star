import { describe, expect, it } from "vitest";
import { getBehavior } from "@b5/card-behaviors";
import { catalogMap } from "@b5/card-catalog";
import type { CardInstance } from "@b5/engine-kernel";
import { conditionalAttachedMarkTotal } from "../../engine-kernel/src/stats";
import { contextualMarkTotal } from "../../engine-kernel/src/contextual-marks";
import { HUMAN, NARN, startAction } from "./helpers";

describe("displayed mark aggregation", () => {
  it("matches per-mark discovery across attachment, group, expiry and purge changes", () => {
    const engine = startAction(), state = engine.state, catalog = catalogMap();
    const host = state.instances[state.factions.find(f => f.seatId === HUMAN)!.ambassadorInstanceId!];
    const attachmentDef = [...catalog.values()].find(d => getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId])?.enhancement?.hostMarks)!;
    const groupDef = [...catalog.values()].find(d => getBehavior(d.behaviorRefsByRuleset[state.manifest.rulesetId])?.group?.ambassadorGrantsPrintedMarks)!;
    expect(attachmentDef).toBeDefined(); expect(groupDef).toBeDefined();
    const attachment: CardInstance = {...structuredClone(host), id: "displayed-attachment", definitionId: attachmentDef.id, zone: "support", attachedTo: host.id};
    const group: CardInstance = {...structuredClone(host), id: "displayed-group", definitionId: groupDef.id, zone: "support", attachedTo: null};
    state.instances[attachment.id] = attachment; state.instances[group.id] = group;
    host.marks = {shadow: 2};
    host.temporaryMarkGrants = [{id: "active", mark: "shadow", amount: 3, turn: state.turn}, {id: "expired", mark: "destiny", amount: 4, turn: state.turn - 1}];
    const legacy = (card: CardInstance) => {
      const marks = {...card.marks};
      for (const mark of ["strife", "shadow", "vorlon", "destiny", "doom", "conspiracy"] as const) {
        const amount = Object.values(state.instances).filter(source => source.attachedTo === card.id && engine["inPlay"](source) && !source.neutralized && !engine["hostTextBlanked"](source)).reduce((sum, source) => sum + (engine["behavior"](source)?.enhancement?.hostMarks?.[mark] ?? 0), 0)
          + conditionalAttachedMarkTotal(state, card, mark, catalog) + engine["groupAmbassadorMarks"](card, mark)
          + (card.temporaryMarkGrants ?? []).filter(grant => grant.mark === mark && grant.turn >= state.turn).reduce((sum, grant) => sum + grant.amount, 0);
        if (amount) marks[mark] = (marks[mark] ?? 0) + Math.max(0, amount - (card.purgedAttachedMarks?.[mark] ?? 0));
        const contextual = contextualMarkTotal(state, card, mark, source => !engine["hostTextBlanked"](source), catalog);
        if (contextual) marks[mark] = (marks[mark] ?? 0) + contextual;
      }
      return marks;
    };
    const check = () => {
      const before = engine.snapshot();
      for (const card of [host, attachment, group]) expect(engine["visibleAppliedMarks"](card)).toEqual(legacy(card));
      expect(engine.snapshot()).toEqual(before);
    };
    check(); host.purgedAttachedMarks = {shadow: 99, destiny: 99}; check();
    attachment.suppressed = true; group.suppressed = true; check();
    attachment.suppressed = false; group.suppressed = false; attachment.neutralized = true; check();
    attachment.neutralized = false; attachment.attachedTo = group.id; check();
    group.controllerSeat = NARN; check();
    state.turn += 1; check(); attachment.zone = "discard"; group.zone = "discard"; check();
  });
});
