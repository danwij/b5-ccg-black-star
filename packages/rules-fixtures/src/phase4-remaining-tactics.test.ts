import {it} from "vitest";
import {remainingTacticsSetup,runRemainingTactics} from "./remaining-tactics-fixtures";
for(const id of ["owner:22","owner:199","owner:499","owner:633","owner:1712","owner:249","owner:706"])
  for(const restart of [false,true])it(`remaining tactics ${id}: native legal/illegal effects (restart=${restart})`,()=>{
    runRemainingTactics(remainingTacticsSetup(id),restart);
  });
