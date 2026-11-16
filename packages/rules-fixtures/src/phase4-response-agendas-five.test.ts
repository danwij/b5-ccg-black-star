import {describe,it} from "vitest";
import {serviceSetup} from "./ongoing-twenty-fixtures";
import {runResponseAgenda} from "./response-agendas-five-fixtures";
describe("response agendas and General Ivanova / R1 and dated R2",()=>{for(const id of ["owner:583","owner:1120","owner:1470","owner:1049","owner:1397"]){it(id+" native",()=>runResponseAgenda(serviceSetup(id)));it(id+" restart",()=>runResponseAgenda(serviceSetup(id),true));}});
