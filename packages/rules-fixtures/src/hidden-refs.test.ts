import { expect, it } from "vitest";
import { advancedSetup, contingency } from "./advanced-hidden-five-fixtures";
import { hiddenAlias } from "../../engine-kernel/src/hidden-refs";
import { HUMAN, NARN, must, play, chooseAction } from "./power-basis-card-fixtures";

// Hidden information: a seat must not be told the stable instance id of another seat's hidden card.
const key = "5a".repeat(32);
function guessing(keyed: boolean) {
  const s = advancedSetup("owner:1557");
  if (keyed) s.engine.state.privateRandom = { algorithm: "hmac-sha256-counter-v1", key, counter: 0 };
  // Fixture cards get the id format the engine gives real cards (makeInstance), which the view filter recognises.
  const targets = [contingency(s), contingency(s)].map((card, index) => {
    delete s.engine.state.instances[card.id];
    card.id = `inst-${9001 + index}`;
    return s.engine.state.instances[card.id] = card;
  });
  must(chooseAction(s.engine, HUMAN, `activate:${s.subject.id}`));
  expect(s.engine.state.pending?.resume.flow).toBe("activate-target");
  return { ...s, targets };
}

it("names another seat's face-down contingencies by opaque references at a keyed table", () => {
  const s = guessing(true);
  const view = s.engine.project(HUMAN), text = JSON.stringify(view);
  const options = view.pending!.decision!.options.map(option => option.id);
  expect(options).toHaveLength(2);
  for (const [index, target] of s.targets.entries()) {
    expect(options[index]).toMatch(/^hid-[0-9a-f]{20}$/);
    expect(text).not.toMatch(new RegExp(`${target.id}(?!\\d)`));
    expect(text).not.toContain(target.secretKey);
  }
  expect(new Set(options).size).toBe(2);
  // The owner still sees its own cards by id, and the stored decision is unchanged.
  expect(JSON.stringify(s.engine.project(NARN))).toContain(s.targets[0].id);
  expect(s.engine.state.pending!.options.map(option => option.id)).toEqual(s.targets.map(target => target.id));
  // The opaque reference is accepted and reaches the card it stands for.
  must(play(s.engine, HUMAN, options[1]));
  expect(s.engine.state.pending?.resume.flow).toBe("hidden-title-guess");
  expect(s.engine.state.pending?.resume.targetId).toBe(s.targets[1].id);
});

it("gives a card a new opaque reference each time it is hidden again", () => {
  const s = guessing(true);
  const before = s.engine.project(HUMAN).pending!.decision!.options[0].id;
  s.targets[0].secretKey = "hand-renewed-1";
  expect(s.engine.project(HUMAN).pending!.decision!.options[0].id).not.toBe(before);
});

it("leaves references unchanged at a table without a private key", () => {
  const s = guessing(false);
  expect(s.engine.project(HUMAN).pending!.decision!.options.map(option => option.id)).toEqual(s.targets.map(target => target.id));
});

it("derives the same reference as the Rust engine (hidden_refs.rs pins this sample)", () => {
  expect(hiddenAlias(key, "inst-9001", "secret-7")).toBe("hid-2ea9dd88c4332c8b0b80");
});
