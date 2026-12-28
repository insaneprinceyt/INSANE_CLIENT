import assert from 'node:assert/strict';
import {encode} from 'fast-png';
import {mineSkin} from '../worker/mineskin.js';

const id='a1'.repeat(16), other='dd'.repeat(16), hash='99'.repeat(32);
const base='https://wardrobe.test/api/skins/mineskin';
const request=(suffix='')=>new Request(base+suffix);
const png=encode({width:64,height:32,channels:4,data:new Uint8Array(64*32*4)});
function mock(list, options={}) {
  return async (address,init)=>{
    const url=new URL(address);
    assert.equal(init.redirect,'error');
    assert.match(init.headers['User-Agent'],/INSANE-CLIENT/);
    if(url.origin==='https://textures.minecraft.net') {
      assert.equal(url.pathname,'/texture/'+hash);
      return new Response(options.badImage?'invalid':png);
    }
    assert.equal(url.origin,'https://api.mineskin.org');
    if(url.pathname==='/v2/skins/'+id) return Response.json({skin:{uuid:id,visibility:options.private?'private':'public',texture:{hash:{skin:hash}}}});
    assert.equal(url.pathname,'/v2/skins'); assert.equal(url.searchParams.get('size'),'24');
    if(options.params) for(const [k,v] of Object.entries(options.params)) assert.equal(url.searchParams.get(k),v);
    return Response.json(list,{status:options.status||200});
  };
}
let list={success:true,skins:[{uuid:id,name:'Player design',texture:hash},{uuid:other},{uuid:'bad'},{uuid:id,visibility:'private'}],pagination:{next:{after:other}}};
const first=await (await mineSkin(request('?filter=red'),mock(list,{params:{filter:'red'}}))).json();
assert.equal(first.next,other); assert.equal(first.skins.length,2);
assert.equal(first.skins[0].textureUrl,'/api/skins/mineskin/texture/'+hash+'.png');
assert.equal(first.skins[1].textureUrl,'/api/skins/mineskin/skin/'+other+'.png');
let second=await (await mineSkin(request('?after='+other),mock({skins:[],links:{}},{params:{after:other}}))).json();
assert.equal(second.next,null);assert.deepEqual(second.skins,[]);
assert.equal((await (await mineSkin(request('?after='+other),mock(list))).json()).next,null);
assert.equal((await (await mineSkin(request(),mock({skins:[{uuid:id}],links:{next:'/v2/skins?after='+id}}))).json()).next,id);
for(const url of ['/texture/'+hash+'.png','/skin/'+id+'.png']) {
  const res=await mineSkin(request(url),mock(list));
  assert.equal(res.headers.get('Content-Type'),'image/png');assert.deepEqual(new Uint8Array(await res.arrayBuffer()),png);
}
assert.equal((await mineSkin(request('/skin/'+id+'.png'),mock(list,{private:true}))).status,404);
assert.equal((await mineSkin(request('?after=oops'),mock(list))).status,400);
assert.equal((await mineSkin(request('?filter=%2F%2F'),mock(list))).status,400);
assert.equal((await mineSkin(request(),mock(list,{status:429}))).status,429);
assert.equal((await mineSkin(request('/texture/'+hash+'.png'),mock(list,{badImage:true}))).status,502);
console.log('MineSkin list, search, pagination, texture fallback, PNG validation and rate limiting passed.');
