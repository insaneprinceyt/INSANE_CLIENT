import assert from 'node:assert/strict';
import {decode} from 'fast-png';
import {createHash} from 'node:crypto';
import {matchesSkin} from '../public/skin-gallery.js';
import site from '../dist/server/index.js';

const prefix='/assets/wardrobe/';
const get=async path=>{
  const response=await site.fetch(new Request('https://gallery.test'+path),{});
  assert.equal(response.status,200,path);
  return response;
};
const entries=await (await get(prefix+'catalog.json')).json();
const slugs=new Set(),textures=new Set(), models=new Set();
function transparent(image,x1,x2,y1,y2) {
  for(let y=y1; y<=y2; y++) for(let x=x1; x<=x2; x++) {
    if(image.data[(y*64+x)*4+3]!==0) return false;
  }
  return true;
}
for(const skin of entries){
  assert.match(skin.id,/^[a-z0-9-]+$/);assert.ok(!slugs.has(skin.id));slugs.add(skin.id);
  const response=await get(prefix+skin.id+'.png');
  assert.equal(response.headers.get('Content-Type'),'image/png');
  const bytes=new Uint8Array(await response.arrayBuffer()), image=decode(bytes);
  assert.equal(image.width,64);assert.equal(image.height,64);assert.equal(image.channels,4);
  const hash=createHash('sha256').update(image.data).digest('hex');
  assert.ok(!textures.has(hash),skin.id);textures.add(hash);
  // Apply the same unused-arm-pixel checks as the Android skin analyzer.
  const slim=transparent(image,50,51,16,19)&&transparent(image,54,55,20,31)&&
    transparent(image,42,43,48,51)&&transparent(image,46,47,52,63);
  assert.equal(skin.model,slim?'Slim':'Classic',skin.id);models.add(skin.model);
  const preview=decode(await (await get(prefix+skin.id+'-preview.png')).arrayBuffer());
  assert.equal(preview.width,148);assert.equal(preview.height,192);
  assert.ok(preview.data.some((v,i)=>i%4===3 && v>0));
  assert.ok(matchesSkin(skin,'All',''));assert.ok(matchesSkin(skin,skin.category,skin.name.toUpperCase()));
  assert.ok(matchesSkin(skin,'All',skin.model));assert.ok(!matchesSkin(skin,'missing style',''));
}
assert.equal(models.size,2);
assert.equal(entries.length,48);
assert.equal(new Set(entries.map(s=>s.category)).size,6);
assert.ok(entries.filter(s=>matchesSkin(s,'All','  oRbIt  slim ')).some(s=>s.name==='Orbit Pilot'));
const html=await (await get('/skins')).text();
assert.match(html,/id="grid"/);assert.match(html,/id="google"/);
assert.equal((await get('/skin-gallery.js')).headers.get('Content-Type'),'text/javascript; charset=utf-8');
console.log('PASS all gallery textures, previews, Android arm models, search, filters and public Worker asset routes.');
