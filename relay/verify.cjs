'use strict'
// Manual end-to-end probe. Opens a temporary public room with synthetic frames.
const assert=require('node:assert/strict'),{WebSocket}=require('ws'),http=require('node:http'),{once}=require('node:events')
const srv=http.createServer((req,res)=>res.writeHead(404).end())
const relay=require('./relay.cjs').attach(srv)
const timeout=setTimeout(()=>{console.error('Relay timed out');process.exit(1)},85000)
function socket(url,origin){
 const ws=new WebSocket(url,{origin})
 let notify
 const q=[]
 ws.on('error',err=>console.error(err.message))
 ws.on('message',(buf,bin)=>{q.push(bin?buf:JSON.parse(buf));notify?.()})
 ws.read=async()=>{if(!q.length)await new Promise(r=>notify=r);return q.shift()}
 ws.write=x=>ws.send(JSON.stringify(x))
 return ws
}
async function test(){
 srv.listen(0,'127.0.0.1');await once(srv,'listening')
 const host='127.0.0.1:'+srv.address().port
 const owner=socket('ws://'+host+'/room-relay','http://'+host)
 const ready=async()=>{while(true){const m=await owner.read();if(m.t==='ready')return new URL(m.link)}}
 const url=await ready()
 console.log('Public HTTPS ready')
 const key=new URLSearchParams(url.hash.slice(1)).get('room')
 assert.equal(key.length,32)
 const html=await (await fetch(url.origin)).text()
 assert.ok(html.includes('Join game')&&!html.includes(key))
 for(const path of ['/game.wad','/select.sav','/server.cjs','/room-relay'])assert.equal((await fetch(url.origin+path)).status,404)
 console.log('No game, save, local API or server files exposed')
 async function guest(k){
  const w=socket('wss://'+url.host+'/play',url.origin)
  await once(w,'open');w.write({t:'join',key:k})
  return w
 }
 assert.equal((await once(await guest('x'.repeat(32)),'close'))[0],4001)
 console.log('Unauthorized key rejected')
 const peers=[]
 for(let n=1;n<=3;n++){
  const g=await guest(key)
  peers.push(g)
  const seat=await g.read();assert.deepEqual(seat,{t:'seat',n})
  const join=await owner.read()
  assert.equal(join.n,n);assert.equal(join.t,'join')
  g.write({t:'route',mode:n===1?'jpeg':'avc'})
  assert.equal((await owner.read()).t,'route')
  g.write({t:'input',value:'D_LEFT,Y',seq:1,n:99})
  assert.deepEqual(await owner.read(),{t:'input',value:'D_LEFT,Y',seq:1,n})
  owner.write({t:'offer',n,id:join.id,sdp:'test'})
  assert.deepEqual(await g.read(),{t:'offer',sdp:'test'})
  g.write({t:'answer',sdp:'reply'})
  assert.deepEqual(await owner.read(),{t:'answer',n,sdp:'reply'})
 }
 assert.equal((await once(await guest(key),'close'))[0],4003)
 console.log('Three public WSS guests, controls, signaling and seat limits verified')
 for(const id of [1,2,3])owner.send(Buffer.from([id,5,5,5]))
 assert.equal((await peers[0].read())[0],1)
 for(const w of peers.slice(1)){
  assert.equal((await w.read())[0],2);assert.equal((await w.read())[0],3)
 }
 console.log('JPEG, AVC key and delta routing verified')
 for(const p of peers)p.close()
 for(const p of peers)assert.equal((await owner.read()).t,'left')
 owner.close();await once(owner,'close')
 console.log('All guests disconnected')
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>{clearTimeout(timeout);relay.stop();srv.close()})
