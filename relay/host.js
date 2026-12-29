// One video encoder for all relayed guests. Direct peers switch off this path
// when their first live WebRTC frame arrives.
;window.RumbleRelay={
 install({canvas,send,action,info,say,seats}){
  let cpuMask=0,selecting=false
  const players=new Map(),codec='avc1.42002a'
  let ws,link='',stream,encoder,forceKey=true,broken=false,raf=0,lastKey=0,lastJpeg=0,busy=false
  let interval=0,lastVideo=-Infinity,closed=false
  const signal=m=>{if(ws?.readyState===1)ws.send(JSON.stringify(m))}
  const tell=(p,m)=>signal({...m,n:p.n,id:p.id})
  const refresh=()=>{seats([...players.keys()].reduce((a,n)=>a|(1<<n),0));info.textContent=players.size?'Connected · '+[...players.keys()].map(n=>'P'+(n+1)).join(' '):''}
  function release(n){
   const p=players.get(n)
   players.delete(n);send(n,'');p?.pc?.close()
   if(!players.size){stream?.getTracks().forEach(t=>t.stop());stream=null}
   refresh()
  }
  function apply(p,m){
   if(players.get(p.n)!==p||!m||!Number.isSafeInteger(m.seq)||m.seq<=p.seq||
      typeof m.value!=='string'||!/^[A-Z_,]{0,96}$/.test(m.value))return
   p.seq=m.seq;send(p.n,m.value)
  }
  async function offer(p){
   if(!window.RTCPeerConnection||!canvas.captureStream)return
   try{
    const pc=p.pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'},{urls:'stun:stun.l.google.com:19302'}]})
    if(!stream)stream=canvas.captureStream(60)
    const track=stream.getVideoTracks()[0]
    track.contentHint='detail'
    const sender=pc.addTrack(track,stream)
    const channel=pc.createDataChannel('pad')
    channel.onmessage=e=>{if(typeof e.data==='string'&&e.data.length<=180)try{apply(p,JSON.parse(e.data))}catch{}}
    pc.onicecandidate=e=>{if(e.candidate)tell(p,{t:'ice',ice:e.candidate.toJSON()})}
    await pc.setLocalDescription(await pc.createOffer())
    tell(p,{t:'offer',sdp:pc.localDescription.sdp})
    const opts=sender.getParameters()
    if(opts.encodings?.length){
     opts.encodings[0].maxBitrate=8500000
     opts.encodings[0].maxFramerate=60
     await sender.setParameters(opts).catch(()=>{})
    }
   }catch{p.pc?.close()}
  }
  function stopEncoder(){
   if(encoder&&encoder.state!=='closed')encoder.close()
   encoder=null
  }
  function useJpeg(){
   broken=true;stopEncoder()
   for(const p of players.values())if(p.mode==='avc')tell(p,{t:'jpeg'})
  }
  // Browsers pause animation callbacks in a background tab. Push a snapshot
  // on every join even for a static selector, and use new source frames while
  // hidden so timer throttling cannot block updates during gameplay.
  function stopVideo(){
   clearInterval(interval);interval=0
   cancelAnimationFrame(raf);raf=0
   stopEncoder()
  }
  function schedule(){
   clearInterval(interval);interval=0
   cancelAnimationFrame(raf);raf=0
   if(ws?.readyState!==1)return
   if(![...players.values()].some(p=>p.mode==='jpeg'||(p.mode==='avc'&&!broken)))return stopEncoder()
   lastVideo=-Infinity
   if(document.hidden)interval=setInterval(()=>video(performance.now()),1000/60)
   else raf=requestAnimationFrame(paint)
   video(performance.now())
  }
  function paint(now){
   raf=requestAnimationFrame(paint)
   video(now)
  }
  function frame(){
   if(!document.hidden)return
   if(interval)video(performance.now())
   stream?.getVideoTracks()[0]?.requestFrame?.()
  }
  document.addEventListener('visibilitychange',schedule)
  function video(now){
   if(now-lastVideo<10||ws?.readyState!==1)return
   lastVideo=now
   let avc=false,jpeg=false
   for(const p of players.values()){
    if(p.mode==='avc'&&!broken)avc=true
    if(p.mode==='jpeg')jpeg=true
   }
   if(!avc)stopEncoder()
   if(!avc&&!jpeg)return stopVideo()
   if(ws.bufferedAmount>300000)return
   if(avc)try{
    if(!encoder){
     const current=encoder=new VideoEncoder({
      output(frame){
       if(current!==encoder||ws?.readyState!==1)return
       if(ws.bufferedAmount>300000){forceKey=true;return}
       const b=new Uint8Array(frame.byteLength+1)
       b[0]=frame.type==='key'?2:3
       frame.copyTo(b.subarray(1));ws.send(b)
      },error(){if(current===encoder)useJpeg()}
     })
     encoder.configure({codec,width:canvas.width,height:canvas.height,framerate:60,bitrate:6500000,
       latencyMode:'realtime',avc:{format:'annexb'}})
     forceKey=true
    }
    if(encoder.encodeQueueSize<2){
     const f=new VideoFrame(canvas,{timestamp:Math.round(now*1000)})
     const keyFrame=forceKey||now-lastKey>=1000
     if(keyFrame){forceKey=false;lastKey=now}
     try{encoder.encode(f,{keyFrame})}finally{f.close()}
    }
   }catch{useJpeg()}
   if(jpeg&&!busy&&now-lastJpeg>=65){
    busy=true;lastJpeg=now
    const target=ws
    canvas.toBlob(blob=>{
     busy=false
     if(blob&&target.readyState===1&&target.bufferedAmount<150000)target.send(new Blob([new Uint8Array([1]),blob]))
    },'image/jpeg',.85)
   }
  }
  async function receive(e){
   const m=JSON.parse(e.data),n=m.n,p=players.get(n)
   if(m.t==='ready'){
    signal({t:'mask',value:cpuMask,selecting});link=m.link;action.disabled=false;action.textContent='Copy invite link'
    say('Room ready. Copy the invite for your friends. Each CPU uses one slot.',5000)
   }else if(m.t==='retry')say('Retrying the guest connection…',0)
   else if(m.t==='join'){
    const next={n,id:m.id,seq:0,ice:[]}
    players.set(n,next);refresh();say('P'+(n+1)+' joined');offer(next)
   }else if(!p)return
   else if(m.t==='left'){release(n);say('P'+(n+1)+' left')}
   else if(m.t==='input')apply(p,m)
   else if(m.t==='route'){
    p.mode=m.mode
    if(m.mode==='avc'){
     if(broken)tell(p,{t:'jpeg'})
     forceKey=true
    }
    schedule()
   }else if(p.pc)try{
    if(m.t==='answer'){
     await p.pc.setRemoteDescription({type:'answer',sdp:m.sdp})
     for(const ice of p.ice.splice(0))await p.pc.addIceCandidate(ice)
    }else if(m.t==='ice'){
     if(p.pc.remoteDescription)await p.pc.addIceCandidate(m.ice)
     else if(p.ice.length<64)p.ice.push(m.ice)
    }
   }catch{}
  }
  function create(){
   action.disabled=true;action.textContent='Connecting…'
   say('Opening a private guest link…',0)
   ws=new WebSocket('ws://'+location.host+'/room-relay')
   ws.onmessage=receive
   ws.onclose=e=>{
    for(const n of players.keys())release(n)
    link='';ws=null;stopVideo()
    if(closed)return
    action.disabled=false;action.textContent='Retry room'
    say(e.reason||'Guest connection closed. Click Retry room.',6500)
   }
  }
  action.onclick=async()=>{
   if(!ws)return create()
   if(!link)return
   try{await navigator.clipboard.writeText(link);say('Invite copied · '+link,6000)}
   catch{window.prompt('Copy your private invite link',link)}
  }
  const close=()=>{closed=true;document.removeEventListener('visibilitychange',schedule);stopVideo();ws?.close()}
  window.addEventListener('pagehide',close)
  return {close,frame,slots(value,show=false){cpuMask=value;selecting=show;signal({t:'mask',value,selecting})}}
 }
};
