import {it} from "vitest";
import {collarSetup,runCollar} from "./tactics-collar-fixtures";
for(const restart of [false,true])for(const mode of ["attack","blank","depart","transfer"] as const)
  it(`Collar Gun ${mode} boundary retains original player's authority (restart=${restart})`,()=>{runCollar(collarSetup(),restart,undefined,mode);});
