import {it} from "vitest";
import {collarSetup,runCollar} from "./tactics-collar-fixtures";
for(const restart of [false,true])it(`Collar Gun native qualifying attack and consent restart=${restart}`,()=>runCollar(collarSetup(),restart));
