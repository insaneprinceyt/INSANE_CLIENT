import assert from 'node:assert/strict';
import {encode} from 'fast-png';
import {javaSkin} from '../worker/java-skin.js';

const id = 'ab'.repeat(16);
const texture = 'c4'.repeat(32);
const pixels = encode({width:64,height:64,channels:4,data:new Uint8Array(64*64*4)});
const url = 'https://insane.insanehost.qzz.io/api/skins/java/';
const urls = [];
function mock({model='slim',skinUrl='http://textures.minecraft.net/texture/'+texture,image=pixels,first=200,empty=false}={}) {
  return async (address, options) => {
    urls.push(address);
    assert.equal(options.redirect,'error');
    if(address==='https://api.minecraftservices.com/minecraft/profile/lookup/name/Alex_123') return Response.json({id,name:'Alex_123'},{status:first});
    if(address==='https://sessionserver.mojang.com/session/minecraft/profile/'+id) {
      const textures=empty?{}:{SKIN:{url:skinUrl,metadata:{model}}};
      return Response.json({id,properties:[{name:'textures',value:btoa(JSON.stringify({textures}))}]});
    }
    assert.equal(address,'https://textures.minecraft.net/texture/'+texture);
    return new Response(image);
  };
}
const request = (path='',options={})=>new Request(url+path,options);
const result=await javaSkin(request('Alex_123'),mock());
assert.equal(result.status,200);
assert.deepEqual(await result.json(),{username:'Alex_123',model:'slim',skinUrl:'/api/skins/java/Alex_123/skin.png',textureUrl:'https://textures.minecraft.net/texture/'+texture,command:'/skin set Alex_123'});
assert.equal(urls.length,2);
const png=await javaSkin(request('Alex_123/skin.png'),mock());
assert.equal(png.headers.get('content-type'),'image/png');
assert.deepEqual(new Uint8Array(await png.arrayBuffer()),pixels);
assert.equal((await (await javaSkin(request('Alex_123'),mock({model:'default'}))).json()).model,'classic');
for(const [path,method,status] of [['@a','GET',400],['Alex_123/a/b','GET',404],['Alex_123','POST',405]]) {
  assert.equal((await javaSkin(request(path,{method}),()=>{throw Error('Unexpected fetch');})).status,status);
}
assert.equal((await javaSkin(request('Alex_123'),mock({first:404}))).status,404);
assert.equal((await javaSkin(request('Alex_123'),mock({first:429}))).status,429);
assert.equal((await javaSkin(request('Alex_123'),mock({empty:true}))).status,404);
assert.equal((await javaSkin(request('Alex_123'),mock({skinUrl:'https://example.com/texture/'+texture}))).status,502);
assert.equal((await javaSkin(request('Alex_123/skin.png'),mock({image:new Uint8Array(200000)}))).status,502);
assert.equal((await javaSkin(request('Alex_123/skin.png'),mock({image:new Uint8Array(32)}))).status,502);
assert.equal(await (await javaSkin(request('Alex_123',{method:'HEAD'}),mock())).text(),'');
console.log('Public username metadata, PNG, model, limits and failure cases passed.');
