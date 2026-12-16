import { describe, expect, it } from "vitest";
import { tutorialAreaLabels, tutorialLabelRect, unionTargets, visibleTutorialTargets } from "./tutorial-highlight";
import { tutorialAreas2d } from "./tutorial-areas-2d";
import type { SeatObservation } from "@b5/rules-api";
import { layoutMatchTable } from "./table-layout";
import { savedValue } from "./recordings/saved-board";

describe("tutorial area highlights", () => {
  it("clips partially visible targets and drops offscreen or invalid geometry", () => {
    expect(visibleTutorialTargets([
      {x:-20,y:30,w:90,h:60,label:"Hand"},
      {x:500,y:0,w:10,h:10,label:"Offscreen"},
      {x:NaN,y:0,w:10,h:10,label:"Invalid"},
      {x:10,y:10,w:0,h:10,label:"Empty"},
    ],390,844)).toEqual([{x:4,y:24,w:72,h:72,label:"Hand"}]);
  });

  it.each([390,1280])("locates real cards, empty piles and future areas in the %s-pixel 2D layout", width => {
    const layout = layoutMatchTable(width,844,savedValue<Record<string, {observation: SeatObservation}>>("tutorial-lessons").first!.observation);
    const resources = [{x:0,y:0,w:width,h:52}];
    // Graphics is added by TableScreen after layout.
    layout.hits.push({id:"menu:graphics",x:width-168,y:808,w:168,h:36,label:"Graphics settings",kind:"menu",band:"chrome"});
    for (const area of Object.keys(tutorialAreaLabels) as Array<keyof typeof tutorialAreaLabels>) {
      const targets = tutorialAreas2d(area,layout,resources,width);
      expect(visibleTutorialTargets(targets,width,844).length,area).toBeGreaterThan(0);
    }
    expect(tutorialAreas2d("hand",layout,resources,width).map(({label,...rect})=>rect)).toEqual(layout.ownHand);
    expect(tutorialAreas2d("deck",layout,resources,width)[0]).toMatchObject({x:layout.ownDeck.x,y:layout.ownDeck.y});
    expect(tutorialAreas2d("discard",layout,resources,width)[0]).toMatchObject({x:layout.ownDiscard.x,y:layout.ownDiscard.y});
    expect(tutorialAreas2d("tensions",layout,resources,width)[0].label).toContain("switch to 3D");
  });
});

it("draws one outline around an area spread over several cards", () => {
  expect(unionTargets([{x:10,y:40,w:50,h:80,label:"Your hand"},{x:40,y:20,w:50,h:80,label:"Your hand"},{x:90,y:40,w:50,h:80,label:"Your hand"}]))
    .toEqual([{x:10,y:20,w:130,h:100,label:"Your hand"}]);
});

it("keeps the label off the outlined cards", () => {
  const card = {x:100,y:200,w:60,h:90,label:"Your hand"}, taller = {...card,x:150,y:180};
  expect(tutorialLabelRect(card,[card],80,400,800)).toEqual({x:100,y:176,w:80,h:24});
  expect(tutorialLabelRect(card,[card,taller],80,400,800).y).toBe(156);
  // No room above (under the top bar): below. At the right edge: shifted into view.
  expect(tutorialLabelRect(card,[card],80,400,800,190).y).toBe(290);
  expect(tutorialLabelRect({...card,x:380},[],80,400,800).x).toBe(316);
  expect(tutorialLabelRect({...card,y:4,h:792},[],80,400,800).y).toBe(4);
});
