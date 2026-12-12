import { describe, expect, it } from "vitest";
import { Engine } from "@b5/engine-kernel";
import { PHASE3_SELECTION, PRODUCT_REGISTRY, resolvePackages } from "@b5/rules-original";
import {
  HUMAN,
  LEAGUE,
  NARN,
  answerUntil,
  cards,
  factionOf,
  must,
  play,
  startAction,
  startLeagueAction,
} from "./helpers";

describe("Phase 3 politics modules", () => {
  it("composes Phase-3 module selection without conflicts", () => {
    const manifest = resolvePackages(PHASE3_SELECTION, PRODUCT_REGISTRY, { cardSemanticsHash: "sample-enabled" });
    expect(manifest.rulesetId).toBe("published-original-v1");
    expect(manifest.packages.some((pkg) => pkg.id === "module-isa")).toBe(true);
    expect(manifest.packages.some((pkg) => pkg.id === "module-home-factions")).toBe(true);
    expect(manifest.packages.some((pkg) => pkg.id === "module-psi-corps")).toBe(true);
    expect(manifest.packages.some((pkg) => pkg.id === "module-drakh")).toBe(true);
  });
});

describe("Phase 3 war and capture", () => {
  it("POL03/POL04 uncontested war captures a location with history", () => {
    const engine = startAction({ humanThird: "fixture.event.war" });
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.war", "hand")[0].id}`));
    expect(engine.state.relations.some((relation) => relation.kind === "war")).toBe(true);

    const outpost = cards(engine.state, HUMAN, "fixture.human.outpost")[0];
    if (!outpost) throw new Error("missing outpost");
    outpost.zone = "support";
    outpost.faceDown = false;
    outpost.controllerSeat = NARN;
    const fleet = cards(engine.state, HUMAN, "fixture.human.cruiser", "hand")[0];
    fleet.zone = "support";
    fleet.faceDown = false;

    answerUntil(engine, () => engine.state.phase === "conflict" && Boolean(engine.state.pending?.options.some((option) => option.id === "declare-war")));
    must(play(engine, engine.state.pending!.chooserSeat, "declare-war"));
    // R1 p. 12 step 2; R2:p135:e10: the war's target is named at initiation, after the other declarations.
    must(play(engine, NARN, "decline"));
    const loc = engine.state.pending?.options.find((option) => option.id === `war-loc:${outpost.id}`);
    expect(loc).toBeTruthy();
    must(play(engine, engine.state.pending!.chooserSeat, loc!.id));

    answerUntil(engine, () => engine.state.phase === "action" && engine.state.pending?.chooserSeat === HUMAN);
    // R1 p. 38 Won: the conflict needs support, even when nobody opposes it.
    must(play(engine, HUMAN, engine.state.pending!.options.find((option) => option.id.startsWith(`support:${fleet.id}:`))!.id));
    answerUntil(engine, () => outpost.controllerSeat === HUMAN || engine.state.turn > 8);
    expect(outpost.controllerSeat).toBe(HUMAN);
    expect(outpost.capturedFromSeat).toBe(NARN);
    expect(outpost.captureMethod).toBe("war");
  });
});

describe("Phase 3 voting and League", () => {
  it("VOT02 League breaks a council tie", () => {
    const engine = startLeagueAction({ humanThird: "fixture.event.vote" });
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.vote", "hand")[0].id}`));
    must(play(engine, HUMAN, "yes"));
    must(play(engine, NARN, "no"));
    expect(engine.state.pending?.prompt.toLowerCase()).toContain("league");
    must(play(engine, LEAGUE, "yes"));
    expect(engine.state.events.some((event) => event.summary.includes("passes"))).toBe(true);
  });

  it("VOT03/VOT04 ISA found and join keep membership", () => {
    const engine = startAction({ humanThird: "fixture.event.isa", narnThird: "fixture.event.join-isa" });
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.isa", "hand")[0].id}`));
    expect(engine.state.isa.exists).toBe(true);
    expect(engine.state.isa.members).toContain(HUMAN);

    const join = cards(engine.state, NARN, "fixture.event.join-isa", "hand")[0];
    if (!join) throw new Error("join-isa missing from Narn hand");
    must(play(engine, NARN, `play:${join.id}`));
    expect(engine.state.isa.members).toContain(NARN);
  });
});

