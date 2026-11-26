import { describe, expect, it } from "vitest";
import { MatchSession } from "./match-session";
import { turnActionPrompt } from "./turn-action-prompt";
import { HUMAN, NARN, must } from "../../../packages/rules-fixtures/src/helpers";
import { declareInspection, finishReview, inspectionTable, scoreMargin } from "../../../packages/rules-fixtures/src/inspection-conflicts-fixtures";

describe("Inspection conflict client choice", () => {
  it("submits the Deep Scan card that moves to the bottom of the draw pile", async () => {
    const table = inspectionTable("owner:327");
    declareInspection(table);
    scoreMargin(table.engine, table.card.id, 10);
    finishReview(table.engine);
    const shown = table.engine.state.pending?.options.find(option => option.id !== "done");
    expect(shown).toBeTruthy();
    const session = new MatchSession();
    session.lobby = { matchId: table.engine.state.matchId } as NonNullable<MatchSession["lobby"]>;
    session.observation = table.engine.project(HUMAN);
    expect(turnActionPrompt(session.observation)?.actions.find(action => action.id === shown!.id)).toMatchObject({ viewRef: shown!.id, showFace: true });
    session["send"] = (message) => {
      if (message.type !== "submitCommand") throw new Error("Expected a semantic command.");
      must(table.engine.apply(HUMAN, message.command));
      session.observation = table.engine.project(HUMAN);
    };
    await session.chooseLegalAction(shown!.id);
    expect(table.engine.state.instances[shown!.id].zone).toBe("deck");
    expect(table.engine["deck"](NARN).at(-1)?.id).toBe(shown!.id);
  });
});
