import {describe,it} from "vitest";
import {permissionActionIds,permissionActionSetup,runPermissionAction} from "./permission-actions-five-fixtures";
describe("Permission actions / R1 rotation and participation; R2 Blaylock p13, Soldier p111",()=>{for(const id of permissionActionIds){it(id+" native action",()=>runPermissionAction(permissionActionSetup(id)));it(id+" restart",()=>runPermissionAction(permissionActionSetup(id),true));}});
