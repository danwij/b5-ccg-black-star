import { coverageReport } from "@b5/card-catalog";
import { loadOwnerCards } from "@b5/card-catalog/owner";
import { join } from "node:path";

const owner = loadOwnerCards(join(process.cwd(), "data.sqlite"), join(process.cwd(), "card_images"));
const report = coverageReport();
const withArt = owner.filter((card) => card.imageFile).length;
console.log(
  JSON.stringify(
    {
      ...report,
      ownerCards: owner.length,
      ownerWithArt: withArt,
      ownerEnabled: owner.filter((card) => card.enabled).length,
      statement:
        "The sqlite collection is normalized and can be inspected. It is not an enabled rules pool until each card has a reviewed behavior.",
    },
    null,
    2,
  ),
);
