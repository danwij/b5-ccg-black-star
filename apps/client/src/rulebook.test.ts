import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { parseRulebook } from "./rulebook";

const source = readFileSync(new URL("../../../rule_books/1. B5r13.md", import.meta.url), "utf8");
const sections = parseRulebook(source);
const words = (text: string) => text.split(/\s+/).filter(Boolean);

it("keeps every word of the printed rulebook, in order", () => {
  const printed = source.replace(/\r/g, "").split("\n")
    .filter(line => !/^(# |---$|<!-- Page|Babylon 5 CCG . Psi Corps|\d+$)/.test(line.trim())).join(" ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/, "$1");
  let chapter = "";
  const shown = sections.flatMap((section, index) => {
    const opening = section.chapter !== chapter && section.title !== section.chapter ? section.chapter : "";
    chapter = section.chapter;
    return [opening, index ? section.title : "", ...section.blocks.map(block => block.text)];
  }).join(" ");
  expect(words(shown)).toEqual(words(printed));
});

it("finds a rule under its own heading, joined across printed lines", () => {
  const build = sections.find(section => section.title === "ACTION: Rotate to Build Influence.")!;
  expect(build.chapter).toBe("V. Action Details");
  expect(build.blocks[0]!.text).toMatch(/^Any faction with an Influence Rating of 9 or less may increase its Influence Rating by 1 by rotating a member/);
  expect(sections.every(section => section.blocks.length > 0)).toBe(true);
});
