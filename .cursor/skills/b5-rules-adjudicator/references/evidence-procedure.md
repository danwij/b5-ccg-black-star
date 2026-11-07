# Evidence procedure

## Start with the selected edition

For every rule question, check **all** of the following before inventing policy or asking the owner:

1. Project spec section for the topic — `Babylon5_CCG_Canvas_Rules_Implementation_Spec.md` (e.g. §8.1 for Limited/Multiple/Unique).
2. Project clarifications — `packages/rules-original/src/clarifications.ts` (C-series) and open decisions in `decisions.ts`.
3. **Local R1** — [`rule_books/1. B5r13.md`](../../../../../rule_books/1.%20B5r13.md) (Psi Corps v1.3b, 10 March 2000): body **and** glossary. Prefer this file over external PDF mirrors.
4. **Local errata / Engine delta (RE)** — [`rule_books/2. Enginechanges.md`](../../../../../rule_books/2.%20Enginechanges.md) (10 November 2006): apply the **published-card errata** section with R3; apply Anla’shok/Vorlons sections only when that module is selected; apply **Engine Rules functional changes** only under an Engine-enabled profile (not `published-original-v1`).
5. [Rulings packet, compiled 17 July 2001](https://obj.vassalengine.org/images/b/b1/Rulings.pdf) (R2) — dated entries and later reversals for that topic.
6. [Published Cards Errata](https://b5quest.pbworks.com/w/page/12224393/Published%20Cards%20Errata) (R3) — card-specific corrections (cross-check RE).
7. [Thematic compilation](https://b5quest.pbworks.com/f/rulings.pdf) (R4) — index only; no blanket precedence over R1–R3/RE.

Use the current repository source index (`packages/rules-original/src/sources.ts`) and [`rule_books/README.md`](../../../../../rule_books/README.md). Verify the relevant page/entry; a skill summary alone is not the original rule.

## Record the evidence chain

Record title, publisher/issuer where established, original publication date, local path or mirror URL, exact page/entry, retrieval date and source hash if the project keeps a lawful local copy. Distinguish official rule, official clarification, published erratum, Engine functional change, transcription, proposed change and fan rule.

When two sources disagree, state both interpretations and find the counterexample that separates them. A newer compilation may quote an older entry. A specific case can refine rather than reverse a general rule. A corrected picture can contain a transcription error. Preserve these distinctions in the decision record.

## Existing narrow issues

Check the current disposition of baseline D01-D08: modifier ordering by context; default aftermath targets; Non-Aligned Agent printed Intrigue; Crusade setup counting boundary; elimination cleanup/last survivor; mercenary bid ties; tournament-source completeness; proposed versus published errata. Resolve from actual evidence; do not preserve an obsolete blocker after it has been sourced, or silently clear it without evidence.

## Output

Provide the ruling, the source chain, a scoped implementation change and discriminating tests. If unresolved, identify exactly which card/action combinations must stay blocked, plus independent work that can proceed. Do not stop the whole implementation for an unrelated historical ambiguity.
