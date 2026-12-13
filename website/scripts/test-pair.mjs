import {DatabaseSync} from 'node:sqlite'
import assert from 'node:assert/strict'
import app from '../dist/server/index.js'
import {randomBytes} from 'node:crypto'
const local=new DatabaseSync(':memory:')
const DB={prepare(s){const q=()=>local.prepare(s);return {args:[],bind(...args){this.args=args;return this},run(){return {meta:q().run(...this.args)}},first(){return q().get(...this.args)},all(){return {results:q().all(...this.args)}}}},batch(arr){return Promise.resolve(arr.map(q=>q.run()))}}
const room=randomBytes(32).toString('hex'),[a,b,c]=Array.from({length:3},()=>randomBytes(32).toString('hex'))
async function post(device,action,status=200){
 const body=JSON.stringify({room,device,action,box:'a'.repeat(60)})
 const req=new Request('https://insane.insanehost.qzz.io/api/pair',{method:'POST',headers:{'Content-Type':'application/json','Content-Length':String(body.length)},body})
 const r=process.argv[2]?await fetch(req):await app.fetch(req,{DB})
 console.log(action,r.status)
 assert.equal(r.status,status)
 return r.json()
}
await post(a,'create')
await post(b,'join')
await post(c,'join',403)
await post(a,'send')
assert.equal((await post(b,'read')).messages.length,1)
await post(a,'remove')
await post(b,'read',403)

// Exercise the actual chat client with independent storage and a simulated DOM.
import vm from 'node:vm'
import {readFileSync} from 'node:fs'
const js=readFileSync(new URL('../public/connect.js',import.meta.url),'utf8')
function client(){
 const els={}
 const element=()=>({value:'',children:[],append(d){this.children.push(d)},replaceChildren(){this.children=[]}})
 const sandbox={crypto,TextEncoder,TextDecoder,Uint8Array,AbortController,atob,btoa,
  setTimeout(){},clearTimeout(){},addEventListener(){},confirm(){return true},
  document:{getElementById(id){return els[id]??=element()},createElement:element,addEventListener(){}},
  localStorage:{getItem(){},setItem(){}},
  async fetch(url,opts){
   opts.headers['Content-Length']=String(opts.body.length)
   const req=new Request('https://insane.insanehost.qzz.io'+url,opts)
   return process.argv[2]?fetch(req):app.fetch(req,{DB})
  }}
 vm.createContext(sandbox);vm.runInContext(js,sandbox)
 return s=>vm.runInContext(s,sandbox)
}
const user=client(), peer=client()
await user('el("label").value="Peer";add(true)')
const code=user('friends[0].code')
await peer('el("label").value="User";el("code").value="'+code+'";add(false)')
await user('poll(active)')
await user('send({type:"text",text:"hello test"})')
await peer('poll(active)')
assert.equal(peer('el("log").children.at(-1).textContent'),'hello test')
await user('el("remove").onclick()')
console.log("Encrypted message round trip passed")
