'use strict'
// This public server has no file routing or connection to the host HTTP API.
const {WebSocketServer,WebSocket}=require('ws')
const http=require('node:http'),fs=require('node:fs'),path=require('node:path')
const {randomBytes}=require('node:crypto'),{spawn}=require('node:child_process')
const addr='127.0.0.1',send=(s,x)=>{if(s.readyState===1)s.send(JSON.stringify(x))}
const token=()=>randomBytes(24).toString('base64url')
function page(){
 const get=p=>fs.readFileSync(path.resolve(__dirname,p),'utf8')
 return Buffer.from(get('../ui.html')
  .replace('/*PEERJS*/','').replace('/*SHARED*/',()=>get('../common.js'))
  .replace('/*MODE*/',()=>get('guest.js'))
  .replace('width="876"','width="640"').replace('Enter the room code from your host','Join the Battle Royale')
  .replace('id="join"','id="join" class="invited"').replace('autocomplete="off" required','autocomplete="off" hidden')
  .replace('>Join</button>','>Join game</button>').replace('Create room','Leave'))
}
const validButtons=/^(?:(?:D_(?:LEFT|RIGHT|UP|DOWN)|[XYABZL]|START)(?:,|$)){0,12}$/
function signal(m,kind){
 if(m.t==='ice'&&m.ice&&typeof m.ice.candidate==='string'&&m.ice.candidate.length<2048)
  return {t:'ice',ice:{candidate:m.ice.candidate,sdpMid:String(m.ice.sdpMid??'0').slice(0,8),sdpMLineIndex:Number(m.ice.sdpMLineIndex)||0}}
 if(m.t===kind&&typeof m.sdp==='string'&&m.sdp.length<40000)return {t:kind,sdp:m.sdp}
}
function attach(server){
 const local=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:4<<20})
 let active=null
 server.on('upgrade',(req,sock,head)=>{
  if(req.url!=='/room-relay')return
  const host=addr+':'+server.address().port
  if(req.socket.remoteAddress!==addr||req.headers.host!==host||req.headers.origin!=='http://'+host)return sock.destroy()
  local.handleUpgrade(req,sock,head,owner=>{
   if(active&&active.readyState===1)return owner.close(4000,'Close the other hosting tab first.')
   active=owner
   openRoom(owner)
  })
 })
 server.on('close',()=>active?.terminate())
 return {stop:()=>active?.terminate()}
}
function openRoom(owner){
 const key=token(),marker=token(),html=page(),seats=new Map()
 let cpuMask=0,selecting=false,link,proc,stopped=false,ready=false,tries=0,limit,retry
 const ws=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:49152})
 const pub=http.createServer((req,res)=>{
  if(!link||req.headers.host!==link.host||req.url!=='/'||!['GET','HEAD'].includes(req.method))return res.writeHead(404).end()
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Length':html.length,'Cache-Control':'no-store',
    'X-Frame-Options':'DENY','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Rumble-Guest':marker,
    'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src blob:; connect-src wss://"+link.host+"; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"})
  res.end(req.method==='HEAD'?undefined:html)
 })
 pub.maxConnections=42
 pub.on('upgrade',(q,socket,head)=>{
  if(!link||q.url!=='/play'||q.headers.host!==link.host||q.headers.origin!==link.origin||ws.clients.size>=14)return socket.destroy()
  ws.handleUpgrade(q,socket,head,guest=>{
   let n=0,deadline=setTimeout(()=>guest.terminate(),9000),packets=0,since=Date.now(),last=0
   guest.alive=true
   guest.on('pong',()=>guest.alive=true)
   guest.on('error',()=>guest.terminate())
   guest.on('message',(data,binary)=>{
    if(binary||guest.readyState!==1)return guest.close(4002)
    if(Date.now()-since>1000){packets=0;since=Date.now()}
    if(++packets>180)return guest.close(4002)
    let m;try{m=JSON.parse(data)}catch{return guest.close(4002)}
    if(!m||typeof m.t!=='string')return guest.close(4002)
    if(!n){
     if(m.t!=='join'||m.key!==key||!ready)return guest.close(4001,'This invite is invalid or expired.')
     clearTimeout(deadline)
     n=[1,2,3].find(i=>!seats.has(i)&&!(cpuMask&(1<<i)))
     if(!n)return guest.close(4003,'No open slots. Ask the host to remove a CPU or free a seat.')
     guest.serial=token()
     seats.set(n,guest)
     send(guest,selecting?{t:'seat',n,selecting}:{t:'seat',n})
     return send(owner,{t:'join',n,id:guest.serial})
    }
    if(m.t==='input'&&typeof m.value==='string'&&validButtons.test(m.value)&&Number.isSafeInteger(m.seq)&&m.seq>last){
     last=m.seq;send(owner,{t:'input',n,value:m.value,seq:last})
    }else if(m.t==='route'&&['rtc','jpeg','avc'].includes(m.mode)){
     guest.route=m.mode;send(owner,{t:'route',n,mode:m.mode})
    }else{
     const msg=signal(m,'answer')
     if(msg)send(owner,{...msg,n})
    }
   })
   guest.on('close',()=>{
    clearTimeout(deadline)
    if(n&&seats.get(n)===guest){seats.delete(n);send(owner,{t:'left',n})}
   })
  })
 })
 owner.on('message',(b,binary)=>{
  if(binary){
   if(b.length<3||![1,2,3].includes(b[0]))return
   for(const guest of seats.values()){
    if(guest.readyState!==1)continue
    if(b[0]===1&&guest.route==='jpeg'&&guest.bufferedAmount<200000)guest.send(b)
    if((b[0]===2||b[0]===3)&&guest.route==='avc'){
     if(guest.bufferedAmount>320000){guest.skip=true;continue}
     if(b[0]===2)guest.skip=false
     if(!guest.skip)guest.send(b)
    }
   }
   return
  }
  let m;try{m=JSON.parse(b)}catch{return}
  if(m?.t==='mask'&&Number.isInteger(m.value)){
   cpuMask=m.value&14
   if(typeof m.selecting==='boolean'&&selecting!==m.selecting){
    selecting=m.selecting
    for(const guest of seats.values())send(guest,{t:'selector',selecting})
   }
   return
  }
  const guest=seats.get(m?.n)
  if(!guest||m.id!==guest.serial)return
  if(m.t==='jpeg')return send(guest,{t:'jpeg'})
  const msg=signal(m,'offer')
  if(msg)send(guest,msg)
 })
 function fail(reason){if(!stopped)owner.close(4010,reason);cleanup()}
 function cleanup(){
  if(stopped)return
  stopped=true
  clearInterval(beat);clearTimeout(limit);clearTimeout(retry)
  process.removeListener('exit',kill)
  for(const guest of ws.clients)guest.close(4004,'The host closed this room.')
  kill();pub.close();pub.closeAllConnections()
 }
 const kill=()=>{if(proc&&proc.exitCode===null)proc.kill('SIGTERM')}
 process.once('exit',kill)
 owner.on('close',cleanup)
 owner.on('error',()=>owner.terminate())
 owner.alive=true;owner.on('pong',()=>owner.alive=true)
 const beat=setInterval(()=>{
  for(const s of [owner,...ws.clients])if(s.readyState===1){
   if(!s.alive)s.terminate()
   else{s.alive=false;s.ping()}
  }
 },12000)
 function start(){
  if(stopped)return
  ++tries;link=null
  const child=proc=spawn('/opt/homebrew/bin/cloudflared',['tunnel','--no-autoupdate','--protocol','http2','--url','http://'+addr+':'+pub.address().port],{stdio:['ignore','pipe','pipe']})
  child.once('error',()=>fail('Could not start cloudflared.'))
  child.once('exit',()=>{if(!stopped&&proc===child)fail('The guest tunnel closed. Make a new room.')})
  let log=''
  const read=b=>{
   if(stopped||proc!==child||link)return
   log=(log+b).slice(-5000)
   const origin=log.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i)?.[0]
   if(!origin)return
   const target=link=new URL(origin)
   async function check(){
    if(stopped||child!==proc)return
    try{
     const r=await fetch(target,{method:'HEAD',redirect:'error',signal:AbortSignal.timeout(4400)})
     if(r.status===200&&r.headers.get('x-rumble-guest')===marker&&child===proc&&!stopped){
      clearTimeout(limit);ready=true
      send(owner,{t:'ready',link:target.origin+'/#room='+key})
      return
     }
    }catch{}
    if(!stopped&&proc===child)retry=setTimeout(check,1600)
   }
   retry=setTimeout(check,3900)
  }
  child.stderr.on('data',read);child.stdout.on('data',read)
  limit=setTimeout(()=>{
   if(stopped||ready)return
   if(tries>=2)return fail('The guest service is unreachable. Click Retry room.')
   clearTimeout(retry);kill();send(owner,{t:'retry'});start()
  },26000)
 }
 pub.on('error',()=>fail('Could not open the guest socket.'))
 pub.listen(0,addr,start)
}
module.exports={attach}