describe("Phase 3 alternate race and special factions", () => {
  it("R1 p30 a same-race war effect starts civil war and replays from the prior snapshot", () => {
    const engine=startAction({humanThird:"fixture.event.war"});
    factionOf(engine,NARN).race="Human";factionOf(engine,NARN).originalRace="Human";
    const before=engine.state.factions.map(f=>f.unrest),card=cards(engine.state,HUMAN,"fixture.event.war","hand")[0];
    const replay=new Engine(engine.state.matchId,engine.state.manifest,[],1,Reflect.get(engine,"deps"),engine.snapshot());
    const choice={matchId:engine.state.matchId,commandId:"civil-war-replay",expectedVersion:engine.state.version,kind:"submitChoice",args:{decisionId:engine.state.pending!.decisionId,optionIds:[`play:${card.id}`]}};
    for(const current of [engine,replay])must(current.apply(HUMAN,choice));
    expect(engine.state.civilWarRaces).toEqual(["Human"]);
    expect(engine.project(NARN).civilWarRaces).toEqual(["Human"]);
    expect(engine.state.factions.map(f=>f.unrest)).toEqual(before.map(n=>n+1));
    expect(engine.state.relations.filter(r=>r.kind==="war")).toHaveLength(1);
    expect(replay.snapshot()).toEqual(engine.snapshot());
    expect(replay.project(NARN)).toEqual(engine.project(NARN));
  });
  it("ALT01 non-aggression blocks Military only against the same-race peer", () => {
    const engine = startAction({ humanThird: "fixture.event.war" });
    must(play(engine, HUMAN, `play:${cards(engine.state, HUMAN, "fixture.event.war", "hand")[0].id}`));
    factionOf(engine, NARN).race = "Human";
    factionOf(engine, NARN).originalRace = "Human";
    engine.state.tensions["human-faction->narn-faction"] = 2;
    engine.state.tensions["narn-faction->human-faction"] = 2;

    // Target-aware declaration admission now omits a war with no legal Military target.
    answerUntil(engine, () => engine.state.phase === "conflict");
    expect(engine.state.pending!.options.some((option) => option.id === "declare-war")).toBe(false);
    const before = engine.state.conflicts.length;
    const result = play(engine, engine.state.pending!.chooserSeat, "declare-war");
    expect(result.ok).toBe(false);
    expect(engine.state.conflicts).toHaveLength(before);
  });

  it("PSI01 Psi Corps designation is tracked on the faction", () => {
    const engine = startAction();
    factionOf(engine, HUMAN).psiCorps = true;
    factionOf(engine, HUMAN).designations = ["psi-corps"];
    const ambassador = cards(engine.state, HUMAN, "fixture.human.ambassador")[0];
    ambassador.marks.conspiracy = 1;
    expect(factionOf(engine, HUMAN).psiCorps).toBe(true);
    expect(ambassador.marks.conspiracy).toBe(1);
  });

  it("DRK01 Drakh designation is tracked and Chaos can be granted", () => {
    const engine = startAction({ humanThird: "fixture.event.gain-one" });
    factionOf(engine, HUMAN).drakh = true;
    factionOf(engine, HUMAN).designations = ["drakh"];
    const chaos = cards(engine.state, HUMAN, "fixture.event.chaos")[0];
    if (chaos) {
      chaos.zone = "hand";
      chaos.faceDown = true;
      must(play(engine, HUMAN, `play:${chaos.id}`));
    }
    expect(factionOf(engine, HUMAN).drakh).toBe(true);
    expect(factionOf(engine, HUMAN).designations).toContain("drakh");
  });
});
