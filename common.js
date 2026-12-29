const $=s=>document.querySelector(s), main=$('main'), note=$('#note'), action=$('#action'), info=$('#info'), lobby=$('#lobby'), seat=$('#seat');

let timeout,output=()=>{}, old='',pressed=new Map(),pad=[];
function say(s,ms=3500){clearTimeout(timeout);note.textContent=s;note.hidden=!s;if(ms)timeout=setTimeout(()=>note.hidden=true,ms)}
const starts=new Map(),releases=new Map();
const keys={KeyJ:'Y',KeyK:'X',KeyL:'A',ArrowUp:'D_UP',ArrowLeft:'D_LEFT',ArrowDown:'D_DOWN',ArrowRight:'D_RIGHT',KeyW:'D_UP',KeyA:'D_LEFT',KeyS:'D_DOWN',KeyD:'D_RIGHT',Digit1:'X',Digit2:'Y',KeyZ:'X',KeyX:'Y',Space:'A',KeyC:'B',ShiftLeft:'B',ShiftRight:'B',Enter:'START',Equal:'START',Minus:'L'};
const randomParty=$('#randomParty');
function releaseRandom(){
  clearTimeout(releases.get('randomParty'));
  releases.delete('randomParty');
  if(pressed.delete('randomParty'))publish();
}
function showRandom(visible){
  randomParty.hidden=!visible;
  main.classList.toggle('selecting',visible);
  if(!visible)releaseRandom();
}
function randomize(){
  if(main.hidden||randomParty.hidden||pressed.has('randomParty'))return;
  pressed.set('randomParty','Z');publish();
  releases.set('randomParty',setTimeout(releaseRandom,150));
}
randomParty.onclick=randomize;
function publish(force=false){
  let state=[...new Set([...pressed.values(),...pad])].sort().join(',');
  if(state===old&&!force)return;old=state;output(state);
  for(const k of document.querySelectorAll('kbd'))k.classList.toggle('down',k.id==='move'?state.includes('D_'):state.split(',').includes(k.id));
}
function clearInputs(){for(const t of releases.values())clearTimeout(t);releases.clear();pressed.clear();pad=[];publish(true)}
function full(){(document.fullscreenElement?document.exitFullscreen():document.documentElement.requestFullscreen()).catch(()=>say('Use your browser’s fullscreen command.'))}
$('#expand').onclick=full;
onkeydown=e=>{
  if(main.hidden||e.metaKey||e.ctrlKey||e.altKey)return;
  if(main.classList.contains('arena')){
   if(/^Key[WASDJKL]$/.test(e.code))showKeys(false);
   if(e.code.startsWith('Arrow')||['KeyZ','KeyX'].includes(e.code))showKeys(true);
  }
  if(e.code==='KeyR'&&!randomParty.hidden){
    e.preventDefault();if(!e.repeat)randomize();return;
  }
  if(e.code==='KeyF'&&!e.repeat)full();
  if(keys[e.code]){e.preventDefault();if(!e.repeat){clearTimeout(releases.get(e.code));starts.set(e.code,performance.now());pressed.set(e.code,keys[e.code]);publish()}}
};
onkeyup=e=>{
  if(!pressed.has(e.code))return;
  const delay=65-(performance.now()-starts.get(e.code));
  const release=()=>{if(pressed.delete(e.code))publish()};
  if(delay>0)releases.set(e.code,setTimeout(release,delay));else release();
};
onblur=clearInputs;
function poll(){
  if(!main.hidden&&document.hasFocus()){
    const gp=navigator.getGamepads?.()[0];pad=[];
    if(gp){
      for(const [i,k] of Object.entries({0:'Y',1:'X',2:'A',3:'B',4:'B',5:'A',8:'L',9:'START',12:'D_UP',13:'D_DOWN',14:'D_LEFT',15:'D_RIGHT'}))if(gp.buttons[i]?.pressed)pad.push(k);
      const [x,y]=gp.axes;if(Math.abs(x)>.5)pad.push(x<0?'D_LEFT':'D_RIGHT');if(Math.abs(y)>.5)pad.push(y<0?'D_UP':'D_DOWN');
    }
    publish();
  } requestAnimationFrame(poll)
}poll();

function showKeys(arrows){
 const set=arrows?['Arrows','X','Z']:['WASD','J','K'];
 ['move','Y','X'].forEach((k,i)=>{const el=$('#'+k);if(el&&el.textContent!==set[i])el.textContent=set[i]})
}
function splitControls(on){
 main.classList.toggle('arena',on);
 for(const btn of touch.querySelectorAll('[data-pad]')){
  const k=btn.dataset.pad;
  const text=on?{Y:'X',X:'Z',A:'Dodge',START:'Start'}:{Y:'2',X:'1',A:'A',START:'+'};
  btn.textContent=text[k];btn.setAttribute('aria-label',on?{Y:'Move 1 or ready',X:'Move 2 or back',A:'Dodge or random',START:'Start'}[k]:text[k])
 }
}
const touch=document.createElement('div');
touch.id='touch';
touch.innerHTML='<div id="stick" aria-label="Move"><i></i></div><div class="buttons"><button data-pad="A">Guard</button><button data-pad="B">Run</button><button data-pad="START">+</button><button data-pad="X">1</button><button data-pad="Y">2</button></div>';
$('article').append(touch);
const stick=$('#stick');
let drag=null;
function steer(e){
 if(drag!==e.pointerId)return;
 const r=stick.getBoundingClientRect();
 let x=(e.clientX-r.left-r.width/2)/(r.width*.35),y=(e.clientY-r.top-r.height/2)/(r.height*.35);
 const length=Math.max(1,Math.hypot(x,y));x/=length;y/=length;
 stick.firstChild.style.transform='translate('+x*83+'%,'+y*83+'%)';
 pressed.delete('horizontal');pressed.delete('vertical');
 if(Math.abs(x)>.38)pressed.set('horizontal',x>0?'D_RIGHT':'D_LEFT');
 if(Math.abs(y)>.38)pressed.set('vertical',y>0?'D_DOWN':'D_UP');
 publish();
}
stick.onpointerdown=e=>{if(drag!==null)return;drag=e.pointerId;stick.setPointerCapture(drag);steer(e)};
stick.onpointermove=steer;
window.addEventListener('blur',()=>{
 drag=null;stick.firstChild.style.transform='';
 for(const b of touch.querySelectorAll('button'))b.classList.remove('held')
});
stick.onlostpointercapture=e=>{if(e.pointerId!==drag)return;drag=null;stick.firstChild.style.transform='';pressed.delete('horizontal');pressed.delete('vertical');publish()};
for(const b of touch.querySelectorAll('button')){
 b.onpointerdown=e=>{e.preventDefault();b.setPointerCapture(e.pointerId);pressed.set('t'+e.pointerId,b.dataset.pad);b.classList.add('held');publish()};
 b.onlostpointercapture=e=>{pressed.delete('t'+e.pointerId);b.classList.remove('held');publish()};
}
