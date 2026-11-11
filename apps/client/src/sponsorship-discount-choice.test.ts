import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { HUMAN, NARN, must, play } from "../../../packages/rules-fixtures/src/helpers";
import { chooseAction } from "../../../packages/rules-fixtures/src/passive-wave-fixtures";
import { injectCard } from "../../../packages/rules-fixtures/src/card-matrix/inject";
import {
  ambassador,
  declareDiscount,
  discountTable,
  findDiscountConflict,
  handCharacter,
  mediaDiplomat,
  winDiscount,
} from "../../../packages/rules-fixtures/src/sponsorship-discount-fixtures";

describe("sponsorship discount choices", () => {
  it("submits the selected Vorlon Mark and the participation permission", async () => {
    const engine = discountTable();
    ambassador(engine).marks = { vorlon: 4, conspiracy: 2 };
    const dreams = winDiscount(engine, "owner:1633", 1);
    ambassador(engine).marks = { ...ambassador(engine).marks, vorlon: 2, conspiracy: 2 };
    const holder = handCharacter(engine, "fixture.human.diplomat");
    holder.zone = "support";
    holder.marks = { vorlon: 2 };
    engine.state.phase = "action";
    engine.state.cursor = engine["turnOrder"]().indexOf(HUMAN);
    engine["promptAction"](false);
    const session = bind(engine);
    const recruit=handCharacter(engine,"fixture.narn.diplomat");
    engine["promptAction"](false);session.observation=engine.project(HUMAN);
    await session.chooseLegalAction(`sponsor:${recruit.id}`);
    if(engine.state.pending?.resume.flow==="sponsor-pick")await session.chooseLegalAction(ambassador(engine).id);
    expect(session.observation?.pending?.decision?.options.map(option=>option.id).sort()).toEqual(["decline",ambassador(engine).id,holder.id].sort());
    await session.chooseLegalAction(holder.id);
    expect(holder.marks.vorlon).toBe(1);
    expect(engine.state.instances[dreams.id].turnSponsorDiscount?.amount).toBe(3);

    const control = winDiscount(engine, "owner:696", 1);
    const printed = mediaDiplomat(engine);
    const foreign = injectCard(engine, NARN, printed, "support");
    foreign.faceDown = false;
    foreign.rotated = false;
    const declared = declareDiscount(engine, "fixture.conflict.diplomacy");
    must(play(engine, HUMAN, `declare:${declared.id}`));
    const conflict = findDiscountConflict(engine, declared);
    conflict.status = "initiated";
    conflict.faceDown = false;
    engine.state.phase = "action";
    must(chooseAction(engine, NARN, `oppose:${foreign.id}:${conflict.id}`));
    session.observation = engine.project(HUMAN);
    expect(session.observation?.pending?.decision?.options.map(option => option.id)).toEqual(["allow", "deny"]);
    await session.chooseLegalAction("deny");
    expect(foreign.rotated).toBe(false);
    expect(conflict.commitments.some(entry => entry.instanceId === foreign.id)).toBe(false);
    expect(engine.state.instances[control.id].convertedCardType).toBe("enhancement");
  });
});

function bind(engine: ReturnType<typeof discountTable>): MatchSession {
  const session = new MatchSession();
  session.lobby = { matchId: engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
  session.observation = engine.project(HUMAN);
  session["send"] = (message) => {
    if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
    must(engine.apply(HUMAN, message.command));
    session.observation = engine.project(HUMAN);
  };
  return session;
}
