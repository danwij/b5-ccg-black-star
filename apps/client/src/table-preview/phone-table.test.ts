import { expect, it } from "vitest";
import { phoneActions, phoneHandSize } from "./phone-table";
import { tableChromeLayout } from "./table-chrome-layout";
const actions = ["graphics","leave","camera","inspect:hand","inspect:board","legal:pass","target:host","choose-card:target","cancel-selection","drawer","hand","more","select:hand","power:you","discard:you"]
  .map(id=>({id,label:id,disabled:false}));
it("puts current targets and decisions before secondary table settings", () => {
  const primary=phoneActions(actions,"actions",new Set(["hand"])).map(a=>a.id);
  expect(primary).toEqual(["target:host","choose-card:target","legal:pass","cancel-selection"]);
  const secondary=phoneActions(actions,"more",new Set(["hand"])).map(a=>a.id);
  expect(secondary).toContain("graphics"); expect(secondary).toContain("inspect:board");
  expect(secondary).not.toContain("inspect:hand"); expect(secondary).not.toContain("legal:pass");
});
it("keeps disabled optional decisions present without inventing automatic actions", () => {
  const offered=[{id:"legal:decline",label:"Decline",disabled:false},{id:"legal:pay",label:"Pay 4 influence",disabled:true}];
  expect(phoneActions(offered,"actions",new Set())).toEqual(offered);
  expect(phoneActions(actions,"hand",new Set())).toEqual([]);
});
it.each([[320,568],[390,844],[844,390]])("keeps hand artwork, navigation and persistent status within %sx%s", (w,h) => {
  const layout=tableChromeLayout(w,h,true,0,88,true);
  const size=phoneHandSize(layout.panel.h-layout.headerHeight-12);
  expect(layout.board.y).toBe(88); expect(layout.board.h+layout.board.y).toBe(layout.panel.y);
  expect(size.height).toBeLessThanOrEqual(layout.panel.h-layout.headerHeight);
  expect(size.width).toBeGreaterThanOrEqual(88); expect(size.artHeight).toBeGreaterThan(44);
});

it("offers cancellation for local targeting without adding cancellation of mandatory engine decisions", () => {
  const actions=[{id:"cancel-target",label:"Cancel target selection",disabled:false},{id:"legal:pick",label:"Choose host",disabled:false}];
  expect(phoneActions(actions,"actions",new Set())).toEqual(actions);
});
