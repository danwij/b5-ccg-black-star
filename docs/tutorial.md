# Guided tutorial

Choose **Learn to play · guided tutorial** on the home screen. The guide uses the normal 2D or 3D match table, card inspector and legal actions.

## Teaching format

Each page explains one concept, usually in 20–40 words. A separate instruction names the next action. Three short opening pages lead directly to sponsoring A Rising Power; the full board tour is optional under **Topics**.

The core sequence teaches:

1. Opening cards, Sinclair and card actions.
2. Agenda sponsorship, then rotation and spending versus rating.
3. Picket Fleet, support and its defensive restriction.
4. Building influence, recruiting Susan and promoting her.
5. Separate builds with two ready Inner Circle characters.
6. Opponent arrival, conflict declaration, support and live strength.
7. Resolution, the reward, power and victory conditions, on separate pages.

Board areas are outlined individually when relevant. The guide avoids cards and controls where space permits. Phone users can expand its compact strip, scroll longer content or minimize it. Inspection temporarily hides the guide. Both renderers retain normal card interaction and accessibility controls.

## Optional Topics

**Topics** opens short reference pages without advancing the tutorial or submitting a gameplay command. **Next tip** moves within a topic; **Previous topic** and **Next topic** change topics. **Back** returns to the current lesson. A new server lesson closes the reference and restores current guidance. After completion the guide minimizes, allowing Topics to be reopened while exploring.

The reference covers:

- Card actions, direct legal targeting, multi-selection and Commit, optional declines, and drag shortcuts.
- Live abilities and granted text, crossed-out blanked text, marks/tokens, Pawn status, attachments and crowded stacks.
- Attacks versus support, conflict contribution, damage/neutralization, resistance shields and conditional protection.
- Each board area, including decks and browsable public discards.
- Temporary influence, two builders, remaining card types, fleet leaders and aftermath timing.
- Shared influence, directional tension, faction unrest, faction-aware lobby selection, two-to-ten-seat multiplayer, opponent browsing and initiative controls.
- Turn order, purchases, empty-deck losses, leave/resume, solo concession, chat, phone and keyboard controls.

These are reference explanations. The guided match executes sponsorship, development and a diplomatic conflict; it does not pretend to demonstrate combat, Pawn compromise or multiplayer setup. Start ordinary computer practice for an active opponent. Lightweight 2D points to Graphics/3D for dedicated agenda, shared-influence and tension presentations.

## Training setup and authority

The tutorial keeps the saved Earth Alliance — A Rising Power opening: Sinclair in the Inner Circle; Susan Ivanova, A Rising Power and Not Meant to Be in hand. Its validated 60-card variant replaces one duplicate Not Meant to Be with Danger Sense. Seven arranged free draws introduce fleet, group, location, enhancement, contingency, conflict and aftermath once each. No card instances are added after setup. Ordinary matches shuffle.

The sequence sponsors the agenda on turn 1 and Picket Fleet for 3 on turn 2. Builds reach rating 6 on turns 3–4. Recruitment costs 4 on turn 5; promotion costs 5 on turn 6. Turns 7–8 demonstrate two builds per turn, reaching 10. Affirmation of Power then demonstrates a reward beyond the building ceiling. Reaching ten is strategic guidance, not a restriction on earlier conflicts.

Continue acknowledges reading only. Players perform card actions, sponsor choices, passes and declines through normal controls. The server projects and validates only the current teaching choice; costs, rotations and outcomes execute through `Engine.apply`. The Narn teaching opponent passes automatically. Unrelated cards remain inspectable.

Curriculum 2 persists acknowledged contextual lesson IDs alongside stage, revision and arranged deck order. Reconnect resumes the exact page. Saved tutorials without a curriculum version retain their original 19 opening positions with refreshed short text. Stale revisions and commands that bypass a lesson are rejected. Ordinary matches are unaffected.

The game menu distinguishes **Leave table · resume later** from **Concede game · take a loss**. Concession immediately finishes a solo game, including during tutorial or mandatory choices. Empty-deck rules protect the ambassador, require another Inner Circle discard and cause a loss if none is eligible; discards never automatically reshuffle.

## Sources and verification

Teaching summaries retain the published-original rules profile: project specification opening/economy/victory sections, `packages/rules-original/src/clarifications.ts` C03–C04, C08, C13, C17 and C26, and local R1 `rule_books/1. B5r13.md` (10 March 2000), pp. 4–8, 10–22. Effective card definitions govern examples. This update introduces no rules-policy override. Recent display and multiplayer behavior is documented in `live-card-text-and-damage.md`, `card-protection-and-preview-status.md` and `faction-aware-multiplayer.md`.

Server regression checks cover the complete real-command curriculum, short explanations, contextual ordering, legacy opening indices, unchanged costs/build timing, ten card types, wrong-action rejection and cold recovery partway through contextual reading. Client checks cover lesson revisions, topic navigation without gameplay, return to current guidance, reopening after completion, and touch-control geometry. Reference content checks bound each page to 40 words.
