import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import worker from '../dist/server/index.js';

const {chromium} = createRequire(import.meta.url)('playwright-core');
const browser = await chromium.launch({executablePath: process.env.CHROME_BIN || '/usr/bin/google-chrome'});
const origin = 'https://gallery.test';
const png = '/assets/wardrobe/orbit-pilot.png';
function skin(index) {
  return {id: index.toString(16).padStart(32,'0'), name: 'Gallery skin '+index, source: 'MineSkin', textureUrl: png};
}
try {
  const page = await browser.newPage({viewport: {width:393, height:760}, isMobile:true, hasTouch:true});
  let filteredRequests = 0;
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/wardrobe/config') return route.fulfill({json:{}});
    if (url.pathname === '/api/skins/mineskin') {
      if (url.searchParams.get('filter') === 'blue') {
        if (++filteredRequests === 1) return route.fulfill({status:429, json:{error:'MineSkin is busy.'}});
        return route.fulfill({json:{skins:[skin(98)], next:null}});
      }
      if (url.searchParams.has('after')) {
        assert.equal(url.searchParams.get('after'),skin(24).id);
        return route.fulfill({json:{skins:[skin(24),skin(25)], next:null}});
      }
      return route.fulfill({json:{skins:Array.from({length:24},(_,i)=>skin(i+1)), next:skin(24).id}});
    }
    const response = await worker.fetch(new Request(url),{});
    return route.fulfill({status:response.status, headers:Object.fromEntries(response.headers), body:Buffer.from(await response.arrayBuffer())});
  });
  await page.goto(origin+'/skins');
  const cards = page.locator('#mine-grid .card');
  await cards.nth(23).waitFor({state:'attached'});
  assert.equal(await page.locator('#source-mine').getAttribute('aria-pressed'),'true');
  await cards.first().click();
  const modal = page.locator('#detail[open]');
  await modal.waitFor();
  assert.equal(await modal.locator('#skin-name').textContent(),'Gallery skin 1');
  const layer = modal.locator('.mine-face img').first();
  await layer.evaluate(image => image.decode());
  const scale = await layer.evaluate(image => image.getBoundingClientRect().width / image.parentElement.getBoundingClientRect().width);
  assert.ok(Math.abs(scale - 8) < .05);
  const aspect = await layer.evaluate(image => image.clientWidth / image.clientHeight);
  assert.ok(Math.abs(aspect - 1) < .05, 'preserve square texture proportions inside the phone preview');
  await modal.locator('#wear').click();
  await page.waitForFunction(() => document.activeElement.id === 'my-skin');
  await page.locator('#mine-more').scrollIntoViewIfNeeded();
  await cards.nth(24).waitFor({state:'attached'});
  assert.equal(await cards.count(),25);
  assert.equal(await page.locator('#mine-more').isHidden(),true);
  await page.locator('#mine-query').fill('blue');
  await page.locator('#mine-retry').click();
  await cards.first().waitFor();
  assert.equal(await cards.first().innerText(),'Gallery skin 98');
  await page.locator('#source-insane').click();
  await page.locator('#grid .card').first().waitFor();
  await page.locator('#source-mine').click();
  assert.equal(await cards.count(),1);
  console.log('Phone gallery passed: default results, face proportions, wardrobe sign-in, scroll, retry, filter and source switching.');
} finally {
  await browser.close();
}
