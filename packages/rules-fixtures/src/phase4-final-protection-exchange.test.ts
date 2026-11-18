import {it} from "vitest";
import {finalProtectionExchangeRefs,protectionSetup,runProtection,runUnstuck,unstuckDroneSponsoredBoundary,abandonedAmbassadorMarks,abandonedForeignFactionSource} from "./final-protection-exchange-fixtures";
for(const id of Object.keys(finalProtectionExchangeRefs))for(const restart of [false,true])
  it(`final protection ${id}: actual legal and rejected commands, source lifetime (restart=${restart})`,()=>runProtection(protectionSetup(id),restart));

for(const restart of [false,true])it(`Abandoned ignores an opposing controller card targeting its faction and retains direct attachments restart=${restart}`,()=>abandonedForeignFactionSource(restart));

for(const restart of [false,true])it(`Unstuck retains Administrator Drake printed Conspiracy without his extra Destiny marks restart=${restart}`,()=>{const s=protectionSetup("owner:1604");runUnstuck(s,restart,s.catalog.get("owner:34")!);});

for(const restart of [false,true])it(`Unstuck exact Drone replacement does not retrigger when-sponsored donor selection or sponsor cost restart=${restart}`,()=>unstuckDroneSponsoredBoundary(restart));

for(const restart of [false,true])it(`Abandoned scopes Thieves Guild marks to the participant ambassador and restores on blanking restart=${restart}`,()=>abandonedAmbassadorMarks(restart));
