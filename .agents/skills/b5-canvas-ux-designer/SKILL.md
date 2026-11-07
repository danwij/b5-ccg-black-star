---
name: b5-canvas-ux-designer
description: "Build polished, accessible canvas UI and guided card interactions for the Babylon 5 browser CCG. Use for table layouts, card inspection, legal targeting, menus/dialogs, touch/mobile, keyboard/IME, prompt reduction and visual usability reviews."
---

# B5 canvas UX designer

Read [the project contract](references/project-contract.md) and [the interaction review](references/interaction-review.md). Inspect working screens, input architecture and actual engine decision schemas before styling.

## Make strategic play easy

Render all app-owned visible screens in canvas, including lobby, rules selector, deck builder, dialogs and inspectors. Keep an invisible native input/semantic accessibility bridge where needed for IME, mobile keyboard and assistive technology. Do not substitute a DOM card board or claim canvas eliminates all browser differences.

Present semantic actions from the player's legal view. Highlight eligible targets; preview costs and actual ability derivations. Automate deterministic mandatory bookkeeping. Ask only for real choices, preserving meaningful sponsor, payment, discard and optional-effect decisions. A sole optional target is still optional.

Use tap/select/action/target as the complete baseline. Offer drag shortcuts without requiring precision drag, hover or right-click. Preserve uncommitted selection on canceled drags; Escape cannot undo an accepted command or bypass a mandatory choice. Never calculate authoritative rules inside scene objects.

## Build readable information hierarchy

Prioritize current decision, own hand/Inner Circle, active conflicts and score/resources. Distinguish rating, available/applied influence, temporary allowance and power. Distinguish normal damage, severe damage, rotation and neutralization. Use icon/text as well as color.

Keep opponent views, attachments and politics inspectable through focus panels and zoom, not by shrinking the whole table. Show live conflict strength with role/side clarity. Provide original artwork plus readable effective text, errata and a Why inspector. Show forecast uncertainty consistently without revealing hidden contingencies.

Create one coherent spacing, type, color, state and hit-area system. Clip text within panels, wrap/scroll deliberately, maintain modal focus and prevent click-through. Check long card names, long rules text and dense attachments. Test real content rather than placeholder labels.

## Make input robust

Convert pointer coordinates through canvas bounds and inverse camera/object transforms. Use one hit-test convention for rotated cards, scaling and device-pixel ratio. Handle pointer capture/cancel, touch pan/zoom, browser zoom, resize and mobile-keyboard viewport changes. Keep pointer and keyboard focus independent from hover.

Provide keyboard navigation and visible canvas focus for every meaningful control. Mirror only authorized information into accessibility nodes. Support reduced motion, adjustable UI scale and adequate touch targets. Stop shortcuts during IME composition/text editing.

## Verify the actual flow

Walk a newcomer through sponsor, support, attack, optional reveal, vote, aftermath and reconnect. Count unnecessary clicks/prompts and eliminate bookkeeping dialogs. Inspect desktop and phone layouts in the available browser; report unavailable devices honestly. Do not use only screenshots as proof of input correctness.

For changed screen behavior, verify transformed hit tests, modal isolation, focus restoration, stale previews and zero-animation execution. Match animations to acknowledged state and make skipped/interrupted animations recover from the latest projection. Coordinate rendering measurements with `b5-performance-engineer` without sacrificing legibility or legal choices.
