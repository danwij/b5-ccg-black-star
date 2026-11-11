import { expect, it, vi } from "vitest";
import { StackPanel } from "@babylonjs/gui";
import { TablePreviewScreen } from "./table-preview-screen";

it("retains unchanged actions, refreshes enabled state and labels, and preserves order and callbacks", () => {
  const screen=new TablePreviewScreen({clientWidth:1280,clientHeight:720} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
  const panel=new StackPanel("actions");
  Reflect.set(screen,"liveActions",panel);Reflect.set(screen,"live",{status:"Summary\n\nScores\n\nDetails"});
  const sync=(actions:any[])=>Reflect.get(screen,"syncActionControls").call(screen,actions,false);
  const a={id:"a",label:"Choose A",disabled:false},b={id:"b",label:"Choose B",disabled:false};
  try {
    sync([a,b]);const first=Reflect.get(screen,"buttons").get("a"),second=Reflect.get(screen,"buttons").get("b");
    const children=[...panel.children];sync([a,b]);expect(panel.children).toEqual(children);
    sync([b,{...a,disabled:true}]);expect(Reflect.get(screen,"buttons").get("a")).toBe(first);expect(first.isEnabled).toBe(false);
    expect(panel.children.slice(0,2)).toEqual([second,first]);
    sync([{...a,label:"Different action"},b]);expect(Reflect.get(screen,"buttons").get("a")).not.toBe(first);
    expect(Reflect.get(screen,"buttons").get("b")).toBe(second);
    const perform=vi.fn();Reflect.set(screen,"perform",perform);second.onPointerClickObservable.notifyObservers({});
    expect(perform).toHaveBeenCalledWith("b");
    sync([b]);expect(Reflect.get(screen,"buttons").has("a")).toBe(false);
    expect(panel.children.map(c=>c.name)).toEqual(["b","match-details"]);
    const replacement=new StackPanel("replacement");Reflect.set(screen,"liveActions",replacement);sync([b]);
    expect(Reflect.get(screen,"buttons").get("b")).not.toBe(second);replacement.dispose();
  } finally { panel.dispose(); }
});

it("reuses phone action text while refreshing the current decision", () => {
  const screen=new TablePreviewScreen({clientWidth:390,clientHeight:800} as HTMLCanvasElement,{onExit(){},onAccessibility(){},onContextLost(){}});
  const panel=new StackPanel("phone-actions");let decision="Choose a card";
  Reflect.set(screen,"liveActions",panel);Reflect.set(screen,"live",{status:"Summary"});
  Reflect.set(screen,"phoneSheet","actions");Reflect.set(screen,"currentDecision",()=>decision);
  const sync=()=>Reflect.get(screen,"syncActionControls").call(screen,[{id:"a",label:"Choose",disabled:false}],true);
  try {
    sync();const prompt=panel.children[0];decision="Choose a different card";sync();
    expect(panel.children[0]).toBe(prompt);expect(Reflect.get(prompt,"text")).toBe(decision);
    expect(prompt.width).toBe("358px");
  } finally { panel.dispose(); }
});
