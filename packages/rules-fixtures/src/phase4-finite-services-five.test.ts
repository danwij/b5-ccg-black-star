import {describe,it} from "vitest";
import {finiteServiceIds,serviceSetup,runFiniteService} from "./finite-services-five-fixtures";
describe("Finite services / R1 mercenaries; R2 Brakir, Eye, Facing Oblivion",()=>{for(const id of finiteServiceIds){it(id+" native",()=>runFiniteService(serviceSetup(id)));it(id+" restart",()=>runFiniteService(serviceSetup(id),true));}});
