import { afterEach, expect, it, vi } from "vitest";
import { gameMenu } from "./game-menu";
afterEach(() => vi.unstubAllGlobals());
function dialogFixture(canConcede = true, signal?: AbortSignal, musicEnabled?: boolean, musicScore?: string){
  let active: Element | null=null;
  const context=new Proxy({measureText:(text:string)=>({width:text.length*7})},{get(target,key){return key in target?Reflect.get(target,key):()=>{};}});
  class Element extends EventTarget {
    style={}; attributes=new Map<string,string>(); children:Element[]=[]; parent:Element|null=null;
    isConnected=false; value=""; disabled=false; textContent=""; captures=new Set<number>();
    constructor(readonly tag:string){super();}
    setAttribute(key:string,value:string){this.attributes.set(key,value);}getAttribute(key:string){return this.attributes.get(key)??null;}removeAttribute(key:string){this.attributes.delete(key);}
    append(...nodes:Element[]){for(const node of nodes){node.parent=this;node.isConnected=true;this.children.push(node);}}
    remove(){this.isConnected=false;for(const child of this.children)child.isConnected=false;if(this.parent)this.parent.children=this.parent.children.filter(node=>node!==this);}
    focus(){active=this;this.dispatchEvent(new Event("focus"));}
    getContext(){return context;}getBoundingClientRect(){return{left:0,top:0};}
    setPointerCapture(id:number){this.captures.add(id);}hasPointerCapture(id:number){return this.captures.has(id);}releasePointerCapture(id:number){this.captures.delete(id);}
  }
  const body=new Element("body"),background=new Element("background"),created:Element[]=[];
  body.append(background);background.focus();
  const windowTarget=Object.assign(new EventTarget(),{innerWidth:390,innerHeight:844,devicePixelRatio:1});
  vi.stubGlobal("HTMLElement",Element);vi.stubGlobal("window",windowTarget);
  vi.stubGlobal("document",{body,get activeElement(){return active;},createElement(tag:string){const node=new Element(tag);created.push(node);return node;}});
  const result=gameMenu(background as unknown as HTMLElement, canConcede, signal, musicEnabled, musicScore);
  const canvas=created.find(node=>node.tag==="canvas")!;
  const key=(value:string,composing=false)=>windowTarget.dispatchEvent(Object.assign(new Event("keydown",{cancelable:true}),{key:value,isComposing:composing,shiftKey:false}));
  const pointer=(type:string,x:number,y:number)=>{
    const event=Object.assign(new Event(type,{cancelable:true}),{pointerType:"touch",pointerId:1,button:0,clientX:x,clientY:y});
    canvas.dispatchEvent(event);return event;
  };
  return{result,canvas,background,key,pointer};
}

it("defaults to keeping the game and restores focus on Escape", async () => {
 const dialog=dialogFixture(); dialog.key("Escape");
 expect(await dialog.result).toBeNull(); expect(dialog.canvas.isConnected).toBe(false);
 expect(dialog.background.getAttribute("aria-hidden")).toBeNull();
 expect(document.activeElement).toBe(dialog.background);
});
it("dismisses the menu when the table connection ends", async () => {
  const controller = new AbortController();
  const dialog = dialogFixture(true, controller.signal);
  controller.abort();
  expect(await dialog.result).toBeNull();
  expect(dialog.canvas.isConnected).toBe(false);
  expect(dialog.background.getAttribute("aria-hidden")).toBeNull();
});
it("offers a keyboard concession separately from leaving", async () => {
 const dialog=dialogFixture(); dialog.key("Tab"); dialog.key("Tab"); dialog.key("Tab"); dialog.key("Tab"); dialog.key("Enter");
 expect(await dialog.result).toBe("concede");
});
it("offers the settings after the rulebook", async () => {
 const dialog=dialogFixture(); dialog.key("Tab"); dialog.key("Tab"); dialog.key("Enter");
 expect(await dialog.result).toBe("settings");
});
it("exposes the match music switch to the keyboard", async () => {
  const dialog=dialogFixture(true,undefined,true);
  dialog.key("Tab"); dialog.key("Enter");
  expect(await dialog.result).toBe("music");
});
it("offers the score choice after the music switch, only while music is on", async () => {
  const dialog=dialogFixture(true,undefined,true,"Long Watch");
  dialog.key("Tab"); dialog.key("Tab"); dialog.key("Enter");
  expect(await dialog.result).toBe("score");
  const off=dialogFixture(true,undefined,false,"Long Watch");
  off.key("Tab"); off.key("Tab"); off.key("Enter");
  expect(await off.result).toBe("rulebook");
});
it("offers the rulebook", async () => {
 const dialog=dialogFixture(); dialog.key("Tab"); dialog.key("Enter");
 expect(await dialog.result).toBe("rulebook");
});
it("does not offer concession in games with other humans", async () => {
 const dialog=dialogFixture(false); dialog.key("Tab"); dialog.key("Tab"); dialog.key("Tab"); dialog.key("Enter");
 expect(await dialog.result).toBe("leave");
});
it("ignores a touch swipe and concedes only on a completed tap", async () => {
 const dialog=dialogFixture();
 const x=195,y=541;
 dialog.pointer("pointerdown",x,y);dialog.pointer("pointermove",x+30,y);dialog.pointer("pointerup",x+30,y);
 expect(dialog.canvas.isConnected).toBe(true);
 dialog.pointer("pointerdown",x,y); expect(dialog.canvas.isConnected).toBe(true); dialog.pointer("pointerup",x,y);
 expect(await dialog.result).toBe("concede");
});
