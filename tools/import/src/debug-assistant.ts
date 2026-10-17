import { loadOwnerCards } from "@b5/card-catalog/owner";

const faces = loadOwnerCards("data.sqlite", "card_images");
const f = faces.find((x) => x.name === "Into Their Own");
console.log(JSON.stringify({ name: f?.name, bold: f?.boldText, rules: f?.rulesText, subtype: f?.subtype }, null, 2));
const assistants = faces
  .filter((x) => /assistant/i.test(x.boldText) || /assistant/i.test(x.subtype) || /assistant/i.test(x.name))
  .slice(0, 12);
console.log(
  "assistants",
  assistants.map((a) => ({ name: a.name, bold: a.boldText, sub: a.subtype })),
);
