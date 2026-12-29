;(()=>{
 const key=new URLSearchParams(location.hash.slice(1)).get('room')
 const play=$('#go'),error=$('#error'),video=$('video'),screen=$('canvas')
 const ctx=screen.getContext('2d',{alpha:false})
 let socket,retries=0,timer,exiting=false
 splitControls(true);showKeys(false)
 $('#Y').parentElement.lastChild.textContent='2 / OK'
 $('#X').parentElement.lastChild.textContent='1 / Back'
 $('#START').parentElement.lastChild.textContent='Start'
 for(const [id,label] of Object.entries({A:'Guard',B:'Run',Y:'2',X:'1',START:'+'})){
  const b=$('[data-pad="'+id+'"]');b.textContent=label;b.setAttribute('aria-label',label)
 }
 video.muted=true
 lobby.hidden=false
 if(!key||!/^[\w-]{32}$/.test(key)){play.disabled=true;error.textContent='Ask the host for the full invite link.';return}
 function join(){
  if(socket)return
  play.disabled=true;error.textContent='Joining…'
  const ws=socket=new WebSocket('wss://'+location.host+'/play')
  ws.binaryType='arraybuffer'
  let seq=0,pc,channel,route='',decoder,needKey=true,drawing=false,jpegOnly=false,live=false
  const ice=[]
  let received=performance.now(),callback
  const signal=m=>{if(ws.readyState===1)ws.send(JSON.stringify(m))}
  const deadline=setTimeout(()=>{if(!live)ws.close(4020)},17000)
  // Some decoders accept the AVC setup but never produce a picture.
  // Keep the last picture visible until the backup transport has one.
  const watch=setInterval(()=>{
   if(performance.now()-received<4500)return
   if(route==='rtc'&&video.requestVideoFrameCallback)fallback()
   else if(route==='avc')jpeg()
  },1000)
  output=value=>{
   const m={t:'input',seq:++seq,value}
   if(channel?.readyState==='open'&&route==='rtc')try{channel.send(JSON.stringify(m));return}catch{}
   signal(m)
  }
  function show(){
   if(!live){
    live=true;clearTimeout(deadline);retries=0
    main.hidden=false;lobby.hidden=true
    say('P1 sets the rules. Press J to join at selection, then J to choose.',6500)
   }
   screen.hidden=route==='rtc';video.hidden=!screen.hidden
   info.textContent=route==='rtc'?'Connected':'Connected · Relay'
  }
  function stopDecoder(){
   if(decoder&&decoder.state!=='closed')decoder.close()
   decoder=null;needKey=true
  }
  function fallback(){
   if(socket!==ws||ws.readyState!==1)return
   const mode=jpegOnly||!window.VideoDecoder?'jpeg':'avc'
   if(mode===route)return
   stopDecoder();route=mode;received=performance.now();signal({t:'route',mode})
  }
  function jpeg(){jpegOnly=true;if(route!=='rtc')fallback()}
  function draw(frame,mode){
   if(socket===ws&&mode===route){
    const w=frame.displayWidth||frame.width,h=frame.displayHeight||frame.height
    if(screen.width!==w||screen.height!==h){screen.width=w;screen.height=h}
    ctx.drawImage(frame,0,0);received=performance.now()
    if(!live||screen.hidden)show()
   }
   frame.close()
  }
  async function frame(data){
   const type=new Uint8Array(data,0,1)[0],chunk=new Uint8Array(data,1)
   if(type===1&&route==='jpeg'&&!drawing){
    drawing=true
    try{draw(await createImageBitmap(new Blob([chunk],{type:'image/jpeg'})),'jpeg')}catch{}finally{drawing=false}
   }else if((type===2||type===3)&&route==='avc')try{
    if(type===3&&needKey)return
    if(!decoder){
     const current=decoder=new VideoDecoder({
      output:frame=>draw(frame,'avc'),error(){if(decoder===current)jpeg()}
     })
     decoder.configure({codec:'avc1.42002a',optimizeForLatency:true})
    }
    if(decoder.decodeQueueSize>12){stopDecoder();return}
    needKey=false
    decoder.decode(new EncodedVideoChunk({type:type===2?'key':'delta',timestamp:Math.round(performance.now()*1000),data:chunk}))
   }catch{jpeg()}
  }
  function direct(){
   if(socket!==ws||!video.videoWidth||video.readyState<2)return
   received=performance.now()
   if(route==='rtc')return
   stopDecoder();route='rtc';signal({t:'route',mode:route});show()
  }
  async function offer(m){
   if(!window.RTCPeerConnection||pc)return
   try{
    pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'},{urls:'stun:stun.l.google.com:19302'}]})
    pc.onicecandidate=e=>{if(e.candidate)signal({t:'ice',ice:e.candidate.toJSON()})}
    pc.ondatachannel=e=>{channel=e.channel;channel.onopen=channel.onclose=()=>{if(socket===ws)publish(true)}}
    pc.onconnectionstatechange=()=>{
     if(['failed','disconnected'].includes(pc.connectionState)){fallback();publish(true)}

    }
    pc.ontrack=e=>{
     if(socket!==ws)return
     const decoded=()=>{
      if(socket!==ws)return
      direct()
      callback=video.requestVideoFrameCallback(decoded)
     }
     if(video.requestVideoFrameCallback)callback=video.requestVideoFrameCallback(decoded)
     video.onplaying=direct;video.onwaiting=fallback
     video.srcObject=e.streams[0]||new MediaStream([e.track])
     video.play().catch(fallback)
    }
    await pc.setRemoteDescription({type:'offer',sdp:m.sdp})
    await pc.setLocalDescription(await pc.createAnswer())
    signal({t:'answer',sdp:pc.localDescription.sdp})
    for(const v of ice.splice(0))await pc.addIceCandidate(v)
   }catch{pc?.close();fallback()}
  }
  ws.onopen=()=>signal({t:'join',key})
  ws.onmessage=e=>{
   if(e.data instanceof ArrayBuffer)return void frame(e.data)
   const m=JSON.parse(e.data)
   if(m.t==='seat'){
    showRandom(m.selecting===true)
    seat.textContent='P'+(m.n+1);error.textContent='Waiting for video…';fallback()
   }else if(m.t==='selector')showRandom(m.selecting===true)
   else if(m.t==='jpeg')jpeg()
   else if(m.t==='offer')offer(m)
   else if(m.t==='ice'){
    if(pc?.remoteDescription)pc.addIceCandidate(m.ice).catch(()=>{})
    else if(ice.length<64)ice.push(m.ice)
   }
  }
  ws.onclose=e=>{
   clearTimeout(deadline);clearInterval(watch)
   if(callback!=null)video.cancelVideoFrameCallback?.(callback)
   socket=null;output=()=>{};showRandom(false);clearInputs();pc?.close();stopDecoder()
   video.onplaying=video.onwaiting=null;video.srcObject=null
   main.hidden=true;lobby.hidden=false;play.disabled=false
   if(exiting){error.textContent='';play.textContent='Rejoin game';return}
   if([4001,4002,4003,4004].includes(e.code)){error.textContent=e.reason||'The host closed this room.';return}
   if(++retries<=3){
    error.textContent='Reconnecting…';play.disabled=true
    timer=setTimeout(join,1000*retries)
   }else error.textContent='Unable to reach the host. Ask for a fresh invite link.'
  }
 }
 $('#join').onsubmit=e=>{e.preventDefault();exiting=false;retries=0;clearTimeout(timer);join()}
 action.onclick=()=>{exiting=true;clearInputs();socket?.close()}
 window.addEventListener('pagehide',()=>{exiting=true;clearTimeout(timer);socket?.close()})
})()
