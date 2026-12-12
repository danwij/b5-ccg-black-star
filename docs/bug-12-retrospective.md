# Bug 12 retrospective: improvements noticed, not made

These are improvements noticed while working on bug 12 and deliberately not made (owner scope rule: no side changes). Each entry gives the file or function, what was seen, and the likely gain. None is acted on in this branch.

- **`tools/cases/*.ts` is outside every `tsconfig` `include`.** Type-checking it with a temporary config shows existing errors in `harness.ts` (line 187: `value` is `unknown`, and `other` is implicitly `any`; line 816: `mockImplementation` on `never`). Likely gain: the case harness gets type-checked like the rest of the repository, so harness typos surface before a run.
