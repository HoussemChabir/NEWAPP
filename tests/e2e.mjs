// Runs Cue in the installed Chrome with a simulated camera and microphone.
// Usage: npm run e2e        (needs Chrome and FFmpeg; takes about two minutes)
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { server } from '../serve.mjs';

const OUT = fileURLToPath(new URL('output/', import.meta.url));
mkdirSync(OUT, { recursive: true });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const URL_ = `http://localhost:${server.address().port}/`;
const browser = await chromium.launch({
  channel: 'chrome',
  args: [
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    '--disable-gpu', // Chrome's capture process dies at random on some graphics drivers without this.
  ],
});

const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'en-US' };
const text = (page, id) => page.textContent(`#${id}`);
const state = page => page.evaluate(() => document.body.dataset.state);
const now = page => page.evaluate(() => document.querySelector('#ribbon .now')?.textContent ?? null);
const wait = (page, ms) => page.waitForTimeout(ms);

async function open({ script, init, context } = {}) {
  const ctx = context ?? await browser.newContext(phone);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', error => page.errors.push(error.message));
  if (init) await page.addInitScript(init);
  await page.goto(URL_);
  if (script !== undefined) await page.fill('#script', script);
  return page;
}
async function openCamera(page) {
  await page.click('#openCamera');
  await page.waitForSelector('#studio:not([hidden])');
}
async function record(page) {
  await openCamera(page);
  await page.click('#action');
  await page.waitForFunction(() => document.body.dataset.state === 'running');
}
async function savedFile(page, name) {
  const base64 = await page.evaluate(async () => {
    const bytes = new Uint8Array(await (await fetch(document.getElementById('save').href)).arrayBuffer());
    let s = '';
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  });
  const path = OUT + name;
  writeFileSync(path, Buffer.from(base64, 'base64'));
  const probe = execFileSync('ffprobe', ['-v', 'error', '-count_packets', '-show_streams', '-of', 'json', path]);
  const { streams } = JSON.parse(probe);
  return { video: streams.find(s => s.codec_type === 'video'), audio: streams.find(s => s.codec_type === 'audio') };
}

