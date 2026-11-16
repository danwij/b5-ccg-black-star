import {describe,it} from "vitest";
import {serviceSetup} from "./finite-services-five-fixtures";
import {runConditions} from "./conditions-twenty-fixtures";
describe("conditions-aftermaths / published original native command and restart",()=>{for(const id of ["owner:718", "owner:271", "owner:1596", "owner:1512", "owner:149"]){it(id+" native",()=>runConditions(serviceSetup(id)));it(id+" restart",()=>runConditions(serviceSetup(id),true));}});
