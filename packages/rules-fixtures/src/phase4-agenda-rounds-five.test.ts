import {it} from "vitest";
import {agendaRoundIds,agendaRoundSetup,runAgendaRounds,runFullMobilizationBoundary,runChosenAmbassadorBoundary,runAgendaRoundPublicRoundtrip,runFullMobPublicReveal} from "./agenda-rounds-five-fixtures";
for(const id of agendaRoundIds)for(const restart of [false,true])it(`${id} native agenda normal/restart=${restart}`,()=>{runAgendaRounds(agendaRoundSetup(id),restart);});

for(const mode of ["undefined","normal-conflict","changed-unrest","immediate","below-minimum","promotion"] as const)for(const restart of [false,true])it(`Full Mobilization native ${mode} restart=${restart}`,()=>{runFullMobilizationBoundary(mode,restart);});

for(const restart of [false,true])it(`Chosen protects existing Pak ambassador without allowing new major-race entry restart=${restart} R1p15`,()=>{runChosenAmbassadorBoundary(restart);});

for(const kind of ["history","conflict"] as const)it(`Agenda source public JSON roundtrip ${kind}`,()=>{runAgendaRoundPublicRoundtrip(kind);});

for(const mode of ["full","partial","private"] as const)for(const restart of [false,true])it(`Full Mobilization ${mode} public information reveal restart=${restart} RE`,()=>{runFullMobPublicReveal(mode,restart);});
