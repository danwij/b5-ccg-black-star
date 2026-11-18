import {it} from "vitest";
import {notAloneSetup,runNotAlone} from "./tactics-not-alone-fixtures";
for(const restart of [false,true])it(`Not Alone attacks targets in separate conflicts simultaneously (restart=${restart})`,()=>{runNotAlone(notAloneSetup(),restart);});