const checks = {
  async 'script: estimate, cue buttons, suggested pauses, undo, autosave, language'() {
    const page = await open({ script: 'Hello there my friend. How are you?' });
    assert.equal(await text(page, 'estimate'), '7 words, about 3 s');
    await page.click('#suggest');
    assert.equal(await page.inputValue('#script'), 'Hello there my friend. | How are you?');
    await page.click('#undo');
    assert.equal(await page.inputValue('#script'), 'Hello there my friend. How are you?');
    await page.evaluate(() => document.getElementById('script').setSelectionRange(8, 8));
    await page.click('[data-mark="^"]');
    assert.equal(await page.inputValue('#script'), 'Hello ^there my friend. How are you?');
    await page.reload();
    assert.equal(await page.inputValue('#script'), 'Hello ^there my friend. How are you?');
    await page.click('#lang');
    assert.equal(await text(page, 'openCamera'), 'Ouvrir la caméra');
    await page.fill('#script', '');
    assert.equal(await page.isDisabled('#openCamera'), true);
    return page;
  },

  async 'rehearsal: pause freezes, speed change does not jump, rewind goes back'() {
    const page = await open({ script: 'One two three four. | Five six seven eight nine ten eleven twelve thirteen fourteen fifteen.' });
    await page.click('#rehearse');
    assert.equal(await page.isHidden('#meter'), true);
    await page.click('#action');
    await wait(page, 2700); // 7 beats at 160 WPM: past the rest, inside sentence two.
    await page.click('#hold');
    const frozen = await now(page), clock = await text(page, 'clock');
    assert.match(frozen, /Five|six|seven/);
    await wait(page, 900);
    assert.equal(await now(page), frozen);
    assert.equal(await text(page, 'clock'), clock);
    await page.fill('#studio .wpm', '80');
    assert.equal(await now(page), frozen);
    await page.click('#rewind');
    assert.match(await now(page), /One|Five/);
    await page.fill('#studio .wpm', '260');
    await page.click('#hold');
    await page.waitForFunction(() => document.body.dataset.state === 'idle', null, { timeout: 9000 });
    assert.match(await text(page, 'hint'), /^Rehearsed in/);
    return page;
  },

  async 'ribbon: current word stays centred, words stay inside, Arabic runs right to left'() {
    for (const [script, side] of [['Bonjour anticonstitutionnellement les amis', 1], ['مرحبا بكم في هذا الفيديو', -1]]) {
      const page = await open({ script });
      await page.click('#rehearse');
      await page.click('#action');
      for (let i = 0; i < 4; i++) {
        await wait(page, 330);
        const at = await page.evaluate(() => {
          const box = el => el && el.getBoundingClientRect();
          const visible = [...document.querySelectorAll('#ribbon span')].filter(el => el.style.opacity === '1');
          const current = box(document.querySelector('#ribbon .now'));
          return {
            centre: current && (current.left + current.right) / 2,
            next: visible.filter(el => !el.classList.contains('now') && !el.classList.contains('past')).map(el => box(el).left),
            outside: visible.some(el => box(el).left < -1 || box(el).right > innerWidth + 1),
          };
        });
        if (!at.centre) break;
        assert.ok(Math.abs(at.centre - 195) < 25, `centre at ${at.centre}`);
        assert.equal(at.outside, false);
        for (const x of at.next) assert.ok(side * (x - 195) > 0, 'upcoming word on the reading side');
      }
      await page.screenshot({ path: `${OUT}ribbon-${side === 1 ? 'fr' : 'ar'}.png` });
      if (side === -1) return page;
      await page.context().close();
    }
  },

  async '30 s take with a pause: MP4, H.264 + AAC, pause left out'() {
    const page = await open();
    await record(page);
    await wait(page, 15000);
    await page.click('#hold');
    assert.equal(await state(page), 'paused');
    await wait(page, 3000);
    await page.click('#hold');
    await wait(page, 15000);
    await page.screenshot({ path: `${OUT}recording.png` });
    assert.equal(await state(page), 'running', 'keeps recording after the last word');
    await page.click('#action');
    await page.waitForSelector('#review:not([hidden])');
    const { video, audio } = await savedFile(page, 'take-30s.mp4');
    assert.equal(video.codec_name, 'h264');
    assert.equal(audio.codec_name, 'aac');
    assert.equal(`${video.width}x${video.height}`, '1920x1080');
    const v = +video.duration, a = +audio.duration;
    console.log(`    picture ${v.toFixed(2)} s, sound ${a.toFixed(2)} s, ${video.nb_read_packets} frames, ${await text(page, 'takeInfo')}`);
    assert.ok(v > 29 && v < 31.5, `video lasts ${v}`);
    assert.ok(Math.abs(v - a) < 0.5, `picture ${v}, sound ${a}`); // Only the ends. Lip sync is measured below.
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', '5', '-i', `${OUT}take-30s.mp4`, '-frames:v', '1', `${OUT}saved-frame.png`]);
    await page.click('#reviewBack');
    await page.waitForSelector('#takeList li');
    assert.equal(await page.locator('#takeList li').count(), 1);
    return page;
  },

  async 'sound stays with the picture, before and after a pause'() {
    // The picture flashes white whenever the microphone beeps, so flash and beep must meet in the file.
    const page = await open({
      init: () => {
        const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async want => {
          const mic = (await real(want)).getAudioTracks();
          const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
          const paint = canvas.getContext('2d'), audio = new AudioContext(), listen = audio.createAnalyser(), wave = new Float32Array(256);
          await audio.resume();
          listen.fftSize = 256;
          audio.createMediaStreamSource(new MediaStream(mic)).connect(listen);
          setInterval(() => {
            listen.getFloatTimeDomainData(wave);
            paint.fillStyle = wave.some(v => Math.abs(v) > 0.05) ? '#fff' : '#000';
            paint.fillRect(0, 0, 640, 360);
          }, 8);
          return new MediaStream([...canvas.captureStream(60).getVideoTracks(), ...mic]);
        };
      },
    });
    await record(page);
    await wait(page, 4500);
    await page.click('#hold');
    await wait(page, 1700);
    await page.click('#hold');
    await wait(page, 4500);
    await page.click('#action');
    await page.waitForSelector('#review:not([hidden])');
    await savedFile(page, 'sync.mp4');
    const times = (filter, pattern) => {
      const { stderr } = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', `${OUT}sync.mp4`, ...filter, '-f', 'null', '-'], { encoding: 'utf8' });
      return [...stderr.matchAll(pattern)].map(m => +m[1]);
    };
    const flashes = times(['-an', '-vf', 'negate,blackdetect=d=0.03:pix_th=0.3'], /black_start:([\d.]+)/g);
    const beeps = times(['-vn', '-af', 'silencedetect=n=-35dB:d=0.05'], /silence_end: ([\d.]+)/g);
    const gaps = flashes.map(f => Math.min(...beeps.map(b => Math.abs(b - f)))).filter(g => g < 0.4);
    console.log(`    ${gaps.length} flashes, distance to the beep: ${gaps.map(g => Math.round(g * 1000)).join(' ')} ms`);
    assert.ok(gaps.length >= 6);
    assert.ok(Math.max(...gaps) < 0.12, 'sound and picture drifted apart');
    return page;
  },

  async 'countdown can be cancelled, and repeated taps start one take'() {
    const page = await open();
    await openCamera(page);
    await page.click('#action');
    await page.click('#action');
    assert.equal(await state(page), 'idle');
    await wait(page, 3500);
    assert.equal(await state(page), 'idle');
    await page.evaluate(() => { for (let i = 0; i < 3; i++) document.getElementById('action').click(); });
    await page.waitForFunction(() => document.body.dataset.state === 'running');
    await wait(page, 1500);
    await page.evaluate(() => { for (let i = 0; i < 4; i++) document.getElementById('action').click(); });
    await page.waitForSelector('#review:not([hidden])');
    await page.click('#reviewBack');
    await page.waitForSelector('#takeList li');
    assert.equal(await page.locator('#takeList li').count(), 1);
    return page;
  },

  async 'going to the background saves the take'() {
    const page = await open();
    await record(page);
    await wait(page, 2500);
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await page.waitForSelector('#review:not([hidden])');
    assert.match(await page.textContent('#review .notice'), /background/);
    assert.ok(+(await savedFile(page, 'background.mp4')).video.nb_read_packets > 20);
    return page;
  },

  async 'a camera that dies returns to the script when idle, and saves the take when recording'() {
    const die = page => page.evaluate(() => document.getElementById('cam').srcObject.getVideoTracks()[0].dispatchEvent(new Event('ended')));
    const page = await open();
    await openCamera(page);
    await die(page);
    await page.waitForSelector('#write:not([hidden])');
    assert.match(await page.textContent('#write .notice'), /closed by itself/);
    await record(page);
    await wait(page, 2000);
    await die(page);
    await page.waitForSelector('#review:not([hidden])');
    assert.match(await page.textContent('#review .notice'), /disconnected/);
    return page;
  },

  async 'a killed tab loses a second or two, not the take'() {
    const page = await open();
    await record(page);
    await wait(page, 5000);
    const context = page.context();
    await page.close();
    const again = await open({ context });
    await again.waitForFunction(() => /interrupted take was saved/.test(document.querySelector('#write .notice').textContent));
    await again.click('#toTakes');
    await again.click('#takeList button');
    await again.waitForSelector('#review:not([hidden])');
    const { video } = await savedFile(again, 'recovered.mp4');
    console.log(`    ${video.nb_read_packets} frames recovered from a 5 s take`);
    assert.ok(+video.nb_read_packets > 40);
    return again;
  },

  async 'full storage: the take is kept in memory and the person is told'() {
    const page = await open({
      init: () => {
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function (row) {
          if (row.n >= 2) throw new DOMException('full', 'QuotaExceededError');
          return put.call(this, row);
        };
      },
    });
    await record(page);
    await page.waitForSelector('#review:not([hidden])', { timeout: 15000 });
    assert.match(await page.textContent('#review .notice'), /Storage is full/);
    assert.ok(+(await savedFile(page, 'storage-full.mp4')).video.nb_read_packets > 30);
    return page;
  },

  async 'denied camera explains itself, and rehearsal still works'() {
    const page = await open({
      init: () => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('', 'NotAllowedError'); }; },
    });
    await page.click('#openCamera');
    await page.waitForFunction(() => /blocked/.test(document.querySelector('#write .notice').textContent));
    await page.click('#rehearse');
    await page.waitForSelector('#studio:not([hidden])');
    return page;
  },

  async 'deleting asks first, and really deletes'() {
    const page = await open();
    await record(page);
    await wait(page, 1500);
    await page.click('#action');
    await page.waitForSelector('#review:not([hidden])');
    page.once('dialog', dialog => dialog.dismiss());
    await page.click('#remove');
    assert.equal(await page.isVisible('#review'), true);
    page.once('dialog', dialog => dialog.accept());
    await page.click('#remove');
    await page.waitForSelector('#takes:not([hidden])');
    assert.equal(await page.isVisible('#noTakes'), true);
    return page;
  },

  async 'opens offline after the first visit'() {
    const page = await open();
    await page.evaluate(() => navigator.serviceWorker.ready);
    await wait(page, 800);
    await page.context().setOffline(true);
    await page.reload();
    assert.equal(await text(page, 'openCamera'), 'Open camera');
    assert.equal(await page.evaluate(() => document.fonts.load('600 27px Atkinson').then(f => f.length)), 1);
    return page;
  },
};

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  try {
    const page = await check();
    assert.deepEqual(page.errors, []);
    await page.context().close();
    console.log('ok   ' + name);
  } catch (error) {
    failed++;
    console.log('FAIL ' + name + '\n     ' + error.message.split('\n').slice(0, 4).join('\n     '));
  }
}
await browser.close();
server.close();
console.log(failed ? `${failed} failed` : 'All checks passed');
process.exitCode = failed ? 1 : 0;
