import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {launcherUsage} from '../worker/usage.js';
const sql=new DatabaseSync(':memory:');
sql.exec(readFileSync(new URL('../drizzle/0001_launcher_activity.sql',import.meta.url),'utf8'));
const DB={
  prepare(query){return {bind(...args){return {run:()=>sql.prepare(query).run(...args),
    all:()=>({results:sql.prepare(query).all(...args)})};}};},
  batch(ops){sql.exec('BEGIN');try{for(const op of ops)op.run();sql.exec('COMMIT');}catch(e){sql.exec('ROLLBACK');throw e;}}
};
const env={DB,GOOGLE_WEB_CLIENT_ID:'test',LAUNCHER_ADMIN_EMAIL:'owner@example.com'};
const verify=async token=>({
  owner:{email:'owner@example.com',email_verified:true},
  unverified:{email:'owner@example.com',email_verified:false},
  visitor:{email:'visitor@example.com',email_verified:true},
})[token];
const url='https://example.org', now=Date.now(), day=86400000;
const beat=(platform,installation,time=now)=>launcherUsage(new Request(url+'/api/usage/heartbeat',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({platform,installation})}),env,verify,time);
const stats=(token,time=now)=>launcherUsage(new Request(url+'/api/admin/activity',{headers:token?{Authorization:'Bearer '+token}:{}}),env,verify,time);
for (const [token,status] of [[null,401],['bad',401],['unverified',403],['visitor',403]])assert.equal((await stats(token)).status,status);
assert.equal((await beat('android','not-a-uuid')).status,400);
assert.equal((await beat('other',randomUUID())).status,400);
const anonymous=randomUUID();
await beat('android',anonymous,now-2*day);await beat('android',anonymous);
await beat('windows',randomUUID(),now-20*60000);await beat('linux',randomUUID(),now-6*day);await beat('macos',randomUUID(),now-12*day);
const {platforms}=await(await stats('owner')).json();
assert.deepEqual(platforms.map(({recent,today,week,month})=>[recent,today,week,month]),[[1,1,1,1],[0,1,1,1],[0,0,1,1],[0,0,0,1]]);
assert.ok(!JSON.stringify(platforms).includes(anonymous));
assert.notEqual(sql.prepare("SELECT installation_hash FROM launcher_activity WHERE platform='android'").get().installation_hash,anonymous);
assert.ok((await(await stats('owner', now+31*day)).json()).platforms.every(p=>p.month===0));
console.log('PASS private owner stats, strict report validation, repeated launches, platform counts and rolling windows.');
