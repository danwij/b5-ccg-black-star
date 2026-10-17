import { readFileSync, writeFileSync } from "node:fs";
const pool = JSON.parse(readFileSync("./packages/card-catalog/src/generated/owner-pool.json", "utf8"));
const names = ["Babylon 4", "In the Spotlight", "To the Victor", "Stolen Spoils"];
const out = names.map((n) => {
  const c = pool.find((x: { name: string }) => x.name === n);
  return {
    name: n,
    id: c?.id,
    type: c?.primaryType,
    text: c?.printedText,
    note: c?.coverageNote,
    identity: c?.identityClass,
  };
});
writeFileSync("tmp-p6.json", JSON.stringify(out, null, 2));
console.log(out.map((c) => c.name + " " + c.id).join("\n"));
