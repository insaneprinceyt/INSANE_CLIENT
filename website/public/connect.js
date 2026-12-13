'use strict'
const el=id=>document.getElementById(id), enc=new TextEncoder()
const random=n=>crypto.getRandomValues(new Uint8Array(n))
const hex=a=>Array.from(a,v=>v.toString(16).padStart(2,'0')).join('')
const hash=async s=>new Uint8Array(await crypto.subtle.digest('SHA-256',enc.encode(s)))
const friends=JSON.parse(localStorage.getItem('friends1')||'[]')
let active=null,pc=null,stream=null,offer=null,callId=null,timer
function message(s){el('status').textContent=s}
function action(id,fn){el(id).onclick=async()=>{
  el(id).disabled=true
  try{message('');await fn()}catch(e){message(e.name==='NotAllowedError'?'Microphone permission needed.':e.message||'Try again.')}
  finally{el(id).disabled=false}
}}
async function api(f,action,data={}){
 const body=JSON.stringify({action,room:f.room,device:f.device,...data})
 for(let i=0;i<3;i++){
  const controller=new AbortController()
  const timeout=setTimeout(()=>controller.abort(),12000)
  const r=await fetch('/api/pair',{method:'POST',headers:{'Content-Type':'application/json'},body,signal:controller.signal}).finally(()=>clearTimeout(timeout))
  if(r.status===429){await new Promise(ok=>setTimeout(ok,450));continue}
  if(r.status===403)throw Error('Invite expired, already used or removed.')
  if(!r.ok)throw Error('Service unavailable. Try again.')
  return r.json()
 }
 throw Error('Wait a moment and retry.')
}
function home(){
 stop();clearTimeout(timer);active=null;message('')
 el('room').hidden=true;el('home').hidden=false;el('list').replaceChildren()
 for(const f of friends){
  const b=document.createElement('button');b.textContent=f.label+'  ›';b.onclick=()=>openRoom(f);el('list').append(b)
 }
}
function save(){localStorage.setItem('friends1',JSON.stringify(friends))}
async function add(create){
 const label=el('label').value.trim(), code=create?hex(random(16)):el('code').value.trim().toLowerCase()
 if(!label||!/^[a-f0-9]{32}$/.test(code))throw Error('Enter a nickname and a valid invite.')
 if(friends.some(f=>f.code===code))throw Error('Already on your list.')
 const f={label,code,room:hex(await hash('room'+code)),device:hex(random(32))}
 await api(f,create?'create':'join')
 friends.push(f);save();el('label').value=el('code').value='';openRoom(f)
}
async function openRoom(f){
 const session=active={f,after:0}
 el('name').textContent=f.label;el('secret').value=f.code;el('home').hidden=true;el('room').hidden=false
 el('chat').hidden=el('invite').hidden=true;el('log').replaceChildren();el('text').value='';message('Connecting…')
 session.key=await crypto.subtle.importKey('raw',await hash('key'+f.code),'AES-GCM',false,['encrypt','decrypt'])
 poll(session)
}
async function send(payload){
 const s=active,iv=random(12)
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},s.key,enc.encode(JSON.stringify(payload)))
 await api(s.f,'send',{box:btoa(String.fromCharCode(...iv,...new Uint8Array(data)))})
}
async function poll(s){
 if(active!==s)return
 try{
  const r=await api(s.f,'read',{after:s.after})
  if(active!==s)return
  if(!s.started||s.offline)message('')
  s.started=true;s.offline=false;el('chat').hidden=!r.paired;el('invite').hidden=r.paired
  for(const m of r.messages){
   s.after=m.seq
   const raw=Uint8Array.from(atob(m.box),c=>c.charCodeAt(0))
   const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:raw.slice(0,12)},s.key,raw.slice(12))
   if(active!==s)return
   const v=JSON.parse(new TextDecoder().decode(plain))
   if(v.type==='text'){
    const d=document.createElement('div');d.textContent=v.text
    if(m.sender===r.side)d.className='mine'
    const log=el('log');log.append(d);if(log.children.length>80)log.firstChild.remove();log.scrollTop=log.scrollHeight
   }else if(m.sender!==r.side&&r.now-m.stamp<45000){
    if(v.type==='offer'&&!callId&&!document.hidden){
     offer=v;callId=v.id;voice('Incoming call')
     setTimeout(()=>{if(offer===v)stop()},45000-(r.now-m.stamp))
    }
    if(v.type==='answer'&&pc&&v.id===callId&&pc.signalingState==='have-local-offer')await pc.setRemoteDescription(v.desc)
    if(v.type==='end'&&v.id===callId)stop()
   }
  }
 }catch(e){if(active===s){message(e.message);s.offline=true;if(e.message.startsWith('Invite expired')){stop();el('chat').hidden=true;return}}}
 if(active===s)timer=setTimeout(()=>poll(s),document.hidden?15000:2500)
}
function voice(label){
 el('state').textContent=label;el('hang').hidden=!callId;el('answer').hidden=!offer;el('call').hidden=!!callId;el('mute').hidden=!stream
}
function stop(){
 const old=pc;pc=null;old?.close();stream?.getTracks().forEach(t=>t.stop())
 stream=offer=callId=null;el('audio').srcObject=null;el('mute').textContent='Mute';voice('')
}
async function start(incoming){
 if(!confirm('Start microphone and connect directly? Your friend may see your IP address.'))return
 const id=callId=incoming?incoming.id:hex(random(12))
 try{
  voice('Connecting…')
  const media=await navigator.mediaDevices.getUserMedia({audio:true})
  if(id!==callId){media.getTracks().forEach(t=>t.stop());return}
  stream=media;offer=null;voice('Connecting…')
  const conn=pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]})
  conn.ontrack=e=>{if(pc===conn)el('audio').srcObject=e.streams[0]}
  conn.onconnectionstatechange=()=>{
   if(pc!==conn)return
   if(conn.connectionState==='failed'){stop();message('Voice unavailable on this network.')}
   else voice(conn.connectionState)
  }
  media.getTracks().forEach(t=>conn.addTrack(t,media))
  if(incoming)await conn.setRemoteDescription(incoming.desc)
  await conn.setLocalDescription(incoming?await conn.createAnswer():await conn.createOffer())
  for(let i=0;i<50&&conn.iceGatheringState!=='complete';i++)await new Promise(ok=>setTimeout(ok,100))
  if(id===callId)await send({id,type:incoming?'answer':'offer',desc:conn.localDescription})
  setTimeout(()=>{if(pc===conn&&conn.connectionState!=='connected'){stop();message('Call timed out.')}},45000)
 }catch(e){if(id===callId)stop();throw e}
}
function hang(){if(callId)send({type:'end',id:callId}).catch(()=>{});stop()}
action('create',()=>add(true));action('join',()=>add(false))
action('copy',async()=>{el('secret').select();await navigator.clipboard.writeText(active.f.code);message('Copied')})
action('remove',async()=>{
 if(!confirm('Disconnect both devices and delete this chat?'))return
 const f=active.f
 hang()
 try{await api(f,'remove')}catch(e){if(!e.message.startsWith('Invite expired'))throw e}
 friends.splice(friends.indexOf(f),1);save();home()
})
action('back',()=>{hang();home()})
action('send',async()=>{
 const input=el('text'),text=input.value.trim(),s=active
 if(text){await send({type:'text',text});if(active===s&&input.value.trim()===text)input.value=''}
})
el('text').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing)el('send').click()}
action('call',()=>start(null));action('answer',()=>start(offer));action('hang',hang)
action('mute',()=>{const t=stream.getAudioTracks()[0];t.enabled=!t.enabled;el('mute').textContent=t.enabled?'Mute':'Unmute'})
addEventListener('pagehide',hang)
document.addEventListener('visibilitychange',()=>{if(document.hidden)hang()})
home()
