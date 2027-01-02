import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { linkDiscord, DiscordActivity, clientId } from '../src/discord.mjs';

test('link through the consent screen and verify browser callback before exchanging the code', async () => {
  let challenge, calls = 0;
  const profile = await linkDiscord(async href => {
    const consent = new URL(href), params = consent.searchParams;
    assert.equal(consent.origin, 'https://discord.com'); assert.equal(params.get('client_id'), clientId);
    assert.equal(params.get('scope'), 'identify'); assert.equal(params.get('code_challenge_method'), 'S256');
    challenge = params.get('code_challenge');
    const callback = new URL(params.get('redirect_uri'));
    callback.search = new URLSearchParams({ state: 'incorrect', code: 'fixture' });
    assert.equal((await fetch(callback)).status, 400);
    callback.searchParams.set('state', params.get('state'));
    assert.equal((await fetch(callback)).status, 200);
  }, AbortSignal.timeout(5000), async (url, options) => {
    calls++;
    if (url.endsWith('/oauth2/token')) {
      assert.equal(options.body.get('code'), 'fixture');
      assert.equal(createHash('sha256').update(options.body.get('code_verifier')).digest('base64url'), challenge);
      return Response.json({ access_token: 'fixture-only', token_type: 'Bearer' });
    }
    assert.equal(options.headers.Authorization, 'Bearer fixture-only');
    return Response.json({ id: '123456789012345678', username: 'Player' });
  });
  assert.equal(calls, 2);
  assert.deepEqual(profile, { id: '123456789012345678', name: 'Player', presence: false });
});

test('presence is opt-in and is published only on the matching Discord account', async () => {
  const rpc = new EventEmitter(), activities = [];
  Object.assign(rpc, { user: { id: 'right-account' }, login: async () => {}, destroy: async () => {},
    setActivity: async activity => activities.push(activity) });
  const presence = new DiscordActivity(() => rpc);
  await presence.play({ id: 'right-account', presence: false }, '1.21.11');
  await presence.play({ id: 'other-account', presence: true }, '1.21.11');
  assert.equal(activities.length, 0);
  await presence.play({ id: 'right-account', presence: true }, '1.21.11');
  assert.equal(activities[0].details, 'Playing Minecraft 1.21.11');
  presence.stop(); assert.equal(presence.client, null);
});
