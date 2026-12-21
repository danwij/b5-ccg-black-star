import {deckPrioritySources} from "./deck-priority-bindings";
import { bindPrintedEventCost } from "@b5/card-behaviors";
import type { AbilityName, CardDefinition, CardType, CoverageState, IdentityClass, MarkName } from "@b5/rules-api";
import type { OwnerCardFace } from "./card-face";
import {normalizedCharacterRoles} from "@b5/rules-api";
import { ERRATA_OVERLAYS } from "./errata-overlays";
import { buildTriageReport, type EnableWave, type TriageEntry } from "./mechanism-triage";
import { PUBLISHED_SEED } from "./published-seed";

/**
 * Decision IDs that no longer block heuristic enablement after Workstream B.
 * D01 (staged modifiers) and D05 (distinct elimination paths) are resolved;
 * Major Agenda / card-specific Major Victory text still needs full behaviors.
 */
const RESOLVED_NONBLOCKING = new Set(["D01", "D02", "D05", "D06", "D07"]);

function blockingGates(entry: TriageEntry, _rulesText: string): string[] {
  return entry.decisionGates.filter((gate) => !RESOLVED_NONBLOCKING.has(gate));
}

const RULESET = "published-original-v1";

const TYPE_MAP: Record<string, CardType> = {
  Character: "character",
  Group: "group",
  Fleet: "fleet",
  Location: "location",
  Enhancement: "enhancement",
  Event: "event",
  Conflict: "conflict",
  Aftermath: "aftermath",
  Contingency: "contingency",
  Agenda: "agenda",
};

/** Waves that may become enabled when triage coverage is `covered`. */
const ENABLEABLE_WAVES: ReadonlySet<EnableWave> = new Set([
  "vanilla",
  "simple-events",
  "conflict-aftermath",
  "activated",
  "politics",
  "replace-attach",
]);

function identityClassFrom(text: string, primaryType: CardType): IdentityClass {
  // "Unique if won" is not Unique-on-entry (We Say It's Over); conflict.uniqueIfWon handles it.
  if (/\bunique if won\b/i.test(text)) {
    /* fall through */
  } else if (/\bunique\b/i.test(text)) {
    return "unique";
  }
  if (/\bmultiple\b/i.test(text)) return "multiple";
  if (/\blimited\b/i.test(text)) return "limited";
  if (
    primaryType === "character" ||
    primaryType === "fleet" ||
    primaryType === "location" ||
    primaryType === "group"
  ) {
    return "limited";
  }
  return "multiple";
}

function mapBehaviorId(proposed: string | null, printedCost: number | null): string | undefined {
  if (!proposed) return undefined;
  // Amount ids (event.gain-3, etc.) are registered in @b5/card-behaviors; aliases resolve in getBehavior.
  return bindPrintedEventCost(proposed, printedCost);
}

function blockedReason(entry: TriageEntry, rulesText: string): string {
  // Only unresolved gates appear as "pending" — D02/D06/D07 are resolved and non-blocking.
  const pending = blockingGates(entry, rulesText);
  if (pending.length) {
    return `Blocked pending ${pending.join("/")} (${entry.notes})`;
  }
  if (entry.primitiveCoverage === "needs-new-primitive") {
    return `Blocked: needs engine primitive for buckets [${entry.buckets.join(", ")}]`;
  }
  return `Blocked: ${entry.notes} buckets=[${entry.buckets.join(", ")}] wave=${entry.suggestedWave}`;
}

/** R1 p. 23 Personalities: separate cards of one person that different players can bring into play. */
const SHARED_PERSONALITIES: Readonly<Record<number, string>> = {
  826: "personality.refa", 827: "personality.refa",
  1692: "personality.clark", 1693: "personality.clark",
  127: "personality.bester", 128: "personality.bester",
  419: "personality.dureena-nafeel", 420: "personality.dureena-nafeel",
  571: "personality.galen", 572: "personality.galen",
  733: "personality.john-matheson", 734: "personality.john-matheson",
  882: "personality.matthew-gideon", 883: "personality.matthew-gideon",
  438: "personality.elizabeth-lochley", 439: "personality.elizabeth-lochley",
  1447: "personality.talia-winters", 1448: "personality.talia-winters",
};

