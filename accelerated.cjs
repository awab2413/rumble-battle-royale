'use strict'
const fs=require('node:fs'),http=require('node:http'),path=require('node:path')
const {spawn}=require('node:child_process')
const {WebSocketServer}=require('ws')
const address='127.0.0.1',port=4324,host=address+':'+port,origin='http://'+host
const game=path.resolve(__dirname,'../../Pokemon Rumble.wad')
const runner=path.resolve(__dirname,'accelerator/run')
const routes=new Map([['/','play.html'],['/accelerated.js','accelerated.js'],['/relay-host.js','relay/host.js']])
for(const item of [game,runner,...routes.values()])fs.accessSync(path.resolve(__dirname,item),fs.constants.R_OK)
const app=http.createServer((req,res)=>{
 const file=routes.get(req.url)
 if(req.headers.host!==host||!file||!['GET','HEAD'].includes(req.method))return res.writeHead(404).end()
 res.writeHead(200,{'Content-Type':file.endsWith('.html')?'text/html; charset=utf-8':'text/javascript',
  'X-Content-Type-Options':'nosniff','Cache-Control':'no-store','X-Frame-Options':'DENY',
  'Cross-Origin-Resource-Policy':'same-origin','X-Rumble-Player':'local-hd'})
 if(req.method==='HEAD')return res.end()
 fs.createReadStream(path.resolve(__dirname,file)).on('error',()=>res.destroy()).pipe(res)
})
require('./relay/relay.cjs').attach(app)
const wss=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:100})
app.on('upgrade',(req,sock,head)=>{
 if(req.url==='/room-relay')return
 if(req.url!=='/play'||req.headers.host!==host||req.headers.origin!==origin||req.socket.remoteAddress!==address)return sock.destroy()
 wss.handleUpgrade(req,sock,head,start)
})
let current=null
function start(ws){
 if(current)return ws.close(4001,'The game is already open. Use the first tab or close it and reload here.')
 ws._socket.setNoDelay(true)
 const helper=current=spawn(runner,[game],{stdio:['pipe','pipe','inherit','pipe'],env:{...process.env,RUMBLE_STATUS:'1'}})
 const status=require("node:readline").createInterface({input:helper.stdio[3]})
 status.on('line',line=>{
  if(ws.readyState===1&&/^[0-4] [0-9]{1,2} [1-3] [0-3]$/.test(line))ws.send(line)
 })
 let tail=Buffer.alloc(0),previous=null,frames=0,unique=0,since=performance.now(),draws=0,alive=true
 const stop=()=>{
  if(current!==helper)return
  current=null
  helper.stdin.end('quit\n')
  setTimeout(()=>{if(helper.exitCode===null&&!helper.signalCode)helper.kill('SIGKILL')},1200).unref()
 }
 const timer=setInterval(()=>{
  if(ws.readyState!==1||!alive)return ws.terminate()
  alive=false;ws.ping()
 },10000)
 ws.on('pong',()=>alive=true)
 ws.once('close',()=>{clearInterval(timer);stop()})
 ws.on('error',()=>ws.terminate())
 helper.stdin.on('error',()=>{})
 helper.once('error',e=>{console.error(e);ws.close(4010,'Unable to start the graphics helper. Check server-hd.log.')})
 helper.once('exit',(code,signal)=>{
  if(current!==helper)return
  current=null
  console.error('Helper exited',code,signal)
  ws.close(4010,'The graphics helper stopped. Reload to restart.')
 })
 ws.on('message',(data,binary)=>{
  if(binary||current!==helper)return
  const cmd=data.toString()
  if(cmd==='reset'||cmd==='choose'||/^option [01] -?1$/.test(cmd)||/^seats [0-9]{1,2}$/.test(cmd)||(/^[0-3] [0-9]{1,4}$/.test(cmd)&&Number(cmd.slice(2))<8192))helper.stdin.write(cmd+'\n')
  if(/^draws [0-9]{1,4}$/.test(cmd))draws+=Number(cmd.slice(6))
 })
 helper.stdout.on('data',chunk=>{
  if(ws.readyState!==1)return
  tail=tail.length?Buffer.concat([tail,chunk]):chunk
  while(tail.length>=4){
   const len=tail.readUInt32LE()
   if(!len||len>8*1024*1024){ws.close(4011,'Invalid frame from the graphics helper.');return}
   if(tail.length<4+len)break
   const frame=tail.subarray(4,4+len)
   tail=tail.subarray(4+len)
   frames++
   if(!previous||!previous.equals(frame)){
    unique++
    if(ws.bufferedAmount<524288){ws.send(frame,{binary:true,compress:false});previous=frame}
   }
   const now=performance.now(),elapsed=(now-since)/1000
   if(elapsed>=5){
    console.log('Frames/s over '+elapsed.toFixed(1)+'s: supplied '+(frames/elapsed).toFixed(1)+' distinct '+(unique/elapsed).toFixed(1)+' browser draws '+draws)
    frames=unique=draws=0;since=now
   }
  }
 })
}
for(const sig of ['SIGINT','SIGTERM','SIGHUP'])process.once(sig,()=>process.exit(0))
process.once('exit',()=>current?.kill('SIGKILL'))
app.listen(port,address,()=>console.log('Local Rumble player '+origin))
