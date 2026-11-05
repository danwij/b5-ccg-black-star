import { describe, expect, it } from "vitest";
import { Engine } from "@b5/engine-kernel";
import { HUMAN, NARN, command, must, play } from "./helpers";
import { crusadeTable, finishOpponent, openCrusade, startCrusade } from "./crusade-variants-fixtures";

const themes = [
  { id: "owner:6", trait: "Legacy" },
  { id: "owner:7", trait: "Explorer" },
  { id: "owner:8", trait: "Corporate" },
] as const;

describe("A Crusade theme setup", () => {
  for (const theme of themes) {
    it(`${theme.id} keeps a private 20-card ${theme.trait} subset and draws its top card`, () => {
      const table = crusadeTable(theme.id);
      const chosen = table.eligibleIds.slice(0, 20);
      const leftBehind = table.eligibleIds[20];
      must(openCrusade(table, chosen));
      expect(table.engine.state.crusadeOrder[HUMAN]).toHaveLength(20);
      expect(new Set(table.engine.state.crusadeOrder[HUMAN])).toEqual(new Set(chosen));
      expect(table.engine.state.deckOrder[HUMAN]!.length).toBeGreaterThanOrEqual(70);
      expect(table.engine.state.instances[table.mageId].zone).toBe("deck");
      expect(table.engine.state.instances[leftBehind].zone).toBe("deck");
      const opponent = table.engine.project(NARN);
      const spectator = table.engine.project("spectator");
      expect(opponent.factions.find((seat) => seat.seatId === HUMAN)?.crusadePile).toBe(20);
      expect(spectator.factions.find((seat) => seat.seatId === HUMAN)?.crusadePile).toBe(20);
      expect(JSON.stringify(opponent)).not.toContain(table.assetId);
      expect(JSON.stringify(spectator)).not.toContain(table.assetId);
      finishOpponent(table.engine);
      const hostId = table.engine.state.crusadeHostId[HUMAN]!;
      const host = table.engine.state.instances[hostId];
      const top = table.engine.state.crusadeOrder[HUMAN]![0];
      const option = table.engine.state.pending?.options.find((entry) => entry.id.startsWith("crusade-draw:"))!;
      const before = table.engine.snapshot();
      must(play(table.engine, HUMAN, option.id));
      expect(table.engine.state.instances[hostId].rotated).toBe(true);
      expect(table.engine.state.instances[top].zone).toBe("hand");
      expect(table.engine.state.crusadeOrder[HUMAN]).toHaveLength(19);
      table.engine.restore(before);
      expect(table.engine.state.instances[hostId].rotated).toBe(false);
      expect(table.engine.state.instances[top].zone).toBe("crusade");
      table.engine.state.crusadeOrder[HUMAN] = [];
      table.engine.state.pending?.options.push({ id: `crusade-draw:${hostId}`, label: "empty" });
      must(play(table.engine, HUMAN, `crusade-draw:${hostId}`));
      expect(table.engine.state.status).not.toBe("finished");
      expect(table.engine.state.instances[hostId].rotated).toBe(true);
      expect(host.controllerSeat).toBe(HUMAN);
    });

    it(`${theme.id} rejects a short pile, a 69-card remainder, the wrong keyword, a second theme, and an opening-hand use`, () => {
      const short = crusadeTable(theme.id);
      const shortResult = openCrusade(short, short.eligibleIds.slice(0, 19));
      expect(shortResult.ok).toBe(false);
      expect(shortResult.error?.message ?? "").toMatch(/20/);
      expect(short.engine.state.openingsSelected[HUMAN]).toBeFalsy();

      const crowded = crusadeTable(theme.id, 20, 74);
      const reserved = new Set([crowded.opening.ambassadorId, crowded.opening.crusadeId, ...crowded.opening.otherIds]);
      const pool = Object.values(crowded.engine.state.instances).filter((card) => card.ownerSeat === HUMAN && card.zone === "submitted" && !reserved.has(card.id)).length;
      const count = pool - 69;
      expect(crowded.eligibleIds.length).toBeGreaterThanOrEqual(count);
      const overflow = openCrusade(crowded, crowded.eligibleIds.slice(0, count));
      expect(overflow.ok).toBe(false);
      expect(overflow.error?.message ?? "").toMatch(/70/);

      const wrong = crusadeTable(theme.id);
      const foreign = wrong.engine["makeInstance"](HUMAN, "fixture.crusade.asset", "submitted");
      const keyword = openCrusade(wrong, [foreign.id, ...wrong.eligibleIds].slice(0, 20));
      expect(keyword.ok).toBe(false);
      expect(keyword.error?.message ?? "").toMatch(/boldface/);

      const paired = crusadeTable(theme.id);
      paired.engine["makeInstance"](HUMAN, "published.a-crusade", "submitted");
      const second = openCrusade(paired, paired.eligibleIds.slice(0, 20));
      expect(second.ok).toBe(false);
      expect(second.error?.message ?? "").toMatch(/only one A Crusade/);

      const hand = crusadeTable(theme.id);
      const usedAsHand = command(hand.engine, HUMAN, "selectOpening", {
        ambassadorId: hand.opening.ambassadorId,
        otherIds: [hand.opening.crusadeId, hand.opening.otherIds[0], hand.opening.otherIds[1]],
        crusadeId: hand.opening.crusadeId,
        pileIds: hand.eligibleIds.slice(0, 20),
      });
      expect(usedAsHand.ok).toBe(false);
      expect(usedAsHand.error?.message ?? "").toMatch(/not one of the three opening-hand cards/);
    });

    it(`${theme.id} hides the subset choice, then refuses targeting, blanking, departure, neutralization, and a stale draw`, () => {
      const table = crusadeTable(theme.id);
      const pending = openCrusade(table);
      expect(pending.ok).toBe(true);
      expect(table.engine.state.pending?.resume.flow).toBe("crusade-pile");
      expect(table.engine.state.pending?.min).toBe(20);
      const saved = table.engine.snapshot();
      const restarted = new Engine(saved.matchId, saved.manifest, [], 1, table.engine["deps"], saved);
      const chooser = restarted.project(HUMAN);
      const opponent = restarted.project(NARN);
      expect(chooser.pending?.decision?.options.length).toBeGreaterThanOrEqual(20);
      expect(opponent.pending?.decision).toBeNull();
      expect(JSON.stringify(opponent)).not.toContain(table.assetId);
      const ids = chooser.pending!.decision!.options.slice(0, 20).map((option) => option.id);
      must(command(restarted, HUMAN, "submitChoice", { decisionId: restarted.state.pending!.decisionId, optionIds: ids }));
      expect(new Set(restarted.state.crusadeOrder[HUMAN])).toEqual(new Set(ids));
      expect(restarted.project("spectator").factions.find((seat) => seat.seatId === HUMAN)?.crusadePile).toBe(20);

      const live = startCrusade(theme.id);
      const host = live.engine.state.instances[live.engine.state.crusadeHostId[HUMAN]!]!;
      expect(live.engine["canSponsor"](live.engine.state.factions.find((seat) => seat.seatId === HUMAN)!, host)).toBe(false);
      expect(live.engine["targetsFor"](NARN, "enhancement").some((card: { id: string }) => card.id === host.id)).toBe(false);
      expect(live.engine["targetsFor"](NARN, "any-in-play").some((card: { id: string }) => card.id === host.id)).toBe(false);
      expect(live.engine["eventHostProtected"](NARN, host.id, "event")).toBe(true);
      const enhancement = [...live.engine["deps"].catalog.values()].find((definition) => definition.primaryType === "enhancement" && definition.id !== theme.id && definition.behaviorRefsByRuleset["published-original-v1"]);
      expect(live.engine["enhancementAttachmentLegal"](live.engine["makeInstance"](NARN, enhancement!.id, "hand"), host)).toBe(false);
      const contingency = [...live.engine["deps"].catalog.values()].find((definition) => definition.primaryType === "contingency" && definition.behaviorRefsByRuleset["published-original-v1"]);
      const contingencyCard = live.engine["makeInstance"](HUMAN, contingency!.id, "hand");
      const contingencyBehavior = live.engine["behavior"](contingencyCard)?.contingency;
      if (contingencyBehavior) expect(live.engine["contingencyHosts"](HUMAN, contingencyCard, contingencyBehavior).some((card: { id: string }) => card.id === host.id)).toBe(false);
      const aftermath = live.engine["aftermathTargets"](HUMAN, {
        id: "theme-aftermath", initiatorSeat: HUMAN, commitments: [{ instanceId: host.id, seatId: HUMAN, sideSeat: HUMAN, role: "support", sourceAbility: "diplomacy", asAbility: "diplomacy", entryGeneration: host.entryGeneration }],
      } as never, "any-participant", undefined, { participantTypes: ["enhancement"], ops: [] } as never);
      expect(aftermath).not.toContain(host.id);

      const top = live.engine.state.crusadeOrder[HUMAN]![0];
      const option = live.engine.state.pending!.options.find((entry) => entry.id.startsWith("crusade-draw:"))!;
      const liveHost = () => live.engine.state.instances[host.id];
      liveHost().suppressed = true;
      const blanked = play(live.engine, HUMAN, option.id);
      expect(blanked.ok).toBe(false);
      expect(live.engine.state.instances[top].zone).toBe("crusade");
      expect(liveHost().rotated).toBe(false);
      liveHost().suppressed = false;
      liveHost().zone = "discard";
      const departed = play(live.engine, HUMAN, option.id);
      expect(departed.ok).toBe(false);
      expect(live.engine.state.instances[top].zone).toBe("crusade");
      liveHost().zone = "support";
      liveHost().neutralized = true;
      const neutralized = play(live.engine, HUMAN, option.id);
      expect(neutralized.ok).toBe(false);
      expect(liveHost().rotated).toBe(false);
      liveHost().neutralized = false;
      expect(() => live.engine["crusadeDraw"](HUMAN, host.id, String(liveHost().entryGeneration + 9))).toThrow(/not available/);
      expect(live.engine.state.instances[top].zone).toBe("crusade");
      expect(liveHost().rotated).toBe(false);
    });
  }

  it("rejects two Crusade themes in one deck without rewriting identity keys", () => {
    const table = crusadeTable("owner:6", 0);
    const deck = table.engine.state.submittedDeckLists![HUMAN]!;
    const mixed = { ...deck, cards: [...deck.cards, { definitionId: "published.a-crusade", count: 1 }] };
    expect(table.engine.validateDeck(HUMAN, mixed)).toMatch(/only one A Crusade/);
    expect(table.engine["deps"].catalog.get("owner:6")!.identityKey).toBe("owner:6");
    expect(table.engine["deps"].catalog.get("owner:7")!.identityKey).toBe("owner:7");
    expect(table.engine["deps"].catalog.get("owner:8")!.identityKey).toBe("owner:8");
  });
});
