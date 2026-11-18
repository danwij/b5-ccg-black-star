import {it} from "vitest";
import {threeSetup,runThree} from "./tactics-three-fixtures";
for(const restart of [false,true])for(const attack of [false,true])it(`You Three Are One redirects ${attack?"attack":"event"} tokens with original focus restart=${restart}`,()=>runThree(threeSetup(),restart,attack));
