'use strict'
// Exercise setup, one CPU and a random three-toy team without opening a port.
const {spawn}=require('node:child_process')
const path=require('node:path')
const readline=require('node:readline')
const helper=spawn('./accelerator/run',[path.resolve(__dirname,'../../Pokemon Rumble.wad')],{
  cwd:__dirname,env:{...process.env,RUMBLE_STATUS:'1'},stdio:['pipe','pipe','inherit','pipe']
})
let stage=0
const deadline=setTimeout(()=>helper.kill('SIGKILL'),60000)
const send=s=>{if(helper.stdin.writable)helper.stdin.write(s+'\n')}
helper.stdin.on('error',()=>{})
// Drive the test from actual video frames, including during shader compilation.
let frame=0,remaining=0,header=Buffer.alloc(4),offset=0
helper.stdout.on('data',chunk=>{
  let i=0
  while(i<chunk.length){
    if(!remaining){
      const n=Math.min(4-offset,chunk.length-i)
      chunk.copy(header,offset,i,i+n)
      offset+=n;i+=n
      if(offset<4)break
      remaining=header.readUInt32LE();offset=0
    }
    const n=Math.min(remaining,chunk.length-i)
    i+=n;remaining-=n
    if(remaining||stage!==2)continue
    frame++
    if(frame===35)send('0 128')
    if(frame===45)send('0 0')
    if(frame>=150 && frame%90===60)send('0 16')
    if(frame>=150 && frame%90===70)send('0 0')
  }
})
readline.createInterface({input:helper.stdio[3]}).on('line',line=>{
  const [phase,mask,size,cpus]=line.split(' ').map(Number)
  if(!stage && phase===0){
    stage=1
    send('option 0 -1\noption 1 1\nchoose')
  }else if(stage===1 && phase===1 && mask===8 && size===3 && cpus===1){
    stage=2

  }else if(stage===2 && phase===3)stage=3
  else if(stage===3 && phase===4){
    stage=4
    send('quit')
  }
})
helper.on('exit',code=>{
  clearTimeout(deadline)
  if(code===0&&stage===4)console.log('PASS. Random party and CPU entered the arena.')
  else {console.error('Selector test failed at step',stage,'Check the save and Dolphin core.');process.exitCode=1}
})
