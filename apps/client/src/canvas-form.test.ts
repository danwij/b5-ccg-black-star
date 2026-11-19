import {afterEach,it,expect,vi} from "vitest";
import {CanvasForm,canvasFormLayout} from "./canvas-form";
afterEach(()=>vi.unstubAllGlobals());
function fixture(long=false){
 let active:Element|null=null;
 const ctx=new Proxy({measureText:(text:string)=>({width:text.length*7})},{get(target,key){return key in target?Reflect.get(target,key):()=>{};}});
 class Element extends EventTarget {
  style:Record<string,string>={};dataset:Record<string,string>={};attributes=new Map<string,string>();children:Element[]=[];parent:Element|null=null;isConnected=false;value="";disabled=false;textContent="";selectionStart=0;selectionEnd=0;captures=new Set<number>();
  constructor(readonly tag:string){super();}
  setAttribute(key:string,value:string){this.attributes.set(key,value);}getAttribute(key:string){return this.attributes.get(key)??null;}removeAttribute(key:string){this.attributes.delete(key);}
  append(...nodes:Element[]){for(const node of nodes){node.parent=this;node.isConnected=true;this.children.push(node);}}
  replaceChildren(...nodes:Element[]){this.children=[];this.append(...nodes);}
  remove(){this.isConnected=false;if(this.parent)this.parent.children=this.parent.children.filter(node=>node!==this);}
  focus(){active=this;this.dispatchEvent(new Event("focus"));}
  getContext(){return ctx;}getBoundingClientRect(){return {left:0,top:0};}
  setPointerCapture(id:number){this.captures.add(id);}hasPointerCapture(id:number){return this.captures.has(id);}releasePointerCapture(id:number){this.captures.delete(id);}
 }
 class Input extends Element {};
 const body=new Element("body"),background=new Element("background"),created:Element[]=[];body.append(background);background.focus();
 const windowTarget=Object.assign(new EventTarget(),{innerWidth:390,innerHeight:780,devicePixelRatio:1,setTimeout:(run:()=>void)=>{run();return 0;}});
 vi.stubGlobal("HTMLElement",Element);vi.stubGlobal("HTMLInputElement",Input);vi.stubGlobal("window",windowTarget);vi.stubGlobal("document",{body,get activeElement(){return active;},createElement(tag:string){const el=tag==="input"?new Input(tag):new Element(tag);created.push(el);return el;}});
 const onChange=vi.fn(),onAction=vi.fn();let form:CanvasForm;
 form=new CanvasForm(background as unknown as HTMLElement,{title:"Private monitored draft",fields:[{id:"minimum",kind:"number",label:"Minimum own support",value:"6"},{id:"duration",kind:"number",label:"Duration",value:"3"},...(long?Array.from({length:20},(_,i)=>({id:`note-${i}`,kind:"note" as const,label:"A long structured agreement description for scrolling verification."})):[])],actions:[{id:"send",label:"Send offer"},{id:"close",label:"Close"}],onChange,onAction,onClose:()=>form.close()});
 const key=(key:string,composing=false)=>windowTarget.dispatchEvent(Object.assign(new Event("keydown",{cancelable:true}),{key,isComposing:composing,shiftKey:false}));
 const canvas=created.find(el=>el.tag==="canvas")!,inputs=created.filter(el=>el.tag==="input");
 const pointer=(type:string,x:number,y:number)=>canvas.dispatchEvent(Object.assign(new Event(type,{cancelable:true}),{pointerType:"touch",pointerId:1,button:0,clientX:x,clientY:y}));
 return {form,background,inputs,canvas,key,pointer,onChange,onAction,get active(){return active;}};
}
it("keeps editable input local, preserves IME Escape and restores modal focus",()=>{
 const f=fixture();expect(f.background.getAttribute("aria-hidden")).toBe("true");f.inputs[0].value="137";f.inputs[0].selectionStart=3;f.inputs[0].selectionEnd=3;f.inputs[0].dispatchEvent(new Event("input"));
 expect(f.onChange).toHaveBeenCalledWith("minimum","137");expect(f.onAction).not.toHaveBeenCalled();expect(f.inputs[0].style.opacity).toBe("0.01");
 f.key("Escape",true);expect(f.canvas.isConnected).toBe(true);f.key("Tab");expect(f.active).toBe(f.inputs[1]);f.key("Escape");expect(f.canvas.isConnected).toBe(false);expect(f.background.getAttribute("aria-hidden")).toBeNull();expect(f.active).toBe(f.background);
});
it("does not send an offer during a touch swipe over its footer button",()=>{
 const f=fixture(),layout=canvasFormLayout(390,780),x=layout.footer.x+25,y=layout.footer.y+28;
 f.pointer("pointerdown",x,y);f.pointer("pointermove",x+50,y);f.pointer("pointerup",x+50,y);expect(f.onAction).not.toHaveBeenCalled();
 f.pointer("pointerdown",x,y);f.pointer("pointerup",x,y);expect(f.onAction).toHaveBeenCalledWith("send");f.form.close();
});

it("scrolls a long agreement by actual touch pan without activating a form action",()=>{
 const f=fixture(true);expect(f.inputs[0].style.left).not.toBe("-10000px");f.pointer("pointerdown",200,400);f.pointer("pointermove",200,180);f.pointer("pointerup",200,180);
 expect(f.inputs[0].style.left).toBe("-10000px");expect(f.onAction).not.toHaveBeenCalled();f.form.close();
});
