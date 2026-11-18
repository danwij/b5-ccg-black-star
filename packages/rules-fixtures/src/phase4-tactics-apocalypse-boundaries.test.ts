import {it} from "vitest";
import {apocalypseSetup,runApocalypse} from "./tactics-apocalypse-fixtures";
for(const restart of [false,true])it(`Apocalypse Box records only allowed Strife gains (restart=${restart})`,()=>{runApocalypse(apocalypseSetup(),restart,undefined,true);});
