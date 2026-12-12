// Bug 12 (R1 p. 12 step 2; D09): helpers for legacy tests whose target choice moved from declaration to initiation.
import {expect} from "vitest";
import type {Engine} from "@b5/engine-kernel";
import {must,play} from "./power-basis-card-fixtures";

/** Every other open declaration declines, so the round reveals and initiation asks for the targets. */
export function declineRest(engine:Engine){
  for(let n=0;n<8&&engine.state.pending?.resume.flow==="declare";n++)must(play(engine,engine.state.pending.chooserSeat,"decline"));
}

const kept=(engine:Engine,receipts:unknown)=>({...engine.snapshot(),receipts});

/**
 * A rejected target choice at initiation does nothing: the state is unchanged, the same seat is still
 * asked the same question, and the conflict still waits for its target. `engine` is read after the
 * submission because a restart may replace it.
 */
export function expectRejectedTargetChoice(engine:()=>Engine,submit:()=>{ok:boolean}){
  const e=engine(),before=e.snapshot(),pending=e.state.pending!,id=e.state.initiatingConflictId;
  expect(id).toBeDefined();
  expect(submit().ok).toBe(false);
  const after=engine();
  expect(kept(after,before.receipts)).toEqual(before);
  expect(after.state.pending?.decisionId).toBe(pending.decisionId);
  expect(after.state.pending?.chooserSeat).toBe(pending.chooserSeat);
  const conflict=after.state.conflicts.find(c=>c.id===id)!;
  expect(conflict.status).toBe("declared");
  expect(conflict.targetPending).toBeDefined();
}
