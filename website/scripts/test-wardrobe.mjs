import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {createHash, randomBytes} from 'node:crypto';
import {decode} from 'fast-png';
import {wardrobe} from '../worker/wardrobe.js';

const sql = new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('../drizzle/0000_wardrobe_devices.sql',import.meta.url),'utf8'));
const DB = {
  prepare(query) {
    return {bind(...args) {
      const stmt=sql.prepare(query);
      return {first:async()=>stmt.get(...args), run:async()=>stmt.run(...args)};
    }};
  },
  async batch(ops) { sql.exec('BEGIN'); try { for (const op of ops) await op.run(); sql.exec('COMMIT'); } catch(e){sql.exec('ROLLBACK'); throw e;} }
};
const objects = new Map();
const BUCKET = {
  async get(key,opts) {
    if (!objects.has(key)) return null;
    const bytes=objects.get(key), httpEtag='"'+createHash('sha256').update(bytes).digest('hex')+'"';
    return opts.onlyIf.get('If-None-Match')===httpEtag ? {httpEtag} : {body:bytes,httpEtag};
  },
  async put(key,value){objects.set(key,value);},async delete(key){objects.delete(key);}
};
const env={DB,BUCKET,GOOGLE_WEB_CLIENT_ID:'100-test.apps.googleusercontent.com'};
const identities=new Map([['signed-A','101'],['signed-B','102']]);
const verify=async token=>identities.get(token);
function call(path,method='GET',token,body,headers={}) {
  const req=new Request('https://example.com/api/wardrobe/'+path,{method,
    headers:{...(token ? {Authorization:'Bearer '+token}:{}),...headers},body});
  return wardrobe(req,env,verify);
}
const skinFile=new URL('../public/assets/wardrobe/orbit-pilot.png',import.meta.url);
const body=decode(readFileSync(skinFile)).data;
assert.equal((await call('skin')).status,401);
assert.equal((await call('skin','GET','signed-A')).status,204);
assert.equal((await call('skin','PUT','signed-A',body,{'Content-Type':'application/octet-stream'})).status,200);
assert.deepEqual([...decode(await (await call('skin','GET','signed-A')).arrayBuffer()).data],[...body]);
assert.equal((await call('skin','GET','signed-B')).status,204);
assert.equal((await call('skin','PUT','signed-B',new Uint8Array(20000),{'Content-Type':'application/octet-stream'})).status,413);
const verifier=randomBytes(32).toString('base64url');
const challenge=createHash('sha256').update(verifier).digest('base64url');
const {code}=await (await call('link','POST','signed-A',challenge)).json();
const redeem=(value)=>call('redeem','POST',null,JSON.stringify({code,verifier:value}));
assert.equal((await redeem(challenge)).status,401);
const {token,profileKey}=await (await redeem(verifier)).json();
assert.match(profileKey,/^[A-Za-z0-9_-]{43}$/);
const addAccount=async owner=>{
  const grant=await (await call('link','POST',owner,challenge)).json();
  return (await call('redeem','POST',null,JSON.stringify({code:grant.code,verifier}))).json();
};
assert.equal((await addAccount('signed-A')).profileKey,profileKey);
assert.notEqual((await addAccount('signed-B')).profileKey,profileKey);
assert.equal((await redeem(verifier)).status,401);
assert.equal((await call('skin','DELETE',token)).status,401);
assert.equal((await call('device/skin','GET','signed-A')).status,401);
const linked=await call('device/skin','GET',token);
assert.equal(linked.status,200);
assert.deepEqual(decode(await linked.arrayBuffer()).data,body);
assert.equal((await call('device/skin','GET',token,undefined,{'If-None-Match':linked.headers.get('ETag')})).status,304);
assert.equal((await call('devices','DELETE','signed-B')).status,200);
assert.equal((await call('device/skin','GET',token)).status,200);
assert.equal((await call('devices','DELETE','signed-A')).status,200);
assert.equal((await call('device/skin','GET',token)).status,401);
assert.equal((await call('skin','DELETE','signed-A')).status,200);
assert.equal((await call('skin','GET','signed-A')).status,204);
const bad=new Request('https://example.com/api/wardrobe/skin',{headers:{Authorization:'Bearer invalid'}});
assert.equal((await wardrobe(bad,env)).status,401);
console.log('PASS private profiles, PNG round trip, body limits, device linking, conditional sync, one-time redemption, deletion and revocation.');
