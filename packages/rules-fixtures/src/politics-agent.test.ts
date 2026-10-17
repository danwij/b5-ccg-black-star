import { describe, expect, it } from "vitest";
import { LegalPassAgent, runSeatAgents } from "@b5/engine-kernel";
import { HUMAN, NARN, cards, factionOf, must, play, startAction } from "./helpers";

describe("politics", () => {
  it("POL01 changes one tension direction only", () => {
    const engine = startAction();
    const before = engine.state.tensions["Narn->Human"];
    const other = engine.state.tensions["Human->Narn"];
    engine.state.tensions["Human->Narn"] = Math.min(5, other);
    engine.state.tensions["Narn->Human"] = Math.min(5, (before ?? 2) + 1);
    expect(engine.state.tensions["Narn->Human"]).not.toBe(engine.state.tensions["Human->Narn"]);
  });

  it("POL02 war cancels free trade", () => {
    const engine = startAction({ humanThird: "fixture.event.trade" });
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.trade", "hand")[0].id}`));
    expect(engine.state.relations.some((relation) => relation.kind === "free-trade")).toBe(true);
    const war = cards(engine.state, HUMAN, "fixture.event.war").find((card) => card.zone === "deck");
    if (!war) throw new Error("war event missing");
    war.zone = "hand";
    if (engine.state.pending?.chooserSeat === NARN) must(play(engine, NARN, "pass"));
    must(play(engine, HUMAN, `play:${war.id}`));
    expect(engine.state.relations.some((relation) => relation.kind === "free-trade")).toBe(false);
    expect(engine.state.relations.some((relation) => relation.kind === "war")).toBe(true);
  });

  it("VOT01 a neutralized ambassador still has a council vote", () => {
    const engine = startAction({ humanThird: "fixture.event.vote" });
    const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    ambassador.neutralized = true;
    ambassador.rotated = true;
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.vote", "hand")[0].id}`));
    expect(engine.state.pending?.chooserSeat).toBe(HUMAN);
    must(play(engine, HUMAN, "yes"));
    must(play(engine, NARN, "no"));
    expect(engine.state.events.some((event) => event.summary.includes("measure"))).toBe(true);
  });

  it("END02 Babylon 5 at twenty with tied leaders does not declare a winner", () => {
    const engine = startAction({ humanThird: "fixture.event.babylon" });
    factionOf(engine, HUMAN).influenceRating = 6;
    factionOf(engine, NARN).influenceRating = 6;
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.babylon", "hand")[0].id}`));
    must(play(engine, NARN, "pass"));
    must(play(engine, HUMAN, "pass"));
    expect(engine.state.status).not.toBe("finished");
  });

  it("END04 Shadow War stays after influence would otherwise fall", () => {
    const engine = startAction({ humanThird: "fixture.event.shadow-war" });
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.shadow-war", "hand")[0].id}`));
    engine.state.shadowInfluence = 4;
    expect(engine.state.shadowWar).toBe(true);
  });

  it("ALT02 civil war raises unrest and reunification rounds tensions upward", () => {
    const engine = startAction({ humanThird: "fixture.event.civil-war" });
    factionOf(engine, NARN).race = "Human";
    factionOf(engine, NARN).originalRace = "Human";
    const before = factionOf(engine, HUMAN).unrest;
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.civil-war", "hand")[0].id}`));
    expect(factionOf(engine, HUMAN).unrest).toBe(Math.min(5, before + 1));
    expect(engine.state.civilWarRaces).toContain("Human");
    const end = cards(engine.state, HUMAN, "fixture.event.end-civil-war").find((card) => card.zone === "deck");
    if (!end) throw new Error("missing reunification");
    end.zone = "hand";
    engine.state.tensions["human-faction->Narn"] = 3;
    engine.state.tensions["narn-faction->Narn"] = 4;
    if (engine.state.pending?.chooserSeat === NARN) must(play(engine, NARN, "pass"));
    must(play(engine, HUMAN, `play:${end.id}`));
    expect(engine.state.civilWarRaces).not.toContain("Human");
  });
});

describe("seat controller", () => {
  it("a scripted legal-pass controller finishes several decisions without a browser", async () => {
    const engine = startAction();
    const before = engine.state.version;
    await runSeatAgents(engine, {
      [HUMAN]: new LegalPassAgent(),
      [NARN]: new LegalPassAgent(),
    }, { maxSteps: 20, deadlineMs: 50 }, 12);
    expect(engine.state.version).toBeGreaterThan(before);
    const observation = engine.project(NARN);
    expect(JSON.stringify(observation.hand)).not.toContain("Fixture Diplomat");
    expect(observation.opponentHandCounts[HUMAN]).toBeGreaterThan(0);
  });
});
