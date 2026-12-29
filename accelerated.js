'use strict'
const canvas=$('canvas'),ctx=canvas.getContext('2d',{alpha:false,desynchronized:true})
main.hidden=canvas.hidden=false
const speed=document.createElement('output')
speed.id='pace';speed.title='Distinct frames drawn in this tab per second over the last 5 seconds.'
speed.setAttribute('aria-live','off');seat.after(speed)
speed.textContent='Starting'
splitControls(true);
showKeys(false);
$('#Y').parentElement.lastChild.textContent='2 / OK';
$('#X').parentElement.lastChild.textContent='1 / Back';
$('#START').parentElement.lastChild.textContent='Start';
for(const [id,label] of Object.entries({A:'Guard',B:'Run',Y:'2',X:'1',START:'+'})){
 const b=$('[data-pad="'+id+'"]');b.textContent=label;b.setAttribute('aria-label',label)
}
const masks={D_LEFT:8,D_RIGHT:4,D_UP:2,D_DOWN:1,Y:256,X:512,Z:128,A:2048,B:1024,START:16,L:4096}
const socket=new WebSocket('ws://'+location.host+'/play')
const resetButton=$('#reset')
resetButton.disabled=action.disabled=true
say('Starting Pokémon Rumble…',0)
let phase=0,cpuMask=0
const tell=msg=>{if(socket.readyState===1)socket.send(msg)}
let room,ready=false,seq=0,latest=0,active=0,pending=null,raf=0,total=0
const queue=[],samples=[]
function send(n,s){
 if(!ready||socket.readyState!==1)return
 const v=s.split(',').reduce((mask,key)=>mask|(masks[key]||0),0)
 socket.send(n+' '+v)
}
output=s=>send(0,s)
function draw(){
 raf=0
 const image=queue.shift()
 if(!image)return
 ctx.drawImage(image,0,0,canvas.width,canvas.height)
 image.close()
 total++
 if(!ready){
  ready=true
  room=RumbleRelay.install({canvas,send,action,info,say,seats:n=>tell('seats '+n)})
  room.slots(cpuMask,phase===1)
  action.disabled=resetButton.disabled=false
  say('')
 }
 if(queue.length)raf=requestAnimationFrame(draw)
}
async function decode(blob,id){
 active++
 try{
  const frame=await createImageBitmap(blob)
  if(id<=latest||socket.readyState!==1){frame.close();return}
  latest=id
  while(queue.length>=3)queue.shift().close()
  queue.push(frame)
  if(document.hidden){
   cancelAnimationFrame(raf)
   while(queue.length>1)queue.shift().close()
   draw();room?.frame?.()
  }else if(!raf)raf=requestAnimationFrame(draw)
 }catch{if(!ready)say('Could not decode video. Please open in Chrome.',0)}
 finally{
  active--
  if(pending){const next=pending;pending=null;decode(next,++seq)}
 }
}
socket.onmessage=e=>{
 if(typeof e.data==='string'){
  const [step,mask,size,num]=e.data.split(' ').map(Number)
  phase=step;cpuMask=mask;showRandom(step===1);room?.slots(mask,step===1)
  canvas.style.cursor=step===0?'pointer':'default'
  canvas.setAttribute('aria-label',step===0?'Battle setup. Party size '+size+'. CPU opponents '+num+'. Use arrows, then J.':({1:'Choose your party of '+size+' in order. J to pick, R for a random party, K to undo, Enter to start.',3:'Entering arena',4:'Battle Royale'})[step])
  return
 }
 if(active>=2){pending=e.data;return}
 decode(e.data,++seq)
}
canvas.addEventListener('click',e=>{
 if(!ready||phase!==0)return
 const r=canvas.getBoundingClientRect(),scale=Math.min(r.width/1280,r.height/960)
 const x=(e.clientX-r.left-r.width/2)/scale+640,y=(e.clientY-r.top-r.height/2)/scale+480
 if(y>=660&&y<=766&&x>=292&&x<=988)tell('choose')
 if(x<210||x>1070)return
 const dir=x<800&&x>590?-1:1
 for(let n=0;n<2;n++)if(y>=428+n*112&&y<=522+n*112)tell('option '+n+' '+dir)
})
resetButton.textContent='Battle setup'
resetButton.title='Return everyone to the mode menu and choose again'
resetButton.onclick=()=>{
 clearInputs();socket.send('reset')
 say('')
}
let sent=0
const meter=setInterval(()=>{
 if(!ready)return
 const now=performance.now()
 samples.push([now,total])
 while(samples.length>2&&now-samples[1][0]>=4800)samples.shift()
 const [then,n]=samples[0]
 if(now-then>1400)speed.textContent=(phase===0)?'Menu':total===n?'Static':((total-n)*1000/(now-then)).toFixed(1)+' FPS'
 if(socket.readyState===1)socket.send('draws '+(total-sent))
 sent=total
},500)
socket.onclose=e=>{
 ready=false;showRandom(false);room?.close()
 clearInterval(meter)
 speed.textContent='Offline'
 action.disabled=resetButton.disabled=true
 say(e.reason||'Connection lost. Reopen Play Free-for-all.command and reload this page.',0)
}
window.addEventListener('pagehide',()=>socket.close())
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload()})
