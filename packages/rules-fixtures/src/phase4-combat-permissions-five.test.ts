import {describe,it} from "vitest";
import {combatPermissionIds,combatPermissionSetup,runCombatPermission} from "./combat-permissions-five-fixtures";
describe("Combat permissions / R1 attacks and leadership; R2 Anna p9, Defensive Tactics p29",()=>{for(const id of combatPermissionIds){it(id+" native effect",()=>runCombatPermission(combatPermissionSetup(id)));it(id+" restart",()=>runCombatPermission(combatPermissionSetup(id),true));}});