function toDefinition(face: OwnerCardFace, entry: TriageEntry): CardDefinition {
  const primaryType = TYPE_MAP[face.primaryType] ?? "event";
  const nafarPersonality=([959,960].includes(Number(face.printingId)) && face.name==="Na'Far") ||
    (face.id==="owner:287" && face.name==="Councilor Na'Far" && face.rulesText.startsWith("Replace Na'Far if he is your ambassador"));

  const mappedBehavior = mapBehaviorId(entry.proposedBehaviorId, face.printedCost);
  const gates = blockingGates(entry, face.rulesText);
  const hasMapped = Boolean(mappedBehavior);
  const covered = entry.primitiveCoverage === "covered" || hasMapped;
  const waveOk =
    ENABLEABLE_WAVES.has(entry.suggestedWave) ||
    (hasMapped &&
      (entry.suggestedWave === "blocked" ||
        entry.suggestedWave === "reversal-uncommon" ||
        entry.suggestedWave === "replace-attach"));
  const canEnable =
    (primaryType !== "aftermath" || hasMapped) &&
    gates.length === 0 &&
    covered &&
    waveOk &&
    (hasMapped ||
      entry.suggestedWave === "vanilla" ||
      (entry.buckets.includes("identity-only") && primaryType !== "event"));

  // Overlay-linked seed cards stay represented by published.*; owner face is browse mirror only.
  const coverage: CoverageState = entry.overlayLinked ? "normalized" : canEnable ? "enabled" : "blocked";
  const behaviorId = coverage === "enabled" ? mappedBehavior : undefined;
  const text = face.rulesText.trim() || face.boldText.trim() || face.name;
  const note =
    coverage === "enabled" && [936,1148].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; owner-approved structured agreement subset, public accepted terms/private drafts, confirmed-breach exit and shared once-per-deal/player penalty; docs/monitored-deal-policy.md and docs/monitored-deal-native-validation.md; R1/R2 plus explicit owner policy owner-2026-11-18-v1; native/restart fixtures, actual sampled peers and five-layer matrix.` :
    [75, 1053, 1733, 691, 1570, 233, 547, 558, 1313, 1316, 1157, 1418, 1446, 1501, 1458, 10, 264, 1370, 819, 563].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/agendas-rounds-twenty.md; native/restart fixtures, actual sampled peers, all five matrix layers and same-engine recipient-view replay; R1, scoped published RE and dated R2.` :
    [975,844,506,299,653].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/recovery-and-faction-services-twenty.md; phase4-character-services-five.test.ts; R1/R2; native actions, targeting and five-layer matrix.` :
    [666,692,1392,183,1184].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/recovery-and-faction-services-twenty.md; phase4-recovery-faction-services-five.test.ts; R1/R2; native conflicts, choices and five-layer matrix.` :
    [1245,521,359,1221,1231].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/recovery-and-faction-services-twenty.md; phase4-resolution-services-five.test.ts; R1/R2; native effects and five-layer matrix.` :
    [958,163,491,1233,487].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/recovery-and-faction-services-twenty.md; phase4-finite-services-five.test.ts; R1/R2; native services and five-layer matrix.` :
    [576,1510,1678,1046,1638].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/permissions-and-reactions-twenty.md; phase4-mage-enhancements-five.test.ts; native enhancement sponsorship, recovery, healing, promotion and votes; five-layer matrix; R1/R2.` :
    [78,849,1352,339,1183].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/permissions-and-reactions-twenty.md; phase4-combat-permissions-five.test.ts; native attacks, leadership choices, sustained actions and replacement; five-layer matrix; R1/R2.` :
    [726,144,305,1374,398].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/permissions-and-reactions-twenty.md; phase4-permission-actions-five.test.ts; native action costs, choices, rotation and participation receipts; five-layer matrix; R1/R2.` :
    [182,476,1013,716,1099].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/permissions-and-reactions-twenty.md; phase4-council-policies-five.test.ts; native initiation, political targets, partner and vote continuations, persistent species entry restrictions; five-layer matrix; R1/R2.` :
    [1038,1040,875,1338,668].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflicts-and-character-policies-twenty.md; phase4-fleet-policies-five.test.ts; native declarations, sponsorship, conflict income and leader thresholds; five-layer matrix; R1 and R2 Mass Drivers.` :
    [737,743,749,1448,1691].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflicts-and-character-policies-twenty.md; phase4-character-policies-five.test.ts; native entry, participation, attack, costs and auras; five-layer matrix; R1 and R2 Talia/William.` :
    [105,589,893,289,1297].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflicts-and-character-policies-twenty.md; phase4-cosmic-conflicts-five.test.ts; native initiation, scoring, conversion and surrender; five-layer matrix; R1 and R2:p56:e3.` :
    [434,705,481,678,794].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflicts-and-character-policies-twenty.md; phase4-multilateral-five.test.ts; native declaration, support and scoring; five-layer matrix; R1 resolution; R2:p36:e4,p52:e8,p55:e1,p62:e12,p63:e1-e4.` :
    [382,439,810,811,1708].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/action-and-attachment-twenty.md; phase4-successors-five.test.ts; native replacement, sponsorship, bidding, attack and draw; five-layer matrix; R1 and R2:p32:e4,p124:e2.` :
    [689,757,860,1126,1180].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/action-and-attachment-twenty.md; phase4-attachment-policies-five.test.ts; native sponsorship, actions and five-layer matrix; R1 enhancements and victory; R2:p59:e2-e6,p68:e10,p91:e3.` :
    [632,1015,1033,1246,1563].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/action-and-attachment-twenty.md; phase4-recovery-events-five.test.ts; native costs, choices and five-layer matrix; R1 entry, marks, readying and leadership; R2:p100:e6.` :
    [168,655,1196,776,648].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/action-and-attachment-twenty.md; phase4-tactical-events-five.test.ts; native command choices and five-layer matrix; R1 attacks and damage; R2:p52:e2,p60:e4,p63:e1,p96:e6.` :
    [142,788,1215,1274,1575].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/aftermath-response-five.md; phase4-aftermath-response-five.test.ts; five-layer matrix; R1 Aftermaths, damage and draw; R2:p13:e5,p91:e2.` :
    [268,495,1082,1213,1222].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/faction-conversion-five.md; phase4-faction-conversion-five.test.ts; five-layer matrix; R1 Resolution, Aftermaths and temporary influence; R2:p23:e5, R2:p97:e13.` :
    [317,393,1314,1321,1561].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/targeted-conflicts-five.md; phase4-targeted-conflicts-five.test.ts; five-layer matrix; R1 Resolution, Marks, Purge and Damage; R2:p56:e3.` :
    [222,616,891,536,531].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/agenda-policy-five.md; phase4-agenda-policy-five.test.ts; five-layer matrix; R2:p5:e6,p17:e8-e9,p43:e6,e9-e10,p48:e12-e13,p69:e1; R1 agendas, costs and victory.` :
    [185,497,540,1645,1639].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/participation-growth-five.md; phase4-participation-growth-five.test.ts; five-layer matrix; R2:p15:e8,p41:e1-e7,p134:e6-e9; R1 war and upkeep.` :
    [697,699,721,1024,1115].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/faction-pressure-five.md; phase4-faction-pressure-five.test.ts; five-layer matrix; R1 draw, triggered effects, sponsorship and politics; R2:p19:e7,p53:e12,p54:e6-e7,p84:e4,p90:e2.` :
    [586,759,1063,1091,1711].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/ability-services-five.md; phase4-ability-services-five.test.ts; five-layer matrix; R1 actions, search, sustain, modifiers and sponsorship; R2:p46:e6-e7,p59:e1.` :
    [66,744,880,1026,1416].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/specialist-characters-five.md; phase4-specialist-characters-five.test.ts; five-layer matrix; R1 actions, damage, marks, Ready and source lifetimes; R2:p58:e7-e8,p115:e8-e11,p78:e6,p53:e4,p23:e11.` :
    [191,541,961,1471,1683].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/ranked-conflicts-five.md; phase4-ranked-conflicts-five.test.ts; five-layer matrix; R1 multi-side resolution, temporary influence, Supporting Characters and normal damage; R2:p121:e1,p138:e10.` :
    [136,290,696,1633].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/faction-sponsorship-discounts-four.md; phase4-sponsorship-discounts.test.ts; sponsorship-discount-choice.test.ts; five-layer matrix; R1 costs, unrest, participation and marks.` :
    [327,482,1006,1103,1395].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/inspection-conflicts-five.md; phase4-inspection-conflicts.test.ts; inspection-conflict-choice.test.ts; five-layer matrix; R1 conflict resolution, hidden agendas and contingencies; R2:p40:e1,p89:e2,p113:e12,p114:e1.` :
    [520,1291,1529].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/united-fleets-three.md; phase4-united-fleets.test.ts; united-fleet-choice.test.ts; five-layer matrix; R1 sponsorship/leadership/attacks; R2:p29:e11,p42:e6-e7,p43:e12,p103:e6-e8,p119:e7,p124:e7-e9,p129:e11.` :
    [6,7,8].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/crusade-variants-three.md; phase4-crusade-variants.test.ts; crusade-variants-choice.test.ts; five-layer matrix; D04; spec §9.7; C39/C45.` :
    [613,758,807,1269,1481].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/requested-conflicts-and-agendas-five.md; phase4-requested-five.test.ts; five-layer matrix; R1 participation, hidden search, faction/species ambassadors; R2:p121:e4-e5,p64:e11,p55:e3,p56:e2,p73:e10,p76:e5; owner Safety clarification 2026-11-02.` :
    [564,802,1133].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/replacement-services-three.md; phase4-replacement-services.test.ts; five-layer matrix; R1 replacement/action/cost; R2:p92:e4-e12,p50:e11,p99:e1/e9.` :
    [447,448,449].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/emperor-mollari-three.md; phase4-emperor-mollari.test.ts; five-layer matrix; R1 replacement/costs/victory; R2:p36:e9-e11.` :
    Number(face.printingId)===280 ? `Enabled published-original-v1: ${mappedBehavior}; docs/coordinated-fire.md; phase4-coordinated-fire.test.ts; coordinated-fire-choice.test.ts; five-layer matrix; R1 attack/participation/damage; C16/C17/C18/C24/C32; owner first-strike rulings 2026-10-31 and 2026-11-01; native attack histories, protection and reversal policies.` :
    [406,864,1445,1508,1702].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/drakh-completion-five.md; phase4-drakh-completion-five.test.ts; five-layer matrix; R1 Drakh, attacks, participation, role/sustain; C16/C17; R2:p34:e2/e5,p44:e5,p117:e7-e12,p118:e1-e3,p123:e10,p139:e13.` :
    [54,125,445,587,1149].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/psi-corps-completion-five.md; phase4-psi-corps-completion-five.test.ts; five-layer matrix; R1 sustain, replacement, damage; C48; R2:p6:e9,p12:e4-e8,p14:e10,p93:e12,p94:e10,p125:e7.` :
    Number(face.printingId)===1253 ? `Enabled published-original-v1: ${mappedBehavior}; docs/rise-of-the-republic.md; phase4-rise-republic.test.ts; R1 actions/tensions; owner clarification: rotate ready characters totaling at least 15 current Diplomacy.` : [1386,312,1007,1480,1534].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/centauri-corps-five.md; phase4-centauri-corps-five.test.ts; five-layer card matrix; R1 locations, marks, sponsorship, replacement and conflict outcomes; R2:p80:e8,p118:e5,p121:e6,p125:e2-e6.` :
    [161,267,1654,962,609].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/war-deck-completion-five.md; phase4-war-deck-completion-five.test.ts; five-layer card matrix; R1 sponsorship, identity, participation and war; R2:p14:e1-e3,p22:e6-e12,p23:e1-e4,p48:e9-e10,p77:e1-e2,p135:e11-e12,p136:e1-e5.` :
    [287,1613,557,1077,1550].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/near-ready-decks-five.md; phase4-near-ready-decks-five.test.ts; near-ready-decks-five-choice.test.ts; five-layer card matrix; R1 species, tensions, aftermaths and war; R2:p26:e2-e8,p45:e4-e7,p87:e9-e10,p126:e7-e9,p131:e8-e9.` :
    Number(face.printingId) === 1692 ? `Enabled published-original-v1: ${mappedBehavior}; docs/clark-home-ambassador.md; clark-home.test.ts; five-layer card matrix; R1 Home Factions; R2:p139:e8.` :
    [64,735,1088,1473,1553].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/human-completion-five.md; phase4-human-completion-five.test.ts; human-completion-five-choice.test.ts; R1 States, marks, attacks and resolution; R2:p7:e2-e5,p57:e11-e12,p58:e1-e4,p126:e10.` :
    [3,551,387,515,463].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/lasting-outcomes-five.md; phase4-lasting-outcomes-five.test.ts; lasting-outcomes-five-choice.test.ts; R1 conflict resolution/conversion/economy; R2:p3:e4.` :
    [897,1518,1635,377,1468].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/play-controls-five.md; phase4-play-controls-five.test.ts; play-controls-five-choice.test.ts; R1 costs/blanking/aftermaths; R2:p89:e5,p108:e1.` :
    [535,800,658,682,760].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/entry-economy-ten.md; phase4-entry-economy-five.test.ts; native choices and five-layer matrix; R1 entry/cost/reversal; R2:p43:e8,p53:e1,p53:e2,p53:e3,p64:e5,p64:e6,p64:e7.` :
    [345,347,234,565,84].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/entry-economy-ten.md; phase4-transformation-five.test.ts; five-layer matrix; R1 setup, actions, replacement and aftermaths; R2:p19:e2,p30:e3,p46:e9,p46:e10,p81:e12.` :
    [189,599,870,606,1174].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/four-groups-twenty.md; phase4-conference-five.test.ts; five-layer matrix; R1 conflict/entry/war, R2:p15:e12,p47:e10.` :
    [1209,277,352,1590,809].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/four-groups-twenty.md; phase4-assembly-five.test.ts; five-layer matrix; R1 actions, requirements, identity and removal; R2:p18:e9,p76:e3,p129:e6.` :
    [630,676,1574,1102,592].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/political-search-ten.md; phase4-search-five.test.ts; five-layer matrix; R1 searches, sponsorship, marks and ready; R2:p49:e8-e10,p66:e5.` :
    [48,357,462,1139,1547].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/political-search-ten.md; phase4-civic-five.test.ts; five-layer matrix; R1 resolution, loyalty, states and civil war; R2:p6:e2-e3,p38:e10-e11.` :
    [205,395,1069,341,507].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/influence-settlements-five.md; phase4-influence-settlements-five.test.ts; five-layer matrix; R1 influence, resolution, marks; R2:p87:e5,p126:e1.` :
    [645,1079,1155,1466,1523].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/target-conversion-five.md; phase4-target-conversion-five.test.ts; target-conversion-five-choice.test.ts; five-layer card matrix; R1 conversion/abilities/sponsorship/removal; R2:p23:e6,p31:e8,p50:e12-e13,p75:e11,p124:e5.` :
    [300,553,1616,787,485].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/resolution-policy-five.md; phase4-resolution-policy-five.test.ts; resolution-policy-five-choice.test.ts; five-layer card matrix; R1 aftermaths, source entries, costs and removal; R2:p45:e2,p132:e10,p40:e3-e4.` :
    [1200,1201,1717,1186,1584].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/enhancement-policy-five.md; phase4-enhancement-policy-five.test.ts; enhancement-policy-five-choice.test.ts; R1 temporary influence/current abilities/marks; R2:p15:e9,p51:e6,p97:e4-e5.` :
    [455,456,940,1271,1331].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/elder-sponsorship-five.md; phase4-elder-sponsorship-five.test.ts; elder-sponsorship-five-choice.test.ts; R1 costs/replacement/Ranger One; R2:p38:e3-e7,p75:e1-e3,p96:e7/e10-e11,p107:e6-e7,p108:e1.` :
    [725,863,1320,1349,1591].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/negation-windows-five.md; phase4-negation-windows-five.test.ts; negation-windows-five-choice.test.ts; R1 events/Contingencies/Negate/Irrevocable; C28; R2:p55:e10,p57:e4-e7,p82:e7.` :
    [486,600,918,1378,1601].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflict-entry-five.md; phase4-conflict-entry-five.test.ts; conflict-entry-five-choice.test.ts; R1 attacks/participation/war/Resolution; C19/C24/C49; R2:p87:e1 participant-vs-applied strength.` :
    [49,50,480,644,1054].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/paid-expeditions-five.md; phase4-paid-expeditions-five.test.ts; paid-expeditions-five-choice.test.ts; R1 influence, printed abilities, marks, damage and reversal; R2:p6:e4-e5,p39:e10-e13.` :
    [1484,1721,1726,1727,1729].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/zathras-family-five.md; phase4-zathras-family-five.test.ts; zathras-family-five-choice.test.ts; R1 marks/replacement/actions/influence; R2:p140:e8-e12,p141:e1-e2.` :
    [505,1070,1089,1101,1490].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/host-tools-five.md; phase4-host-tools-five.test.ts; host-tools-five-choice.test.ts; C13/C15/C49; R2:p41:e13,p42:e1,p87:e7,p88:e1,p124:e2.` :
    [371,518,1173,1281,1672].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/damage-contingencies-five.md; phase4-damage-contingencies-five.test.ts; damage-contingencies-five-choice.test.ts; R1 damage/Contingencies; D01/C13/C28; R2:p95:e5.` :
    [143,383,1182,1193,1265].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflict-verdicts-five.md; phase4-conflict-verdicts-five.test.ts; conflict-verdicts-five-choice.test.ts; R1 conflicts/base abilities; D01/C13/C15; R2:p2:e10,p8:e1,p96:e5,p101:e8,p102:e7,p137:e9.` :
    [282,370,777,1376,1560].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/resolution-reactions-five.md; phase4-resolution-reactions-five.test.ts; resolution-reactions-five-choice.test.ts; R1 Contingencies/starting hand/Resolution; C13/C28; R2:p60:e5,p127:e1.` :
    [155,158,501,639,1398].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/contingency-windows-five.md; phase4-contingency-windows-five.test.ts; contingency-windows-five-choice.test.ts; R1 Contingencies/Resolution; C13/C28; R2:p13:e9,p41:e9,p50:e6-e7,p95:e3,p114:e6.` :
    [65,304,1028,1411,1582].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/applied-strength-five.md; phase4-applied-strength-five.test.ts; applied-strength-five-choice.test.ts; R1 participation/resolution/triggered effects; D01/C13/C15; R2:p114:e10-e11.` :
    [57,762,771,801,1567].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/character-affinities-five.md; phase4-character-affinities-five.test.ts; character-affinities-five-choice.test.ts; R1 loyalty, sponsorship, marks, damage and participation; D01/C15; R2:p6:e12.` :
    [378,1496,608,1300,509].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/mark-and-rival-five.md; phase4-mark-and-rival-five.test.ts; mark-and-rival-five-choice.test.ts; R1 agendas, marks, influence, participation and war; R2:p48:e4-e8,p75:e4,p104:e12,p107:e12.` :
    [432,1019,1558,1322,1542].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/peace-and-order-five.md; phase4-peace-and-order-five.test.ts; peace-and-order-five-choice.test.ts; R1 agendas, marks, participation and victory; R2:p28:e13,p69:e9,p83:e10,p106:e4.` :
    [291,338,1479,1502,1665].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/home-council-five.md; phase4-home-council-five.test.ts; home-council-five-choice.test.ts; R1 Home Factions/Voting pp28-29; R2:p26:e11,p29:e6-e9,p121:e3,p123:e3,p136:e9.` :
    [435,560,892,1345,1503].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/recovery-constraints-five.md; phase4-recovery-constraints-five.test.ts; recovery-constraints-five-choice.test.ts; R1 costs, healing, Ready and participation; R2:p71:e12/e13,p123:e4.` :
    [115,252,1075,1118,1315].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/table-politics-five.md; phase4-table-politics-five.test.ts; table-politics-five-choice.test.ts; R1 conflicts, global cards, directed tensions and Draw; R2:p20:e2,p47:e5/e6,p50:e6,p90:e9.` :
    [152,524,624,781,995].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/medical-services-five.md; phase4-medical-services-five.test.ts; medical-services-five-choice.test.ts; R1 healing, repair, damage and base abilities; R2:p79:e7/e8,p13:e10,p80:e6,p82:e8.` :
    [621,872,1057,1187,1229].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/casualty-aftermaths-five.md; phase4-casualty-aftermaths-five.test.ts; casualty-aftermaths-five-choice.test.ts; R1 aftermaths, marks, damage and ambassadors; R2:p70:e1,p7:e11,p96:e1/e2.` :
    [477,1081,1419,1422,1521].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/casualty-interventions-five.md; phase4-casualty-interventions-five.test.ts; casualty-interventions-five-choice.test.ts; R1 damage, healing, Participants and printed-effect reversal; R2:p39:e8/e12,p82:e8,p115:e12/e13.` :
    [236,685,1061,1270,1619].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/discard-destinations-five.md; phase4-discard-destinations-five.test.ts; discard-destinations-five-choice.test.ts; R1 triggered effects, owner and Limited/Multiple; R2:p2:e3,p19:e5/e6,p86:e9/e11,p102:e9,p121:e12,p122:e2/e3.` :
    [87,188,548,1566,1657].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/political-interventions-five.md; phase4-political-interventions-five.test.ts; political-interventions-five-choice.test.ts; R1 war, states, Ready, sustain and Babylon 5 votes; R2:p4:e5,p15:e11,p32:e5,p35:e1,p45:e1,p56:e6,p56:e9,p82:e8,p135:e9.` :
    [210,979,1078,1323,1656].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/war-diplomacy-five.md; phase4-war-diplomacy-five.test.ts; war-diplomacy-five-choice.test.ts; R1 states, war, Civil War, aftermath and C49; R2:p77:e11.` :
    [79,146,284,588,1433].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/selective-conflicts-five.md; phase4-selective-conflicts-five.test.ts; selective-conflicts-five-choice.test.ts; R1 conflict targets, current participation abilities, marks, directed tensions and ordered discard; reviewed C16,C17,C19,C49.` :
    [663,996,1176,1041,1254].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflict-benefit-choices-five.md; phase4-conflict-benefit-choices-five.test.ts; conflict-benefit-choices-five-choice.test.ts; R1 aftermath, influence transfers, won war and neutralization; R2:p95:e6-e9,p101:e3-e4.` :
    [32,489,554,1027,1700].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/participation-controls-five.md; phase4-participation-controls-five.test.ts; participation-controls-five-choice.test.ts; R1 participants, current ability, attack roles and uncontested conflicts; C16,C17,C18,C48; R2:p45:e3,p76:e6,p82:e8.` :
    [31,710,1164,1195,1436].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/combat-consequences-five.md; phase4-combat-consequences-five.test.ts; combat-consequences-five-choice.test.ts; R1 base ability, attacks, Lost/Participant aftermaths and politics; C12,C30,C50; R2:p28:e10,p30:e10,p82:e1-e8,p136:e6.` :
    [111,266,466,865,1403].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/fleet-opportunities-five.md; phase4-fleet-opportunities-five.test.ts; fleet-opportunities-five-choice.test.ts; R1 attack, aftermath, promotion, damage and action windows; C12,C50,C48; R2:p15:e9,p68:e11-e12,p101:e13.` :
    [47,292,358,641,1325].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/persistent-fleet-five.md; phase4-persistent-fleet-five.test.ts; persistent-fleet-five-choice.test.ts; R1 conflict rewards, attachments, search, marks and action duration; C48; R2:p15:e9,p26:e12,p101:e13,p136:e12.` :
    [121,134,285,895,1449].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/homeworld-services-five.md; phase4-homeworld-services-five.test.ts; homeworld-services-five-choice.test.ts; R1 replacement/Homeworlds/Used As/damage; R2:p12:e1,p25:e12,p51:e3-e6,p63:e8-e10,p76:e1,p98:e11,p99:e1,p118:e8-e10.` :
    [674,703,939,1504,1564].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/event-interventions-five.md; phase4-event-interventions-five.test.ts; event-interventions-five-choice.test.ts; R1 targeting/costs/protected ambassadors/influence; R2:p52:e7,p54:e12-e13.` :
    [611,1135,1243,1302,1524].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/corporate-services-five.md; phase4-corporate-services-five.test.ts; corporate-services-five-choice.test.ts; R1 sponsor/ready/costs/Pass/marks; R2:p35:e9 (damage removal is not repair).` :
    [95,1002,1482,1631,1653].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflict-allegiance-five.md; phase4-conflict-allegiance-five.test.ts; R1 influence, enhancements, marks and conflicts; R2:p121:e7.` :
    [881,1004,1166,1520,1650].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/aftermath-control-five.md; phase4-aftermath-control-five.test.ts; R1 aftermaths, participation, marks and Ready; R2:p71:e6,p80:e7.` :
    [171,522,1117,1696,1718].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/racial-event-five.md; phase4-racial-event-five.test.ts; R1 costs, marks and event duration; R2:p14:e6,p90:e5-e8,p93:e11.` :
    [956,1045,1131,1167,1358].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflict-boundaries-five.md; phase4-conflict-boundaries-five.test.ts; R1 conflicts and C49; R2:p76:e8-e9,p85:e5,p91:e11,p92:e1-e2,p109:e12-e13.` :
    [60,756,797,1017,1020].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/participation-policy-five.md; phase4-participation-policy-five.test.ts; R1 participation, damage and leadership; R2:p58:e12,p63:e8-e11,p64:e1-e2.` :
    face.id === "owner:745" ? `Enabled published-original-v1: ${mappedBehavior}; owner text correction 2026-10-31; R1 pp7-8 tensions and attacks; R2:p58:e9; phase4-kalain.test.ts; docs/two-war-deck-source-review.md.` :
    [388,1329,1373,1393,1454].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/mark-pressure-five.md; phase4-mark-pressure-five.test.ts; R1 marks, Ready, Free and promotion; R2:p113:e11.` :
    [15,20,369,954,1106].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/council-five.md; phase4-council-five.test.ts; R1 votes, influence and conquest; R2:p76:e6-e7.` :
    [286,1252,1324,1348,1355].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/drakh-search-five.md; phase4-drakh-search-five.test.ts; R1 search, Drakh sponsorship and leadership; R2:p15:e9,p109:e9,p110:e1-e2.` :
    [389,808,812,944,945].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/faction-services-five.md; phase4-faction-services-five.test.ts; R1 sponsorship, healing, conflict strength and searches.` :
    [733,734,755,882,883].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/command-support-five.md; phase4-command-support-five.test.ts; command-support-five-choice.test.ts; R1 abilities, damage, sustain, leadership, sponsorship and assistants; R2:p3:e10.` :
    [186,417,790,1628,1644].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/rotation-reactions-five.md; phase4-rotation-reactions-five.test.ts; R1 actions, readying, participation and discard; R2:p15:e10,p35:e2-e3,p62:e4,p133:e9.` :
    [1333,1334,1335,1632,1642].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/elder-fleets-five.md; phase4-elder-fleets-five.test.ts; R1 race, sponsorship, sustain and damage; R2 Shadow Ship p107, Vorlon Cruiser p133-p134, Vorlon Strike Fleet p135.` :
    [601,1001,1058,1536,1603].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conditional-locks-five.md; phase4-conditional-locks-five.test.ts; conditional-locks-five-choice.test.ts; R1 sponsorship, readying, agenda and traits; R2:p48:e1,p86:e8,p125:e7,p130:e8-e9.` :
    [74,97,145,181,272].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/elder-aftermath-five.md; phase4-elder-aftermath-five.test.ts; elder-aftermath-five-choice.test.ts; R1 Aftermath/Marks; R2:p24:e7.` :
    [793,824,842,919,920].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/search-services-five.md; phase4-search-services-five.test.ts; search-services-five-choice.test.ts; R1 searches, costs, entry; R2:p67:e1-e2,p74:e3,p90:e7.` :
    [132,239,911,950,1599].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/combat-auras-five.md; phase4-combat-auras-five.test.ts; combat-auras-five-choice.test.ts; R1 participation, damage, modifiers; R2:p22:e10,p38:e2,p73:e12,p130:e5-e6.` :
    [90,116,1021,1307,1647].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/fleet-services-five.md; phase4-fleet-services-five.test.ts; fleet-services-five-choice.test.ts; R1 costs, repair, ready and actions; R2:p19:e7,p26:e11,p121:e3,p123:e3,p136:e9.` :
    [373,374,375,376,1234].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/pricing-five.md; phase4-pricing-five.test.ts; pricing-five-choice.test.ts; R1 sponsorship/promotion/costs; R2:p32:e2.` :
    [446,719,730,774,780].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/court-five.md; phase4-court-five.test.ts; court-five-choice.test.ts; R1 traits/costs/resistance; R2:p24:e6,p36:e12-e13,p60:e9.` :
    [978,1168,1175,1439,1535].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/host-ability-five.md; phase4-host-ability-five.test.ts; host-ability-five-choice.test.ts; R1 abilities/Ready/votes; R2:p56:e9,p17:e5,p99:e7,p108:e14,p131:e8.` :
    [211,720,851,1048,1359].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/council-host-five.md; phase4-council-host-five.test.ts; council-host-five-choice.test.ts; R1 vote/modifiers; R2:p17:e6,p56:e12-e13,p57:e1,p67:e10,p85:e6,p110:e3-e4.` :
    [334,411,429,440,670].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/draw-services-five.md; phase4-draw-services-five.test.ts; draw-services-five-choice.test.ts; R1 Draw/rotation/costs; R2:p34:e8,p36:e6,p113:e7; RE p1 published Elizabeth Trent correction.` :
    [276,351,454,539,1390].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/obligation-five.md; phase4-obligation-five.test.ts; obligation-five-choice.test.ts; R1 Won/Action/Draw/modifiers; R2:p113:e7.` :
    [385,983,1179,1238,1261].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/qualification-five.md; phase4-qualification-five.test.ts; qualification-five-choice.test.ts; R1 Teep/personality/Ready/blanking; R2:p32:e6,p95:e8-e9,p80:e7,p100:e4.` :
    [44,86,605,1248,1469].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conquest-five.md; phase4-conquest-five.test.ts; conquest-five-choice.test.ts; R1 conquest/contingencies/victory; R2:p100:e9-e10,p51:e6,p72:e3.` :
    [307,690,1218,1627,1634].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/persistent-enhancement-five.md; phase4-persistent-enhancement-five.test.ts; persistent-enhancement-five-choice.test.ts; R1 influence/aftermaths/war/Draw; R2:p53:e8,p3:e1,p123:e2,p134:e2-e4,p60:e6.` :
    coverage === "enabled"
      ? ([275,574,878,888,916,925,947,1005,1025,1330,1361,1412,1420,1434,1465,1533,1579,1595,1605,1688].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/costs-reactions-twenty.md; phase4-reactions-twenty/review, search-reactions, race-psi and mark-payment native/restart fixtures; five-layer matrix, actual sampled peers, source worksheets and recipient-view replay.` : [193,562,728,825,928].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/character-growth-five.md; phase4-character-growth-five.test.ts; character-growth-five-choice.test.ts; R1 replacement/modifiers/Ready/Resolution; R2:p46:e11,p57:e8-e9,p65:e6,e12,p74:e8,p99:e9.` : [556,1256,1453,1622,1668].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/aftermath-settlement-five.md; phase4-aftermath-settlement-five.test.ts; aftermath-settlement-five-choice.test.ts; R1 Legal Targets/aftermaths/marks; R2:p101:e6,p136:e11,p12:e12,p63:e8.` : [180,1214,1279,1336,1640].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/revival-five.md; phase4-revival-five.test.ts; revival-five-choice.test.ts; R1 damage/neutralization/turn ban; R2:p102:e11-e12,p134:e10,p83:e8,p82:e8.` : [1,72,425,991,1085].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/search-recovery-five.md; phase4-search-recovery-five.test.ts; search-recovery-five-choice.test.ts; R1 Aftermaths/Participant/Replace/search shuffle; R2:p87:e11-e12,p82:e4.` : [9,21,915,1509,1714].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflict-responses-five.md; phase4-conflict-responses-five.test.ts; conflict-responses-five-choice.test.ts; R1 Action/Resolution/Canceled/Negate; C13/C19/C49; R2:p140:e4.` : [38,218,368,433,1109].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/council-timing-five.md; phase4-council-timing-five.test.ts; phase4-council-timing-entry.test.ts; council-timing-five-choice.test.ts; R1 Votes/Contingency/Resolution; VOT01-03; R2:p36:e3,p56:e9,p85:e7.` : [559,1067,1074,1121,1192].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/resolution-contingencies-five.md; phase4-resolution-contingencies-five.test.ts; phase4-resolution-contingency-entry.test.ts; resolution-contingencies-five-choice.test.ts; R1 Contingency/Resolution; C28/C29; R2:p25:e4,e7,p45:e9-e13,p54:e4,p87:e8,p90:e4,p96:e4.` : [754,890,1042,1285,1295].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/additional-conflicts-five.md; phase4-additional-conflicts-five.test.ts; phase4-secret-strike.test.ts; phase4-additional-conflict-entry.test.ts; additional-conflicts-five-choice.test.ts; R1 Conflict/Action/Base Ability; R2:p2:e1,p32:e1,p70:e9,p71:e1,p88:e6,p103:e5,p104:e6-e8,p117:e10,p118:e2.` : [372,646,1107,1532,1549].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflict-control-five.md; phase4-conflict-control-effects.test.ts; phase4-conflict-control-five.test.ts; R1 Conflict/Resolution/Event/Reversal; R2:p31:e13,p32:e1,p104:e7,p117:e7.` : [400,401,887,1401,1551].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/shared-healing-five.md; phase4-shared-healing-five.test.ts; shared-healing-five-choice.test.ts; R1 Healing/Ready/Base ability/Aftermath/Marks; C20-C22/C38.` : [93,135,254,381,1354].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/passive-conversion-five.md; phase4-passive-conversion-five.test.ts; passive-conversion-five-choice.test.ts; R1 Resolution/Enhancement/Aftermath/Sponsoring/Neutral.` : [192,665,1136,1368,1667].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/persistent-conversion-five.md; phase4-persistent-conversion-five.test.ts; persistent-conversion-five-choice.test.ts; R1 Resolution/Enhancement/Aftermath/Damage/Healing; R2:p16:e2.` : [1725,1722,1723,1724,1728].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/zathras-five.md; phase4-zathras-five.test.ts; zathras-five-choice.test.ts; R1 p24 personalities and Owner glossary; R2:p140:e8-e9.` : [195,196,232,281,392].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/replacement-defense-five.md; phase4-defense-five.test.ts; defense-five-choice.test.ts; R1 replacement/purge/entry/resolution; R2:p25:e8-e9,p49:e6-e7.` : [1134,67,103,194,200].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/succession-five.md; phase4-succession-five.test.ts; succession-five-choice.test.ts; R1 replacement/assistant/costs; R2:p11:e1,p16:e3,e6-e9,p93:e1-e4,p139:e3.` : [223,955,1399,1435,1679].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/branching-inspection-five.md; phase4-branching-inspection-five.test.ts; phase4-public-type-reveal-foundation.test.ts; branching-inspection-five-choice.test.ts; R1 agendas/entry/printed cost/shuffle; R2:p138:e6; REV03.` : [450,796,1154,1557,1581].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/advanced-hidden-inspection-five.md; phase4-advanced-hidden-five.test.ts; phase4-contingency-teep-inspection-foundation.test.ts; advanced-hidden-five-choice.test.ts; R1 Base/Teep/ownership/costs/attacks; R2:p24:e5,p63:e5-e7,p123:e8,p126:e12,p128:e11; REV03.` : [1124,1464,1513,1587,1626].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/follow-inspection-five.md; phase4-follow-inspection-five.test.ts; follow-inspection-five-choice.test.ts; R1 Base ability, Assistants, Discards and conflict resolution; reviewed D01; R2:p133:e8.` : [220,636,693,823,1372].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/private-inspection-five.md; phase4-private-inspection-five.test.ts; private-inspection-five-choice.test.ts; R1 Deck/Owner/Discarding/Actions; R2:p17:e7,p53:e10,p83:e3,p126:e12.` : [1709,994,859,999,1371].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/nightwatch-batch.md; phase4-nightwatch-five.test.ts; phase4-acquired-traits-foundation.test.ts; nightwatch-five-choice.test.ts; R1 Boldface, loyalty and attacks; R2:p79:e11-e12,p80:e1-e3,p85:e10.` : [230,876,1388,1681,1686].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/mark-events-batch.md; phase4-mark-offers.test.ts; mark-event-choice.test.ts; R1 marks/Ready/Unrest; R2:p70:e4,p82:e6,p113:e4-e5,p138:e8,e13.` : [326,988,1223,1394,1507].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/draw-policy-batch.md; phase4-draw-policy.test.ts; phase4-draw-policy-foundation.test.ts; draw-policy-choice.test.ts; R1 Draw Round, Global, Limited, Psi, costs and loyalty; R2:p66:e12,p113:e7; REV03.` : [88,1432,1559,1583,1649].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/sponsor-source-batch.md; phase4-sponsor-source.test.ts; phase4-sponsor-source-foundation.test.ts; sponsor-source-choice.test.ts; R1 sponsorship, promotion, Ready, Teep, Irrevocable and Civil War; R2:p10:e3,p67:e3,p116:e7.` : [30,37,294,643,1311].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/sponsor-action-batch.md; phase4-sponsor-action.test.ts; sponsor-action-choice.test.ts; R1 sponsorship, promotion, Drakh events and rounding; R2:p30:e7,p105:e2-e4.` : [126,238,931,1123,1500].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/turn-event-policies-batch.md; phase4-turn-event-foundation.test.ts; phase4-turn-event-policies.test.ts; turn-event-choice.test.ts; R1 rotation, sponsor, attack, severe damage, costs and Double, etc.` : [148,494,1060,1161,1457].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/ability-rotation-batch.md; phase4-ability-rotation.test.ts; ability-rotation-choice.test.ts; R1 Teep/Mundane/Used As/rotation/costs; C03 and complete owner text.` : [1519,1104,1362,150,1617].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/contextual-strife-batch.md; phase4-contextual-strife.test.ts; contextual-strife-choice.test.ts; R1 marks, Lost aftermaths, participation and attack; R2:p47:e3,p59:e10,p124:e2-e4.` : [24,1113,1151,1152,1199].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/deck-hand-inspection-batch.md; phase4-abbut.test.ts; phase4-deck-hand-inspection.test.ts; deck-hand-inspection-choice.test.ts; R1 costs, information and C48; R2:p17:e3,p94:e4-e7,p96:e12-e13,p97:e1-e2.` : [598,631,694,1000,1267].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/group-activation-batch.md; phase4-group-activation.test.ts; group-activation-choice.test.ts; R1 costs, groups, effects; R2:p49:e11,p80:e4,p102:e5-e8.` : [549,835,935,1076,1694].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/conflict-policy-cards-batch.md; phase4-conflict-policy-cards.test.ts; conflict-policy-card-choice.test.ts; R1 participation, conflict outcome, Drakh and You/Your; R2:p74:e9 (2000-03-20).` : [45,259,948,1207,1210].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/future-economy-batch.md; phase4-future-economy.test.ts; future-economy-choice.test.ts; R1 temporary influence, Conflict and Draw rounds; original complete owner text.` : [16,42,62,63,114].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/babylon-outcome-batch.md; phase4-babylon-outcome-foundation.test.ts; phase4-babylon-outcome-support.test.ts; phase4-babylon-fighters.test.ts; phase4-alliance-of-races.test.ts; phase4-babylon-outcome-cards.test.ts; babylon-outcome-choice.test.ts; R1 Transfer, conflict sides and effects; R2:p7:e6 (2000-07-05); Interstellar Alliance original restriction text.` : [61,708,1516,1624,1685].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/babylon-fleet-batch.md; phase4-babylon-fleet-entry.test.ts; phase4-babylon-fleet-passives.test.ts; phase4-babylon-fleet-cards.test.ts; babylon-fleet-choice.test.ts; R1 damage, effects and sustain; R2:p55:e3,p123:e5-e6,e11-e12,p124:e1,p138:e11-e12.` : [321,550,1505,1597,1670].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/isa-membership-batch.md; phase4-isa-policy-cards.test.ts; phase4-isa-global-policies.test.ts; phase4-isa-declaration-timing.test.ts; phase4-isa-policeman-capability.test.ts; isa-global-policy-choice.test.ts; isa-relay-admission-choice.test.ts; R1 Global/Irrevocable/Won/costs; R2:p28:e7-e9,p123:e5-e6,p137:e5-e6.` : [508,529,1543,1643,1669].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/power-basis-batch.md; phase4-power-basis-cards.test.ts; power-basis-card-choice.test.ts; R1 Influence/Victory/Free/Global; R2:p42:e3,p99:e3,p125:e12,p137:e1-e4.` : [91,452,941,1344,1716].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/discard-recovery-batch.md; phase4-discard-recovery-cards.test.ts; discard-recovery-card-choice.test.ts; R1 Discarding/Owner/Major agendas; R2:p10:e5,p37:e2-e4,p98:e8,p108:e14,p109:e1,p140:e6.` : [154,573,799,1259,1379].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/ordered-discard-batch.md; phase4-ordered-discard-cards.test.ts; ordered-discard-card-choice.test.ts; R1 p26 discard/Drakh; R2:p64:e3-e4,p111:e6-e12.` : [298,332,545,765,981].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/paid-activation-batch.md; phase4-paid-activation.test.ts; paid-activation-choice.test.ts; R1 actions/influence/search; R2:p44:e10-e11.` : [469,702,901,980,1029].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/participation-control-batch.md; phase4-participation-control.test.ts; participation-control-choice.test.ts; R1 participation/actions; R2:p54:e11,p73:e5-e6.` : [94,736,926,1459,1483].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/corps-combat-batch.md; phase4-corps-combat.test.ts; corps-combat-choice.test.ts; R1 Teep/Used As/attacks; R2:p58:e6,p74:e7.` : [85,197,567,568,1150].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/leadership-permissions-batch.md; phase4-leadership-permissions.test.ts; leadership-permission-choice.test.ts; R1 participation/assistance/Used As; R2:p47:e9,p129:e2.` : [140,519,1232,1290,1494].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/fleet-activation-batch.md; phase4-fleet-activation.test.ts; fleet-activation-choice.test.ts; R1 Ready actions, Damage Resistance and targeting; R2:p13:e4,p37:e8.` : [43,53,129,444,1132].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/flagship-batch.md; phase4-flagship.test.ts and flagship-transfer-choice.test.ts; R1 Ready, Leadership, Repair; R2:p5:e4,p6:e8,p12:e11.` : [187,561,792,959,960].includes(Number(face.printingId)) ? `Enabled published-original-v1: ${mappedBehavior}; docs/damage-protection-batch.md; phase4-damage-protection.test.ts and damage-protection-choice.test.ts; R1 p21; R2:p35:e1,p62:e6-e7.` : `Owner printing ${face.printingId} enabled via Phase-4 wave ${entry.suggestedWave}; triage heuristic + existing primitives.`)
      : entry.overlayLinked
        ? `Owner printing ${face.printingId} linked to published seed overlay; playable id is the published.* definition.`
        : gates.length
          ? `Blocked pending ${gates.join("/")}: ${entry.notes}`
          : blockedReason(entry, face.rulesText);

  // Owner correction (31 October 2026): retain the imported printing verbatim.
  const kalainCorrection = face.id === "owner:745" && face.name === "Kalain" && text.replace(/\s+/g, " ").trim() === "The fleet Kalain is leading may rotate to attack a Human fleet. Human fleets may attack Kalain's fleet in , and Human - Minbari tension grows by 1. Kalain may not lead the Homeworld fleet, Picket fleet, or Colonial fleet. Discard if his fleet is neutralized.";
  const primeMollariCorrection=face.id==="owner:1133" && face.name==="Prime Minister Mollari" && text==="Apply 14 influence to replace your Londo or Lord Mollari.  Transfer all marks, aftermaths and enhancements.   Purge all your Shadow Marks.  The Shadows lose 1 Influence and Mollari gains +1 Diplomacy for each mark purged.  Remove from play all cards you control which provide or require Shadow marks, Including any Major Agenda.  Your faction cannot gain any Shadow Marks.";
  const safetyOwnerClarification=face.id==="owner:1269" && face.name==="Safety in Numbers" && text==="Participant characters in your faction who are attacked have damage resistance equal to half the number of Non-Aligned species in your Inner Circle. Count each 2 Non-Aligned ambassadors in your Inner Circle as 1 power.";
  const fullMobilizationErrata=face.id==="owner:558"&&face.name==="Full Mobilization"&&face.printedCost===null&&face.rulesText==="The cost for you to sponsor, play or promote any card is increased by an amount equal to your unrest.  You may sponsor and promote cards without rotating an Inner Circle character.  Rotate this agenda whenever you gain influence from a conflict to gain +1 additional influence.";
  const correctedText = fullMobilizationErrata?"As an additional requirement to play, reveal or promote any card you must apply influence equal to your unrest. You may sponsor and promote cards without rotating an Inner Circle character. Whenever you gain influence from a conflict, if you are not a Drakh Faction, rotate this agenda to gain +1 Power.": safetyOwnerClarification ? "Participant characters in your faction who are attacked have damage resistance equal to half the number of Non-Aligned characters in your Inner Circle (rounded up). Count each 2 Non-Aligned Species Ambassadors in your Inner Circle as 1 power." : primeMollariCorrection ? text.replace("provide or require Shadow marks", "picture or require Shadow marks") : kalainCorrection ? text.replace("in , and Human - Minbari", "in return, and Human-Minbari") : text;
  // RE p1 published-card erratum; never change the immutable printed layer.
  const destinyDynamicCorrection=behaviorId==="event.destiny-fulfilled";
  const elizabethErrata = face.id==="owner:440" && face.name==="Elizabeth Trent" && face.rulesText.replace(/\s+/g," ").trim()==="If Elizabeth Trent is not in your Inner Circle during the Draw Round, discard a random card from your hand. As an action, you may apply any amount of influence to add +1 support to a target conflict for every point of influence applied.";
  const guerillasVariableCost = face.id === "owner:610" && face.name === "Guerillas" && face.rulesText === "The cost to sponsor this enhancement is equal to the number of players in the game. Each player's power is reduced by an amount equal to 1 less than his Unrest.";

  // R1 Non-Aligned opening: any Species Ambassador; keep the printed bold text intact.
  const openingSpecies=face.id==="owner:746" && face.name==="Kalika Qwal'mizra" && face.boldText.trim()==="Abbai Ambassador." ? ["Abbai"] : face.id==="owner:796" && face.name==="Lethke Zum Bartrado" && face.boldText.trim()==="Brakiri Ambassador." ? ["Brakiri"] : [];
  return {
    id: face.id,
    printingIds: [`owner:${face.printingId}`],
    name: face.name,
    ...(face.conflictTokenName ? {conflictTokenName: face.conflictTokenName} : {}),
    primaryType,
    subtypes: face.subtype ? [face.subtype] : [],
    printedRace: face.race,
    species: openingSpecies,
    // R2:p76:e10 (11 Apr 2000): Na'Kal and General Na'Tok share a personality.
    // Na'Toth printings and the explicitly replacing Lady version retain one personality.
    personalityKey: nafarPersonality ? "personality.nafar" : [584,962].includes(Number(face.printingId)) ? "personality.nakal" : [773,964,965].includes(Number(face.printingId)) ? "personality.natoth" : [885, 886].includes(Number(face.printingId)) ? "personality.max-eilerson" : primaryType === "character" ? SHARED_PERSONALITIES[Number(face.printingId)] ?? `owner-personality-${face.printingId}` : null,
    identityKey: [885, 886].includes(Number(face.printingId)) ? "identity.max-eilerson" : ([1151,1152].includes(Number(face.printingId)) && face.name==="Psi Corps Intelligence" && primaryType==="group" && face.race==="Human") ? "identity.psi-corps-intelligence" : face.id,
    // R2 Guerillas, 12 August 1999: sponsorship is variable; cost references are undefined.
    printedCost: guerillasVariableCost ? null : face.printedCost,
    // R2:p125:e7 (20 Sep 1999): Alfred Bester has no defined influence cost; retain owner database Cost=12 unchanged.
    ...((face.id==="owner:54" && face.name==="Alfred Bester" && face.printedCost===12 && text.replace(/\s+/g," ").trim()==="May not be sponsored. You may replace Bester with Alfred Bester if you have 5 Conspiracy Marks. Transfer all enhancements, contingencies, aftermaths, and marks. Rotate Alfred Bester instead of initiating any conflicts during the Conflict Round to search through your deck and initiate the first conflict you find. If that conflict cannot be viably initiated, discard it and you initiate no conflicts this turn. Shuffle your deck afterwards.")?{undefinedInfluenceCost:true}:{}),
    ...((face.id==="owner:200" && face.name==="Captain Sinclair" && face.printedCost===0 && text.replace(/\s+/g," ").trim()==="Apply 11 influence to replace Jeffrey Sinclair, transferring all attached cards and marks. Rotate Captain Sinclair and choose a conflict that targets a player other than its initiator. Apply opposition to the conflict equal to Babylon 5's influence. Captain Sinclair gains +1 damage resistance for each of his Destiny Marks and Vorlon Marks.")?{undefinedInfluenceCost:true}:{}),
    ...(([520,1291,1529].includes(Number(face.printingId)) && face.printedCost===0 && /united fleet/i.test(face.name) && /sponsor this fleet for free/i.test(text)) ? {undefinedInfluenceCost:true} : {}),
    ...(/requires?\s+(\d+)\s+vorlon\s+marks?/i.test(text) ? { printedVorlonRequirement: Number(/requires?\s+(\d+)\s+vorlon\s+marks?/i.exec(text)![1]) } : {}),
    ...((face.printedCost === 0 && ((face.name === "Forced Impairment" && text.replace(/\s+/g, " ").trim() === "Target one card. If successful, this conflict becomes an enhancement on the target card. While enhanced by this card, treat the card as if its effect text were blank.") || (face.name === "Recalled" && text.replace(/\s+/g, " ").trim() === "Apply Influence equal to the target fleet's Military. Place a number of tokens on the target fleet equal to the controller's unrest. Place the fleet to the side, outside any faction. Remove one token from the fleet each Ready round. Discard this card and return the fleet to the owner's control when there are no more tokens on it.") || (face.name === "Shadow Tech Upgrade" && text.replace(/\s+/g, " ").trim() === "Target a fleet you control. The Shadows must have more influence than the fleet has Military. Purge a Shadow Mark. Apply influence equal to twice the fleet's influence cost. The fleet gains Military equal to its printed Military and one point of damage resistance."))) ? { undefinedInfluenceCost: true } : {}),
    printedAbilities: face.abilities as Partial<Record<AbilityName, number>>,
    printedMarks: face.marks as Partial<Record<MarkName, number>>,
    boldTraits: face.boldText
      ? face.boldText.split(/[,;]/).map((part) => part.trim()).filter(Boolean)
      : [],
    ...(normalizedCharacterRoles(primaryType,face.race,[face.boldText]).length?{normalizedTraits:normalizedCharacterRoles(primaryType,face.race,[face.boldText])}:{}),
    identityClass: identityClassFrom(`${face.rulesText} ${face.boldText}`, primaryType),
    ...(/^(?:(?:unique|limited|multiple)\.?\s+)*irrevocable\b/i.test(face.rulesText.trim()) ? { irrevocable: true } : {}),
    printedText: text,
    ...(behaviorId==="agenda.eyes-and-ears"?{normalizedTraits:["Ranger"]}:{}),
    effectiveTextByRuleset: { [RULESET]: behaviorId==="conflict.tyranny-enthroned" ? correctedText.replace("no ISA member can rotate your fleets", "no other ISA member can rotate your fleets") : behaviorId==="agenda.eyes-and-ears" ? "Ranger. Ranger characters get +2 to their highest ability (or highest abilities if tied). Not Cumulative with other copies of Eyes and Ears. Apply 6 influence to initiate an Intrigue Conflict. Unneutralized participants with Shadow Marks who oppose this conflict apply 2 additional opposition. Won: gain +1 Power." : destinyDynamicCorrection ? correctedText.replace(" (with the bonus fixed at play)","") : elizabethErrata ? "Corporate. At the beginning of the Draw Round, if Elizabeth Trent is not in your Inner Circle, discard a random card from your hand. Action: rotate and apply X influence to target a conflict. Target gets +X support (to a side of your choice if more than one side can be supported)." : correctedText },
    behaviorRefsByRuleset: behaviorId ? { [RULESET]: behaviorId } : {},
    clarificationIds: [],
    imageRefs: face.imageFile ? [face.imageFile] : [],
    ...(face.printingCopyrightYear===undefined?{}:{printingCopyrightYear:face.printingCopyrightYear,printingCopyrightBasis:face.printingCopyrightBasis}),
    provenance: [
      ...deckPrioritySources(face.id,behaviorId),
      ...(fullMobilizationErrata?[{id:"RE-full-mobilization",title:"B5:CCG Engine Rules Summary: Errata to published cards",publicationDate:"2006-11-10",locator:"rule_books/2. Enginechanges.md p1, Full Mobilization",url:"rule_books/2. Enginechanges.md",category:"errata" as const,use:"Published-card replacement text; raw owner text and artwork retained. Additional unrest application and optional non-Drakh power replace obsolete printed cost/influence wording."}]:[]),
      {
        id: `owner:${face.printingId}`,
        title: "Owner card collection",
        publicationDate: null,
        locator: face.name,
        url: null,
        category: "errata",
        use: "Phase-4 owner-pool enablement",
      },
      ...(kalainCorrection ? [{id:"owner-kalain-text-2026-10-31",title:"Owner-supplied Kalain transcription correction",publicationDate:"2026-10-31",locator:"Chat clarification: Human fleets may attack Kalain's fleet in return",url:null,category:"comparison" as const,use:"Repairs the missing words in effective text only; original imported wording remains in printedText. Not a published erratum."}] : []),
      ...(safetyOwnerClarification ? [{id:"OWNER-2026-11-02-SAFETY",title:"Owner clarification: Safety in Numbers",publicationDate:"2026-11-02",locator:"docs/requested-conflicts-and-agendas-five.md",url:null,category:"comparison" as const,use:"Resistance counts Non-Aligned Inner Circle members, not unique species; power counts Species Ambassadors, independently of faction ambassador position. Explicitly confirmed fifteen printed titles and requested reusable role traits."}] : []),
      ...(primeMollariCorrection ? [{id:"R2:p92:e10",title:"Babylon 5 CCG rulings",publicationDate:"1999-04-12",locator:"R2:p92:e10",url:null,category:"errata" as const,use:"Effective wording: picture or require Shadow marks; immutable raw printing retained."}] : []),
      ...(destinyDynamicCorrection ? [{id:"R2:p31:e2",title:"Babylon 5 Rulings Update",publicationDate:"2000-04-11",locator:"R2:p31:e2; docs/conflict-and-entry-twenty.md",url:"https://obj.vassalengine.org/images/b/b1/Rulings.pdf",category:"errata" as const,use:"Ignore the obsolete fixed-at-play parenthetical. The permanent ambassador bonus is dynamic; raw owner text and artwork are unchanged."}] : []),
      ...(elizabethErrata ? [{id:"RE-elizabeth-trent",title:"B5:CCG Engine Rules Summary — Errata to published cards",publicationDate:"2006-11-10",locator:"rule_books/2. Enginechanges.md p1, Elizabeth Trent",url:"rule_books/2. Enginechanges.md",category:"errata" as const,use:"Published-card correction: rotate to apply X support; beginning-of-Draw random discard. Supersedes R2:p36:e6 repeated-activation permission."}] : []),
      ...(guerillasVariableCost ? [{ id: "R2-guerillas-cost", title: "Babylon 5 Rulings Update", publicationDate: "1999-08-12", locator: "Guerillas; PDF p48 (compiled 17 July 2001)", url: "https://obj.vassalengine.org/images/b/b1/Rulings.pdf", category: "rulings" as const, use: "Undefined cost for cost-referencing effects; calculate sponsorship price separately." }] : []),
    ],
    coverageByRuleset: { [RULESET]: coverage },
    coverageNote: note+(coverage==="enabled"&&["owner:571","owner:572","owner:575","owner:470","owner:407","owner:815","owner:438","owner:850","owner:763","owner:1506","owner:153","owner:580","owner:715","owner:1145","owner:1114","owner:879","owner:179","owner:1451","owner:862","owner:938"].includes(face.id)?" Reviewed original-edition sources and complete behavior worksheets: docs/ongoing-permissions-twenty.md; phase4-ongoing-twenty-review.test.ts, native five-card command/restart fixtures, ongoing-twenty-choice.test.ts and all five matrix layers.":"")+(coverage==="enabled"&&["owner:28","owner:123","owner:647","owner:1251","owner:1409","owner:225","owner:1671","owner:99","owner:868","owner:1125","owner:51","owner:59","owner:342","owner:1240","owner:354","owner:229","owner:1704","owner:1478","owner:418","owner:198"].includes(face.id)?" Source decisions and complete behavior worksheets: docs/conflict-and-entry-twenty.md; native commands, client choices and all five matrix layers.":"")+(deckPrioritySources(face.id,behaviorId).length?" Source decision: docs/deck-priority-card-rulings.json; native fixtures: phase4-deck-priority.test.ts; five matrix layers.":""),
    ...(["owner:263", "owner:1442", "owner:1142", "owner:669", "owner:700", "owner:989", "owner:1212", "owner:1137", "owner:1262", "owner:1545", "owner:829", "owner:1689", "owner:1486", "owner:764", "owner:602", "owner:583", "owner:1120", "owner:1470", "owner:1049", "owner:1397"].includes(face.id)?{coverageNote:"Reviewed published-original-v1 behavior; sources, mechanisms, and native/matrix fixtures: docs/responses-and-lifetimes-twenty.md; responses-twenty-fixtures.ts and phase4-response* tests."}:{}),
    ...(["owner:119", "owner:73", "owner:1198", "owner:596", "owner:1031", "owner:1065", "owner:346", "owner:316", "owner:492", "owner:627", "owner:315", "owner:1178", "owner:356", "owner:255", "owner:789", "owner:1018", "owner:640", "owner:1343", "owner:722", "owner:874"].includes(face.id)?{coverageNote:"Reviewed original-edition sources and native fixtures: docs/choices-and-lasting-effects-twenty.md; continuity-twenty-fixtures.ts and phase4-continuity tests."}:{}),
    ...(["owner:302", "owner:340", "owner:349", "owner:355", "owner:498", "owner:579", "owner:642", "owner:671", "owner:855", "owner:871", "owner:877", "owner:889", "owner:927", "owner:1043", "owner:1056", "owner:1339", "owner:1342", "owner:1347", "owner:1440", "owner:917"].includes(face.id)?{coverageNote:"Reviewed R1 and dated R2: docs/marks-sponsorship-permissions-twenty.md; native/restarted mobilization fixtures, client choices, review boundaries and all five matrix layers."}:{}),
    startingAmbassador: (face.id==="owner:566" && face.name==="G'Kar" && face.printedCost===0 && face.boldText.replace(/\s+/g," ").trim()==="Starting Narn Ambassador. Member of the Kha'Ri.") || openingSpecies.length>0 || (face.id === "owner:982" && mappedBehavior === "character.neroon-home-ambassador") || (face.id === "owner:826" && mappedBehavior === "character.refa-home-ambassador") || (face.id === "owner:1692" && mappedBehavior === "character.clark-home-ambassador") || (face.id === "owner:959" && /^Starting Narn Home Faction Ambassador\.$/i.test(face.boldText)) || /starting ambassador/i.test(face.boldText) || (face.id === "owner:731" && /^Starting Human Ambassador\.$/i.test(face.boldText)),
    raceRestricted: Boolean(face.race && face.race !== "Neutral" && (["character", "fleet", "group", "enhancement"].includes(primaryType) || [219, 427, 869, 896, 906, 912, 973, 1146, 1731].includes(Number(face.printingId)))),
    damageResistance: false,
    marksGranted: {},
    grantOngoing: false,
    picturedMarksOnly: false,
    ...(["owner:1138","owner:1511"].includes(face.id)&&coverage==="enabled"?{coverageNote:"Reviewed native temporal/draw rules: docs/final-temporal-cards.md; phase4-final-temporal.test.ts and all five matrix layers. Copyright approximation approved by the owner on 2026-11-18."}:{}),
  };
}

