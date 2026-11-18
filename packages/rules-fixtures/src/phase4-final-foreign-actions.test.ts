import {nativePersonalEnemiesSourceCosts} from "./final-foreign-rotation-cost-fixtures";
import {describe,it} from "vitest";
import {nativeMessiah,nativeMessiahRemoval,messiahEntryRestriction,nativePuppeteer,puppetIllegalAndLifetime,nativeRacialTies,racialIllegal,nativeSworn,swornThresholdAndAmbassador,nativeDraalForce,nativeDraalFamily,draalHiddenHandInvariance,nativeDraalOwnerPayment,draalFactionPermissionNotCharacterAction} from "./final-foreign-actions-fixtures";
describe("Final foreign character actions native boundaries",()=>{
  for(const restart of [false,true]) {
    it(`Draal faction permission neither uses his Credit Chip nor supplies a performed character action restart=${restart}`,()=>draalFactionPermissionNotCharacterAction(restart));
    it(`Native sponsorship and leadership each pay actual Personal Enemies rotation surcharge restart=${restart}`,()=>nativePersonalEnemiesSourceCosts(restart));
    it(`Draal director pays five while actual controller pays printed native source cost restart=${restart}`,()=>nativeDraalOwnerPayment(restart));
    it(`Draal causes actual controller's public native support at director cost restart=${restart}`,()=>nativeDraalForce(restart));
    it(`Draal may direct Family Zathras public discard recovery without control transfer restart=${restart}`,()=>nativeDraalFamily(restart));
    it(`Draal director menu is invariant under foreign hidden hand definitions restart=${restart}`,()=>draalHiddenHandInvariance(restart));
    it(`Puppeteer owner:1171 pays printed price and performs foreign protected build restart=${restart}`,()=>nativePuppeteer(restart));
    it(`Puppeteer preserves marks Ready Ambassador and entry boundaries restart=${restart}`,()=>puppetIllegalAndLifetime(restart));
    it(`Racial Ties owner:1188 pays five and heals without transferring control restart=${restart}`,()=>nativeRacialTies(restart));
    it(`Racial Ties preserves receiving race loyalty and supporting entry restart=${restart}`,()=>racialIllegal(restart));
    it(`Sworn owner:1438 gives a mark Intrigue and native foreign IC build restart=${restart}`,()=>nativeSworn(restart));
    it(`Sworn requires strictly greater faction marks and non-Ambassador host restart=${restart}`,()=>swornThresholdAndAmbassador(restart));
    it(`Messiah owner:1497 enforces actual same conflict participation and turn lifetime restart=${restart}`,()=>nativeMessiah(restart));
    it(`Messiah receiving faction follows foreign hosted ambassador restart=${restart}`,()=>nativeMessiah(restart,true));
    it(`Messiah mixed non-Doom removal pays exactly twice unrest restart=${restart}`,()=>nativeMessiahRemoval(restart));
    it(`Messiah entry requires ambassador and five marks of one type restart=${restart}`,()=>messiahEntryRestriction(restart));
  }
});
