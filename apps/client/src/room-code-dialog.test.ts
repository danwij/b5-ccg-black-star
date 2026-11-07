import { afterEach, expect, it, vi } from "vitest";
import { requestRoomCode, roomCodeLayout } from "./room-code-dialog";

afterEach(()=>vi.unstubAllGlobals());

it.each([[320,568],[390,844],[568,320],[844,390],[844,240],[568,160],[768,1024],[1024,768],[1280,800]])("keeps room entry and touch buttons usable at %sx%s, including keyboard-sized viewports",(width,height)=>{
  const layout=roomCodeLayout(width,height);
  for(const box of [layout.panel,layout.input,layout.join,layout.cancel]){
    expect(box.x).toBeGreaterThanOrEqual(0);expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.x+box.w).toBeLessThanOrEqual(width);expect(box.y+box.h).toBeLessThanOrEqual(height);
  }
  expect(layout.input.h).toBe(44);expect(layout.join.h).toBe(44);expect(layout.cancel.h).toBe(44);
  expect(layout.input.y+layout.input.h).toBeLessThan(layout.join.y);
  expect(layout.join.x+layout.join.w).toBeLessThan(layout.cancel.x);
});

function dialogFixture(){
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
  const result=requestRoomCode(background as unknown as HTMLElement);
  const input=created.find(node=>node.tag==="input")!,canvas=created.find(node=>node.tag==="canvas")!;
  const key=(value:string,composing=false)=>windowTarget.dispatchEvent(Object.assign(new Event("keydown",{cancelable:true}),{key:value,isComposing:composing,shiftKey:false}));
  const pointer=(type:string,x:number,y:number)=>{
    const event=Object.assign(new Event(type,{cancelable:true}),{pointerType:"touch",pointerId:1,button:0,clientX:x,clientY:y});
    canvas.dispatchEvent(event);return event;
  };
  return{result,input,canvas,background,key,pointer};
}
it("preserves IME composition, submits once with Enter and restores the background",async()=>{
  const dialog=dialogFixture();dialog.input.value=" ABC123 ";dialog.input.dispatchEvent(new Event("input"));
  dialog.key("Enter",true);expect(dialog.canvas.isConnected).toBe(true);
  dialog.key("Enter");expect(await dialog.result).toBe("ABC123");
  expect(dialog.canvas.isConnected).toBe(false);expect(dialog.background.getAttribute("aria-hidden")).toBeNull();
});
it("cancels room entry with Escape",async()=>{
  const dialog=dialogFixture();dialog.key("Escape");expect(await dialog.result).toBeNull();
});
it("ignores a swipe across Join and submits only on a later tap release",async()=>{
  const dialog=dialogFixture();dialog.input.value="ABC123";dialog.input.dispatchEvent(new Event("input"));
  const button=roomCodeLayout(390,844).join,x=button.x+button.w/2,y=button.y+22;
  expect(dialog.pointer("pointerdown",x,y).defaultPrevented).toBe(true);
  dialog.pointer("pointermove",x+30,y);dialog.pointer("pointerup",x+30,y);expect(dialog.canvas.isConnected).toBe(true);
  dialog.pointer("pointerdown",x,y);expect(dialog.canvas.isConnected).toBe(true);dialog.pointer("pointerup",x,y);
  expect(await dialog.result).toBe("ABC123");
});
