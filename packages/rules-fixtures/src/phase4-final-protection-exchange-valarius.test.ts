import {it} from "vitest";
import {valariusResistance,valariusCensure,valariusTolonius,valariusFastTransport,valariusSquadron,valariusReturn,valariusMainGun,valariusDamage} from "./final-protection-exchange-valarius-fixtures";
for(const restart of [false,true]){
  it(`Valarius native Black Omega resistance applies to each Centauri fleet only restart=${restart}`,()=>valariusResistance(restart));
  it(`Valarius native Censure keeps ambassador rotation, one vote and all-fleet penalty restart=${restart}`,()=>valariusCensure(restart));
  it(`Valarius native Tolonius cost cancellation and attached/faction copies restart=${restart}`,()=>valariusTolonius(restart));
  it(`Valarius native Fast Transport chooses any own fleet and one rotated leader restart=${restart}`,()=>valariusFastTransport(restart));
}

for(const restart of [false,true]){
  for(const id of ["owner:519","owner:1290"] as const)it(`Valarius native ${id} uses co-participation from any affected fleet once restart=${restart}`,()=>valariusSquadron(id,restart));
  it(`Valarius native Third Squadron return clears faction mode before normal sponsorship restart=${restart}`,()=>valariusReturn(restart));
  it(`Valarius native Main Gun triggers from another affected fleet and preserves revealed deck order restart=${restart}`,()=>valariusMainGun(restart));
  for(const id of ["owner:453","owner:933","owner:1400"] as const)it(`Valarius native ${id} applies its actual damage clause to each affected fleet only restart=${restart}`,()=>valariusDamage(id,restart));
}
