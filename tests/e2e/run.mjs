// End-to-end run in a real browser. Start `npm run preview` and `npx peerjs --port 9000 --host 127.0.0.1` first.
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:4173';
const OUT = process.env.SHOTS || 'shots';
const exe = process.env.CHROMIUM; // optional path to a Chromium binary
mkdirSync(OUT, { recursive: true });
const y4m = `${OUT}/camera.y4m`;
execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', '2', '-i', 'public/demo/same-%d.jpg', '-vf',
  'scale=1280:720:force_original_aspect_ratio=increase,crop=1280:720,fps=10,format=yuv420p', '-frames:v', '60', y4m]);

const errors = [];
const launch = (args = []) => chromium.launch({ executablePath: exe, args: ['--disable-features=WebRtcHideLocalIpsWithMdns', ...args] });
const watch = (page, name) => {
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message}`));
};
const mockGbif = (ctx, count = 3) => ctx.route('https://api.gbif.org/**', (r) => r.fulfill({ json: { count }, headers: { 'access-control-allow-origin': '*' } }));
const status = (page, id) => page.locator(`.tile[data-id=${id}]`).getAttribute('data-status');
const until = (page, id, wanted) => page.locator(`.tile[data-id=${id}][data-status=${wanted}]`).waitFor({ timeout: 240000 });
const step = (s) => console.log(`${new Date().toISOString().slice(11, 19)} ${s}`);

const browser = await launch();
const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
await mockGbif(desk);
const page = await desk.newPage();
watch(page, 'dashboard');
await page.goto(`${BASE}/?broker=127.0.0.1:9000`);
await page.locator('#species option').nth(5).waitFor({ state: 'attached' });
await page.screenshot({ path: `${OUT}/01-empty.png` });

step('30-second walkthrough');
await page.click('#tour-start');
await page.locator('#tour-caption:has-text("somewhere else")').waitFor({ timeout: 90000 });
await page.locator('#priority[data-level=parallel]').waitFor({ timeout: 30000 });
await page.locator('#tour-caption:has-text("really is at the door")').waitFor({ timeout: 90000 });
await page.locator('#priority[data-level=now]').waitFor({ timeout: 30000 });
await page.locator('#tour-bar').waitFor({ state: 'hidden', timeout: 30000 });
assert.equal(await page.locator('#suggest').textContent(), 'The animal is already set for this walkthrough.', 'the walkthrough must not start the model download');

step('practice report');
await page.click('#practice');
await page.locator('#timing:has-text("finished")').waitFor({ timeout: 120000 });
await until(page, 'range', 'pass');
await page.screenshot({ path: `${OUT}/02-report.png` });
step(`card: ${await page.locator('#ev-h').textContent()}`);

step('practice: same place');
await page.click('#practice-same');
await until(page, 'scene', 'pass');
assert.equal(await page.locator('#priority').getAttribute('data-level'), 'now');
await page.locator('#spot-pair').waitFor({ state: 'visible', timeout: 30000 }); // the animal's spot, found again in the live photo
assert.ok(!(await page.locator('.tile[data-id=scene]').innerText()).includes('Flat:'), 'photos from one spot must never be called flat');
await page.waitForTimeout(2500);
await page.screenshot({ path: `${OUT}/03-same.png`, fullPage: true });

step('practice: somewhere else');
await page.click('#practice-other');
await until(page, 'scene', 'warn');
assert.equal(await page.locator('#priority').getAttribute('data-level'), 'parallel');
await page.waitForTimeout(2500);
await page.screenshot({ path: `${OUT}/04-different.png`, fullPage: true });

step('picture model');
await page.locator('#suggest .chip').first().waitFor({ timeout: 400000 });
step(`model: ${await page.locator('#suggest').textContent()}`);
await page.screenshot({ path: `${OUT}/05-model.png` });

step('click the animal for a closer look');
const size = await page.locator('#preview').boundingBox();
await page.locator('#preview').click({ position: { x: size.width * 0.455, y: size.height * 0.78 } });
await page.locator('#suggest:has-text("Ball python")').waitFor({ timeout: 300000 });
step(`model on close-up: ${await page.locator('#suggest').textContent()}`);
await page.screenshot({ path: `${OUT}/05b-zoom.png` });

step('caller link over WebRTC with a camera feed');
await page.click('#practice');
await page.locator('#timing:has-text("finished")').waitFor({ timeout: 120000 });
await page.click('#make-link');
await page.locator('#link-status:has-text("Send this link")').waitFor({ timeout: 20000 });
await page.screenshot({ path: `${OUT}/06-link.png` });
const link = await page.locator('#link').inputValue();
const cam = await launch(['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`]);
const phoneCtx = await cam.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, permissions: ['camera', 'geolocation'], geolocation: { latitude: 52.0907, longitude: 5.1214 } });
const phone = await phoneCtx.newPage();
watch(phone, 'caller');
await phone.goto(link);
await phone.screenshot({ path: `${OUT}/07-caller.png` });
await phone.click('#start');
await phone.waitForTimeout(1500);
await phone.screenshot({ path: `${OUT}/08-camera.png` });
await phone.click('#shoot');
await phone.locator('#status:has-text("Sent")').waitFor({ timeout: 40000 });
await phone.screenshot({ path: `${OUT}/09-sent.png` });
await page.locator('#link-status:has-text("Live photo received")').waitFor({ timeout: 120000 });
step(`live scene: ${await status(page, 'scene')} | ${await page.locator('.tile[data-id=scene] .headline').textContent()}`);
assert.ok((await page.locator('.tile[data-id=scene]').innerText()).includes('Depth was not tested'), 'one set from one spot: depth is not tested, and never called flat');
await page.waitForTimeout(2500);
await page.screenshot({ path: `${OUT}/10-live.png`, fullPage: true });

