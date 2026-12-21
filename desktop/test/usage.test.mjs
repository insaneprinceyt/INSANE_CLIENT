import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {usageReporter} from '../src/usage.mjs';

test('participation, foreground activity, throttling and stable per-install reports', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'insane-usage-'));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const sent=[]; let allowed=false, active=true;
  const reporter=()=>usageReporter(root,()=>allowed,()=>active,async(_,req)=>sent.push(JSON.parse(req.body)),'linux');
  const report=reporter();
  await report(); assert.equal(fs.readdirSync(root).length,0);
  allowed=true;active=false;await report();assert.equal(sent.length,0);
  active=true;await report();await report();assert.equal(sent.length,1);
  await reporter()();assert.deepEqual(sent[0],sent[1]);
  assert.deepEqual(Object.keys(sent[0]).sort(),['installation','platform']);
});
