import {describe,it} from "vitest";
import {serviceSetup} from "./finite-services-five-fixtures";
import {runConditions} from "./conditions-twenty-fixtures";
describe("conditions-events / published original native command and restart",()=>{for(const id of ["owner:172", "owner:464", "owner:1280", "owner:1273", "owner:1698"]){it(id+" native",()=>runConditions(serviceSetup(id)));it(id+" restart",()=>runConditions(serviceSetup(id),true));}});
