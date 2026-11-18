import {it} from "vitest";
import {apocalypseSetup,runApocalypse} from "./tactics-apocalypse-fixtures";
for(const restart of [false,true])it(`Apocalypse Box native Ready reveal marks reorder and Draw purges restart=${restart}`,()=>runApocalypse(apocalypseSetup(),restart));
