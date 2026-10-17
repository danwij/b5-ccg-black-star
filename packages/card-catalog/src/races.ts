/**
 * Phase-3 ordinary races and designation gates.
 * Drakh / Psi Corps / Home Faction are designations on a standard race seat,
 * not alternate starting races. D05 last-player MV is surrender-only (see decisions.ts).
 */

export const ORDINARY_RACES = ["Human", "Minbari", "Centauri", "Narn", "Vorlon", "Non-Aligned"] as const;
export type OrdinaryRace = (typeof ORDINARY_RACES)[number];

/** Designations that require their Phase-3 module to be selected. */
export const PHASE3_DESIGNATIONS = ["home-faction", "psi-corps", "drakh"] as const;
export type Phase3Designation = (typeof PHASE3_DESIGNATIONS)[number];

const DESIGNATION_MODULE: Record<Phase3Designation, string> = {
  "home-faction": "module-home-factions",
  "psi-corps": "module-psi-corps",
  drakh: "module-drakh",
};

export function isOrdinaryRace(race: string): race is OrdinaryRace {
  return (ORDINARY_RACES as readonly string[]).includes(race);
}

export function assertPlayableRace(race: string): OrdinaryRace {
  if (!isOrdinaryRace(race)) {
    throw new Error(`Race "${race}" is not an ordinary Phase-3 race. Allowed: ${ORDINARY_RACES.join(", ")}.`);
  }
  return race;
}

export function normalizeDesignations(
  designations: readonly string[] | undefined,
  selectedPackages: readonly string[],
): string[] {
  if (!designations?.length) return [];
  const selected = new Set(selectedPackages);
  const out: string[] = [];
  for (const raw of designations) {
    const id = raw.trim().toLowerCase();
    if (!(PHASE3_DESIGNATIONS as readonly string[]).includes(id)) {
      throw new Error(`Unknown designation "${raw}". Allowed: ${PHASE3_DESIGNATIONS.join(", ")}.`);
    }
    const moduleId = DESIGNATION_MODULE[id as Phase3Designation];
    if (!selected.has(moduleId)) {
      throw new Error(`Designation "${id}" requires package ${moduleId} in the match selection.`);
    }
    if (!out.includes(id)) out.push(id);
  }
  return out;
}
