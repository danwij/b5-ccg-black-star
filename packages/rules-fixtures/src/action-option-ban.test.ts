import { describe, expect, it } from "vitest";
import { startAction } from "./helpers";

describe("action option ban lookup", () => {
  it("preserves prefix and exact-activation semantics across IDs and ban lifetimes", () => {
    const engine = startAction(), state = engine.state;
    const template = Object.values(state.instances)[0];
    for (const id of ["lookup", "lookup-1", "lookup-10", "lookup:part", "constructor"])
      state.instances[id] = {...structuredClone(template), id};
    const keys = ["support", "oppose", "attack", "lead", "heal", "repair", "build", "sponsor", "promote"];
    const reference = (option: string) => Object.values(state.instances).some(card => keys.some(key => option.startsWith(`${key}:${card.id}`) && engine["actionBanned"](card, key)) || (option === `activate:${card.id}` && engine["actionBanned"](card, "activate:default")));
    for (const bannedId of ["lookup", "lookup-1", "lookup:part", "constructor"]) {
      const card = state.instances[bannedId];
      for (const key of [...keys, "activate:default"]) {
        state.actionBans = [{id: "test-ban", sourceId: card.id, generation: card.entryGeneration, turn: state.turn, key}];
        for (const offset of [0, 1]) {
          state.actionBans[0].generation = card.entryGeneration + offset;
          const before = engine.snapshot();
          for (const prefix of [...keys, "activate", "unknown"])
            for (const id of ["lookup", "lookup-1", "lookup-10", "lookup:part", "lookup:part:target", "constructor", "toString", "missing"])
              expect(engine["actionOptionBanned"](`${prefix}:${id}`)).toBe(reference(`${prefix}:${id}`));
          expect(engine["actionOptionBanned"]("pass")).toBe(false);
          expect(engine.snapshot()).toEqual(before);
        }
      }
    }
  });
});
