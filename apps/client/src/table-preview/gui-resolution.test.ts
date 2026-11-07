import { expect, it } from "vitest";
import { ValueAndUnit } from "@babylonjs/gui";
import { fitGuiResolution } from "./gui-resolution";

it.each([1,1.5,0.5])("keeps CSS control dimensions and edge positions stable at hardware scale %s",scale=>{
  for(const [width,height] of [[320,568],[390,844],[844,390],[768,1024],[1280,800]]) {
    let size={width:Math.round(width/scale),height:Math.round(height/scale)};
    const ui={idealWidth:0,idealHeight:0,renderAtIdealSize:false,renderScale:1,getSize:()=>size,scaleTo(w:number,h:number){size={width:w,height:h};}};
    fitGuiResolution(ui,width,height,width/scale);
    // Babylon's real pixel adapter must retain text size and the right-edge button's coordinates.
    const host=ui as unknown as Parameters<ValueAndUnit["getValue"]>[0];
    expect(new ValueAndUnit(13,ValueAndUnit.UNITMODE_PIXEL).getValue(host)).toBe(13);
    expect(new ValueAndUnit(width-104,ValueAndUnit.UNITMODE_PIXEL).getValue(host)).toBe(width-104);
    expect(ui.getSize()).toEqual({width,height});expect(ui.renderScale).toBe(scale);expect(ui.idealWidth).toBe(0);
    fitGuiResolution(ui,height,width,height/scale);expect(ui.getSize()).toEqual({width:height,height:width});
    expect(new ValueAndUnit(44,ValueAndUnit.UNITMODE_PIXEL).getValue(host)).toBe(44);
  }
});
