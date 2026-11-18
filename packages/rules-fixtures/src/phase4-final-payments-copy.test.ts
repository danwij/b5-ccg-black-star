import {describe,it} from "vitest";
import {nativeChipBuild,chipForeignNeighbor,nativeCorporationLoan,nativeCoincidenceContact,coincidenceAbsentHistory,nativePremonitionContact,premonitionSponsorRestrictions,corporationRefusal,coincidenceForcedEffect,coincidenceDonorReversal,coincidenceSponsorAction,premonitionNegatedSponsorEffect,premonitionPuppeteerCompletion} from "./final-payments-copy-fixtures";
describe("Final payment actions native boundaries",()=>{
  for(const restart of [false,true]){
    it(`Premonition finishes a Puppeteer child before restoring the interrupted window restart=${restart}`,()=>premonitionPuppeteerCompletion(restart));
    it(`Premonition preserves zero original application when negating a sponsorship effect restart=${restart}`,()=>premonitionNegatedSponsorEffect(restart));
    it(`Coincidence uses native Seductive Arguments sponsorship and complete payment snapshot restart=${restart}`,()=>coincidenceSponsorAction(restart));
    it(`Coincidence remains independent when a third player reverses the donor restart=${restart}`,()=>coincidenceDonorReversal(restart));
    it(`Coincidence distinguishes actual play costs from forced effect application restart=${restart}`,()=>coincidenceForcedEffect(restart));
    it(`Corporation preserves the attempted action when a foreign payer declines restart=${restart}`,()=>corporationRefusal(restart));
    it(`Coincidence pays original plus three and uses new native target restart=${restart}`,()=>nativeCoincidenceContact(restart));
    it(`Coincidence rejects absent event history without payment restart=${restart}`,()=>coincidenceAbsentHistory(restart));
    it(`Premonition stores at native sponsorship and negates/replays restart=${restart}`,()=>nativePremonitionContact(restart));
    it(`Premonition may decline its stored replay restart=${restart}`,()=>nativePremonitionContact(restart,false));
    it(`Premonition preserves its qualified sponsor requirement restart=${restart}`,()=>premonitionSponsorRestrictions(restart));
    it(`Credit Chip pays only one for its host's protected build restart=${restart}`,()=>nativeChipBuild(restart));
    it(`Credit Chip cannot finance another character's action restart=${restart}`,()=>chipForeignNeighbor(restart));
    it(`Corporation applies actual willing foreign resources restart=${restart}`,()=>nativeCorporationLoan(restart));
    it(`Corporation accepted future application survives source departure restart=${restart}`,()=>nativeCorporationLoan(restart,true));
  }
});
