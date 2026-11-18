import {it} from "vitest";
import {notAloneSetup,runNotAlone} from "./tactics-not-alone-fixtures";
for(const restart of [false,true]){
  it(`Not Alone handles two targets in one conflict (restart=${restart})`,()=>{runNotAlone(notAloneSetup(),restart,undefined,true);});
  it(`Not Alone preserves each target's first-strike return timing (restart=${restart})`,()=>{runNotAlone(notAloneSetup(),restart,undefined,false,true);});
}