step('optional second set after a step to the side');
await phone.locator('#second').waitFor({ state: 'visible', timeout: 10000 });
await phone.screenshot({ path: `${OUT}/09b-second.png` });
await phone.click('#shoot2');
await phone.locator('#status:has-text("Second set sent")').waitFor({ timeout: 40000 });
await page.locator('#link-status:has-text("Second set received")').waitFor({ timeout: 120000 });
assert.match(await page.locator('.tile[data-id=scene]').innerText(), /(Flat|Depth):/, 'the second set must give the card a depth line');

step('fallback: phones cannot connect, file is imported');
const phone2 = await phoneCtx.newPage();
watch(phone2, 'caller-fallback');
await phone2.goto(link.replace(/p=[^&]+/, 'p=nobody-here'));
await phone2.click('#start');
await phone2.waitForTimeout(1500);
await phone2.click('#shoot');
await phone2.locator('#fallback').waitFor({ state: 'visible', timeout: 40000 });
const [download] = await Promise.all([phone2.waitForEvent('download'), phone2.click('#share')]);
await download.saveAs(`${OUT}/live-photo.secondlook`);
await page.setInputFiles('#import', `${OUT}/live-photo.secondlook`);
await page.locator('.tile[data-id=scene] .note:has-text("Received as a file")').waitFor({ timeout: 120000 });

step('a new report starts clean');
await page.selectOption('#species', 'Naja naja');
await page.uncheck('#risk');
await page.setInputFiles('#photo', 'public/demo/same-1.jpg');
await page.locator('#timing:has-text("finished")').waitFor({ timeout: 120000 });
assert.equal(await page.locator('#species').inputValue(), '');
assert.equal(await page.locator('#coords').inputValue(), '');
assert.equal(await page.locator('#risk').isChecked(), true);
assert.equal(await page.locator('#priority').getAttribute('data-level'), 'now');
await page.click('#practice');
await page.locator('#timing:has-text("finished")').waitFor({ timeout: 120000 });
await page.click('#practice-same');
await until(page, 'scene', 'pass');

step('narrow screen');
await page.setViewportSize({ width: 390, height: 844 });
await page.waitForTimeout(800);
await page.screenshot({ path: `${OUT}/11-mobile.png`, fullPage: true });
assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'page scrolls sideways');

step('slow or metered connection: the model waits for a click');
const slow = await browser.newContext({ viewport: { width: 390, height: 844 } });
await slow.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '4g', type: 'wifi' } }));
await mockGbif(slow);
const slowPage = await slow.newPage();
watch(slowPage, 'metered');
const modelRequests = [];
slowPage.on('request', (r) => { if (r.url().includes('bioclip2-vision')) modelRequests.push(r.url()); });
await slowPage.goto(`${BASE}/?broker=127.0.0.1:9000`);
await slowPage.locator('#species option').nth(5).waitFor({ state: 'attached' });
await slowPage.click('#practice');
await slowPage.locator('#suggest:has-text("not loaded")').waitFor({ timeout: 60000 });
await slowPage.locator('#timing:has-text("finished")').waitFor({ timeout: 120000 });
assert.equal(modelRequests.length, 0, 'no model bytes may be requested before the volunteer agrees');
await slowPage.click('#practice-same');
await until(slowPage, 'scene', 'pass'); // the checks work without the model

await cam.close();
await browser.close();
console.log(errors.length ? `CONSOLE ERRORS:\n${errors.join('\n')}` : 'no console errors');
