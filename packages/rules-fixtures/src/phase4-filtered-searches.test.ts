import { describe, expect, it } from "vitest";
import { catalogMap } from "@b5/card-catalog";
import { HUMAN, NARN, factionOf, must, play } from "./helpers";
import { injectCard } from "./card-matrix/inject";
import { chooseAction } from "./passive-wave-fixtures";
import { beginSearch, filteredSearchIds, matchingSearchCard, probeFilteredSearch, searchCard, searchSetup, setSearchDeck } from "./filtered-search-fixtures";

describe("filtered deck searches / R1 search and shuffle; REV01", () => {
  for (const id of filteredSearchIds) {
    it(`${id}: command path selects matching cards and shuffles remaining deck`, () => { probeFilteredSearch(searchCard(id)); });
    it(`${id}: no match still pays costs and shuffles without taking a card`, () => {
      const s = searchSetup(id); const deck = setSearchDeck(s.engine, [catalogMap().get("fixture.event.gain-one")!]);
      const before = factionOf(s.engine, HUMAN).appliedInfluence; beginSearch(s);
      expect(s.engine.state.instances[deck[0].id].zone).toBe("deck"); expect(s.engine.state.pending?.resume.flow).not.toBe("filtered-deck-search");
      expect(factionOf(s.engine, HUMAN).appliedInfluence - before).toBe(id === "owner:209" || id === "owner:490" ? 5 : id === "owner:1444" ? 3 : id === "owner:1710" ? 4 : 0);
    });
    it(`${id}: rejects unavailable rotation or wrong source without payment`, () => {
      const s = searchSetup(id); if (s.mage) s.mage.rotated = true; else s.subject.rotated = true;
      const before = factionOf(s.engine, HUMAN).appliedInfluence;
      expect(chooseAction(s.engine, HUMAN, `${s.mage ? "play" : "activate"}:${s.subject.id}`).ok).toBe(false);
      expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(before);
    });
    it(`${id}: snapshot reproduces card movement and deterministic shuffle`, () => {
      const s = searchSetup(id); const match = matchingSearchCard(id); const deck = setSearchDeck(s.engine, [match, match, match, match]);
      const snap = s.engine.snapshot(); beginSearch(s);
      if (s.engine.state.pending?.resume.flow === "filtered-deck-search") must(play(s.engine, HUMAN, deck[2].id));
      const order = [...s.engine.state.deckOrder[HUMAN]]; const zones = deck.map(c => s.engine.state.instances[c.id].zone);
      s.engine.restore(snap); beginSearch(s);
      if (s.engine.state.pending?.resume.flow === "filtered-deck-search") must(play(s.engine, HUMAN, deck[2].id));
      expect(s.engine.state.deckOrder[HUMAN]).toEqual(order); expect(deck.map(c => s.engine.state.instances[c.id].zone)).toEqual(zones);
    });
  }
  for (const id of ["owner:209", "owner:1381", "owner:1444", "owner:1710"]) {
    it(`${id}: blanked, neutralized and departed sources cannot activate`, () => {
      for (const field of ["suppressed", "neutralized", "zone"] as const) {
        const s = searchSetup(id); if (field === "zone") s.subject.zone = "discard"; else s.subject[field] = true;
        const result = chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`);
        if (id === "owner:1710" && result.ok) expect(play(s.engine, HUMAN, "ambassador").ok).toBe(false);
        else expect(result.ok).toBe(false);
      }
    });
  }
  for (const id of ["owner:1381", "owner:1710"]) {
    it(`${id}: choose any matching card, keep choices private, reject stale/nonmatching choices`, () => {
      const s = searchSetup(id); const deck = setSearchDeck(s.engine, [matchingSearchCard(id), catalogMap().get("fixture.event.gain-one")!, matchingSearchCard(id)]);
      beginSearch(s); expect(s.engine.state.pending?.resume.flow).toBe("filtered-deck-search");
      expect(s.engine.project(NARN).pending?.decision).toBeNull();
      expect(s.engine.project(NARN).legalActions).toEqual([]);
      expect(s.engine.project(HUMAN).pending?.decision?.options.map(o => o.id)).toEqual([deck[0].id, deck[2].id]);
      const snap = s.engine.snapshot(); expect(play(s.engine, HUMAN, deck[1].id).ok).toBe(false);
      s.engine.restore(snap); s.engine.state.instances[deck[2].id].zone = "discard";
      expect(play(s.engine, HUMAN, deck[2].id).ok).toBe(false);
      s.engine.restore(snap); s.engine.state.instances[s.subject.id].zone = "discard";
      must(play(s.engine, HUMAN, deck[2].id)); expect(s.engine.state.instances[deck[2].id].zone).toBe("hand");
      expect(s.engine.state.instances[deck[0].id].zone).toBe("deck");
    });
  }
  it("Yabc: eight-influence mode accepts Brakiri characters/fleets but not locations or other species", () => {
    const s = searchSetup("owner:1710"); const deck = setSearchDeck(s.engine, [searchCard("owner:163"), searchCard("owner:167"), searchCard("owner:305"), searchCard("owner:661")]);
    beginSearch(s, "character-or-fleet"); expect(s.engine.state.pending?.options.map(o => o.id)).toEqual([deck[1].id, deck[2].id]);
    const before = factionOf(s.engine, HUMAN).appliedInfluence; must(play(s.engine, HUMAN, deck[1].id));
    expect(s.engine.state.instances[deck[1].id].zone).toBe("hand"); expect(before).toBeGreaterThanOrEqual(8);
  });
  it("Kendarr: explicit requirement matches, generic mentions of others' requirements do not", () => {
    const s = searchSetup("owner:1381"); const deck = setSearchDeck(s.engine, [searchCard("owner:812"), searchCard("owner:1381"), searchCard("owner:1531"), searchCard("owner:1156")]);
    beginSearch(s); expect(s.engine.state.pending?.options.map(o => o.id)).toEqual([deck[2].id, deck[3].id]);
  });
  it("Faces in Stone: first three characters, not any three; fewer than three take all available", () => {
    const s = searchSetup("owner:490"); const deck = setSearchDeck(s.engine, [searchCard("owner:661"), searchCard("owner:163"), searchCard("owner:840")]);
    beginSearch(s); expect(deck.map(c => s.engine.state.instances[c.id].zone)).toEqual(["hand", "deck", "hand"]);
    expect(s.engine.state.eventPlays.at(-1)?.irreversibleReason).toContain("Search and shuffle");
  });
  it("Faces in Stone: rotation chooser rechecks both cards and affordability after snapshot", () => {
    const s = searchSetup("owner:490"); injectCard(s.engine, HUMAN, searchCard("owner:66"), "support");
    must(chooseAction(s.engine, HUMAN, `play:${s.subject.id}`)); expect(s.engine.state.pending?.resume.flow).toBe("event-rotation-cost");
    const snap = s.engine.snapshot(); s.mage!.rotated = true; expect(play(s.engine, HUMAN, s.mage!.id).ok).toBe(false);
    s.engine.restore(snap); s.engine.state.instances[s.sponsor.id].rotated = true; expect(play(s.engine, HUMAN, s.mage!.id).ok).toBe(false);
    s.engine.restore(snap); factionOf(s.engine, HUMAN).influenceRating = 4; expect(play(s.engine, HUMAN, s.mage!.id).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0); expect(s.engine.state.instances[s.mage!.id].rotated).toBe(false);
    s.engine.restore(snap); must(play(s.engine, HUMAN, s.mage!.id)); expect(s.engine.state.instances[s.subject.id].zone).toBe("discard");
  });
  for (const id of filteredSearchIds) {
    it(`${id}: empty main deck is a completed search, not a draw or Crusade-pile search`, () => {
      const s = searchSetup(id); setSearchDeck(s.engine, []);
      const outside = injectCard(s.engine, HUMAN, matchingSearchCard(id), "outside");
      beginSearch(s); expect(s.engine.state.deckOrder[HUMAN]).toEqual([]);
      expect(s.engine.state.instances[outside.id].zone).toBe("outside");
      expect(s.engine.state.pending?.resume.flow).not.toBe("filtered-deck-search");
    });
  }
  it("Faces in Stone: search cannot be reversed by Not Meant to Be and Unique remains consumed", () => {
    const s = searchSetup("owner:490"); const deck = setSearchDeck(s.engine, [searchCard("owner:661")]); beginSearch(s);
    const reversal = injectCard(s.engine, NARN, catalogMap().get("published.not-meant-to-be")!, "hand");
    s.engine.state.lastChanceSequence[NARN] = -1;
    expect(chooseAction(s.engine, NARN, `play:${reversal.id}`).ok).toBe(false);
    expect(s.engine.state.instances[deck[0].id].zone).toBe("hand"); expect(s.engine.state.usedUnique).toContain(s.definition.identityKey);
    expect(s.engine.state.instances[reversal.id].zone).toBe("hand");
  });
  it("Yabc: each mode pays its own cost, insufficient eight-influence mode leaves source ready", () => {
    const s = searchSetup("owner:1710"); setSearchDeck(s.engine, [searchCard("owner:167"), searchCard("owner:305")]);
    factionOf(s.engine, HUMAN).influenceRating = 8; factionOf(s.engine, HUMAN).appliedInfluence = 0;
    must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
    factionOf(s.engine, HUMAN).influenceRating = 7;
    expect(play(s.engine, HUMAN, "character-or-fleet").ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(0);
  });
  it("Catherine: insufficient influence does not rotate, take a card or shuffle", () => {
    const s = searchSetup("owner:209"); const deck = setSearchDeck(s.engine, [searchCard("owner:163")]);
    factionOf(s.engine, HUMAN).influenceRating = 4; factionOf(s.engine, HUMAN).appliedInfluence = 0;
    expect(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`).ok).toBe(false);
    expect(s.engine.state.instances[s.subject.id].rotated).toBe(false); expect(s.engine.state.instances[deck[0].id].zone).toBe("deck");
    expect(s.engine.state.deckOrder[HUMAN]).toEqual([deck[0].id]);
  });

  for (const id of filteredSearchIds.filter(id => id !== "owner:490")) {
    it(`${id}: actual legal-action menu offers no-target searches and hides blanked/unaffordable sources`, () => {
      const s = searchSetup(id); const options = () => (s.engine as unknown as { actionOptions(seat: string): { id: string }[] }).actionOptions(HUMAN).map(o => o.id);
      expect(options()).toContain(`activate:${s.subject.id}`); s.subject.suppressed = true;
      expect(options()).not.toContain(`activate:${s.subject.id}`); s.subject.suppressed = false;
      if (id !== "owner:1381") {
        factionOf(s.engine, HUMAN).influenceRating = 0; factionOf(s.engine, HUMAN).appliedInfluence = 0;
        expect(options()).not.toContain(`activate:${s.subject.id}`);
      }
    });
  }

  it("Faces in Stone: Unique blocks a later copy before rotation, payment or deck inspection", () => {
    const s = searchSetup("owner:490"); setSearchDeck(s.engine, [searchCard("owner:661")]); beginSearch(s);
    s.engine.state.instances[s.sponsor.id].rotated = false; s.engine.state.instances[s.mage!.id].rotated = false;
    const copy = injectCard(s.engine, HUMAN, searchCard("owner:490"), "hand"); const before = factionOf(s.engine, HUMAN).appliedInfluence;
    expect(chooseAction(s.engine, HUMAN, `play:${copy.id}`).ok).toBe(false);
    expect(factionOf(s.engine, HUMAN).appliedInfluence).toBe(before);
    expect(s.engine.state.instances[s.sponsor.id].rotated).toBe(false); expect(s.engine.state.instances[copy.id].zone).toBe("hand");
  });

});
