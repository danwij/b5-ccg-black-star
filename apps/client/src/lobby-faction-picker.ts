/** Canvas modal with an invisible native keyboard/accessibility bridge. */
export function requestLobbyFaction(background:HTMLElement):Promise<string|null>{
 return new Promise(resolve=>{
  const canvas=document.createElement('canvas'),bridge=document.createElement('div');
  const races=['Human','Narn','Centauri','Minbari','Non-Aligned'];
  Object.assign(canvas.style,{position:'absolute',inset:'0',zIndex:'20',touchAction:'none'});
  Object.assign(bridge.style,{position:'absolute',width:'1px',height:'1px',overflow:'hidden',clipPath:'inset(50%)'});
  bridge.setAttribute('role','dialog');bridge.setAttribute('aria-modal','true');bridge.setAttribute('aria-label','Choose your faction');
  const previous=background.getAttribute('aria-hidden'),focus=document.activeElement as HTMLElement|null;
  background.setAttribute('aria-hidden','true');document.body.append(canvas,bridge);
  let done=false,selected=0,rects:Array<{x:number;y:number;w:number;h:number}>=[],down=-1;
  const close=(race:string|null)=>{if(done)return;done=true;canvas.remove();bridge.remove();window.removeEventListener('resize',draw);window.removeEventListener('keydown',key,true);if(previous===null)background.removeAttribute('aria-hidden');else background.setAttribute('aria-hidden',previous);focus?.isConnected&&focus.focus();resolve(race);};
  const buttons=[...races,'Cancel'].map((race,i)=>{const button=document.createElement('button');button.textContent=race;button.onclick=()=>close(races[i]??null);button.onfocus=()=>{selected=i;draw();};bridge.append(button);return button;});
  function draw(){const width=window.innerWidth,height=window.innerHeight,dpr=devicePixelRatio||1,w=Math.min(400,width-24),h=Math.min(390,height-24),x=(width-w)/2,y=(height-h)/2,pitch=(h-60)/6;
   canvas.width=width*dpr;canvas.height=height*dpr;canvas.style.width=`${width}px`;canvas.style.height=`${height}px`;const c=canvas.getContext('2d')!;c.scale(dpr,dpr);c.fillStyle='#000b';c.fillRect(0,0,width,height);c.fillStyle='#102b32';c.fillRect(x,y,w,h);c.font='bold 20px Georgia';c.fillStyle='#f4e7c5';c.fillText('Choose your faction',x+16,y+30);
   rects=buttons.map((button,i)=>{const r={x:x+12,y:y+48+i*pitch,w:w-24,h:pitch-4};c.fillStyle='#3d5c49';c.fillRect(r.x,r.y,r.w,r.h);if(i===selected){c.strokeStyle='#f4e7c5';c.strokeRect(r.x+1,r.y+1,r.w-2,r.h-2);}c.fillStyle='#fff';c.font='16px Arial';c.fillText(button.textContent!,r.x+12,r.y+r.h/2+6);return r;});
  }
  function key(e:KeyboardEvent){if(e.isComposing)return;if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();close(null);}if(e.key==='Tab'){e.preventDefault();e.stopImmediatePropagation();buttons[(selected+(e.shiftKey?-1:1)+buttons.length)%buttons.length].focus();}}
  const hit=(e:PointerEvent)=>{const r=canvas.getBoundingClientRect();return rects.findIndex(b=>e.clientX-r.left>=b.x&&e.clientX-r.left<b.x+b.w&&e.clientY-r.top>=b.y&&e.clientY-r.top<b.y+b.h);};
  canvas.onpointerdown=e=>{down=hit(e);canvas.setPointerCapture(e.pointerId);};canvas.onpointerup=e=>{const index=hit(e);if(index>=0&&index===down)close(races[index]??null);down=-1;};canvas.onpointercancel=()=>{down=-1;};
  window.addEventListener('resize',draw);window.addEventListener('keydown',key,true);draw();buttons[0].focus();
 });
}
