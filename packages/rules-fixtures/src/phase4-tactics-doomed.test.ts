import {describe,it} from "vitest";
import {doomedSetup,runDoomed,runDoomedSource} from "./tactics-doomed-fixtures";
describe("Doomed Expedition",()=>{
  for(const restart of [false,true]){
    it(`discards the exact searched hand entry (restart=${restart})`,()=>{runDoomed(doomedSetup(),restart);});
    it(`returns the searching source at end of turn (restart=${restart})`,()=>{runDoomedSource(restart);});
    it(`retains the searching ambassador (restart=${restart})`,()=>{runDoomedSource(restart,true);});
  }
});
