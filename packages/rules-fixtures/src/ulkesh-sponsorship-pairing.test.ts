import {it} from "vitest";
import {OWNER_POOL} from "@b5/card-catalog";
import {probeUnitedFleet} from "./united-fleets-fixtures";
import {probeSponsorshipDiscountType} from "./sponsorship-discount-fixtures";
// Actual supplied Ulkesh printing: destination already has Vorlon Marks. United Fleet's mark gate is at entry.
const card=(id:string)=>OWNER_POOL.find(c=>c.id===id)!;
it("Second United Fleet enters before Ulkesh joins; the non-ambassador still cannot use Diplomacy as Leadership",()=>probeUnitedFleet(card("owner:1291"),card("owner:1573"),"character"));
for(const [id,name]of [["owner:136","Black Market"],["owner:290","Court the Rebellious"],["owner:696","Information Control"]])it(`${name} completes Ulkesh sponsorship into an already Vorlon-marked faction at the printed discounted cost`,()=>probeSponsorshipDiscountType(card(id),card("owner:1573"),"character"));
