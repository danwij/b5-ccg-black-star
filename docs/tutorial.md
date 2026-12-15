# Guided tutorial

Choose **Learn to play** on the home screen. The guide uses the normal 2D or 3D match table, card inspector and legal actions.

## Teaching format

The guide shows the current turn and round. Each page explains one concept, and a separate instruction names the next action. Three opening pages lead to sponsoring A Rising Power. The full board tour is available under **Topics**.

The core sequence teaches:

1. Opening cards, Sinclair and card actions.
2. Agenda sponsorship, then rotation and spending versus rating.
3. Picket Fleet, support and its defensive restriction.
4. Building influence, recruiting Susan and promoting her.
5. Separate builds with two ready Inner Circle characters.
6. Declare Affirmation of Power. Inspect live strength, commit Sinclair for 4 Diplomacy and add Susan's 1. Activate the agenda you sponsored on turn 1 for another 5 support.
7. Pass with 10 support against 0 opposition. The margin earns 2 influence for Earth Alliance and 2 for Babylon 5, and makes Diplomatic Advantage eligible.
8. Play the aftermath on Sinclair and choose two free draws. One is a second copy of Affirmation of Power.
9. Declare that conflict and send Susan to support it. After Narn Aide opposes, attack the Aide with Sinclair. Inspect both cards before passing. Sinclair takes 2 normal damage, reducing his Diplomacy from 4 to 2. His 4 damage neutralizes the Aide at its threshold of 2 and leaves 2 severe damage.
10. Resolve the conflict with Susan's 1 support against 0 opposition, then review the standard victory check. **Topics** covers special victory conditions.

Cards a step refers to are outlined one by one, and each outline follows its card as it moves. Other board areas, and empty card areas, get one outline. The guide avoids cards and controls where space permits. When only a compact strip fits, open it to read the lesson. Consecutive readings stay expanded until the next table action. Inspection temporarily hides the guide.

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

The guided match executes sponsorship, development, two diplomatic conflicts, an agenda ability, an aftermath and an attack. **Topics** covers additional combat rules, Pawn compromise and multiplayer setup. Start ordinary computer practice for an active opponent. Lightweight 2D points to Graphics/3D for dedicated agenda, shared-influence and tension presentations.

## Training setup and authority

The tutorial keeps the saved Earth Alliance — A Rising Power opening: Sinclair in the Inner Circle; Susan Ivanova, A Rising Power and Not Meant to Be in hand. Its validated 60-card variant replaces one duplicate Not Meant to Be with Danger Sense. Seven arranged free draws introduce fleet, group, location, enhancement, contingency, conflict and aftermath once each. No card instances are added after setup. Ordinary matches shuffle.

The sequence sponsors the agenda on turn 1 and Picket Fleet for 3 on turn 2. Builds reach rating 6 on turns 3–4. Recruitment costs 4 on turn 5; promotion costs 5 on turn 6. Turns 7–8 demonstrate two builds per turn, reaching 10. Affirmation of Power then demonstrates a reward beyond the building ceiling. Reaching ten is strategic guidance, not a restriction on earlier conflicts.

Continue acknowledges reading only. Players perform card actions, sponsor choices, passes and declines through normal controls. The server projects and validates the current teaching choice. Costs, rotations and damage execute through `Engine.apply`. The Narn opponent draws an arranged Aide, sponsors it in the second conflict and commits it to opposition.

New matches use curriculum 4. The saved stage, revision, acknowledged lessons, attack history and deck order allow reconnecting at the same step. Curriculum 3 saves finish after the extra draw. Curriculum 2 saves keep their one-point conflict reward and closing readings. Earlier saves keep all 19 opening positions.

The game menu distinguishes **Leave table · resume later** from **Concede game · take a loss**. Concession immediately finishes a solo game, including during tutorial or mandatory choices. Empty-deck rules protect the ambassador, require another Inner Circle discard and cause a loss if none is eligible; discards never automatically reshuffle.

## Sources and verification

Teaching summaries retain the published-original rules profile: project specification opening/economy/victory sections, `packages/rules-original/src/clarifications.ts` C03–C04, C08, C13, C17 and C26, and local R1 `rule_books/1. B5r13.md` (10 March 2000), pp. 4–8, 10–22. Effective card definitions govern examples. This update introduces no rules-policy override. Recent display and multiplayer behavior is documented in `live-card-text-and-damage.md`, `card-protection-and-preview-status.md` and `faction-aware-multiplayer.md`.

Server checks follow the complete sequence through the rules engine. They verify all ten card types, the two builders, the ten-point margin, the aftermath attachment, both free draws and the contested conflict. Combat checks cover the legal attack, both damage readouts, the change in opposition and resuming during post-attack inspection. Client checks cover lesson revisions, pending submissions, topic navigation, compact readings and touch-control sizes.