export interface OwnerPoolBuild {
  definitions: CardDefinition[];
  triageEntries: TriageEntry[];
  enabledCount: number;
  blockedCount: number;
  overlayLinkedCount: number;
  /** True when every owner printing is enabled, blocked, or overlay-linked to a published seed. */
  fullyMapped: boolean;
}

/**
 * Build enforceable CardDefinitions for all owner printings.
 * Overlay-linked printings remain normalized mirrors (published.* is the playable id).
 */
export function buildOwnerPool(faces: readonly OwnerCardFace[]): OwnerPoolBuild {
  const overlayIds = new Set(ERRATA_OVERLAYS.map((overlay) => overlay.printingId));
  const report = buildTriageReport(faces, overlayIds);
  const publishedPrintingIds = new Set(
    PUBLISHED_SEED.flatMap((card) =>
      card.printingIds.map((id) => {
        const match = /^owner:(\d+)$/.exec(id);
        return match ? Number(match[1]) : null;
      }).filter((n): n is number => n !== null),
    ),
  );
  // Prefer overlay list for seed linkage.
  for (const id of overlayIds) publishedPrintingIds.add(id);

  const definitions = report.entries.map((entry) => {
    const face = faces.find((card) => card.printingId === entry.printingId)!;
    return toDefinition(face, entry);
  });

  const enabledCount = definitions.filter((card) => card.coverageByRuleset[RULESET] === "enabled").length;
  const blockedCount = definitions.filter((card) => card.coverageByRuleset[RULESET] === "blocked").length;
  const overlayLinkedCount = definitions.filter((card) => card.coverageByRuleset[RULESET] === "normalized").length;
  const fullyMapped = definitions.every((card) => {
    const state = card.coverageByRuleset[RULESET];
    return state === "enabled" || state === "blocked" || state === "normalized";
  });

  return {
    definitions,
    triageEntries: report.entries,
    enabledCount,
    blockedCount,
    overlayLinkedCount,
    fullyMapped,
  };
}
