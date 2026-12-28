import {
  parse, advance, duration, locate, rewind, direction, suggestPauses, toggleCue, addPause, arrange,
} from './timeline.js';
import { strings } from './i18n.js';
import * as store from './store.js';

const $ = id => document.getElementById(id);
const all = selector => document.querySelectorAll(selector);

// ---- Settings and language

const settings = {
  lang: navigator.language?.startsWith('fr') ? 'fr' : 'en',
  wpm: 160, preset: 'natural', size: 32, top: 14, guide: true,
  still: matchMedia('(prefers-reduced-motion: reduce)').matches,
  ...JSON.parse(localStorage.getItem('cue.settings') || '{}'),
};
const saveSettings = () => localStorage.setItem('cue.settings', JSON.stringify(settings));
const t = (key, values = {}) => strings[settings.lang][key].replace(/\{(\w+)\}/g, (_, name) => values[name]);

const clockText = ms => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const spokenTime = ms => {
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60 ? `${s % 60} s` : ''}`.trim();
};

// ---- Screens and notices

let screen = 'write';
function show(name) {
  screen = document.body.dataset.screen = name;
  for (const id of ['write', 'studio', 'review', 'takes']) $(id).hidden = id !== name;
  notify('');
  scrollTo(0, 0);
  if (name === 'write') countTakes();
}
function notify(text) {
  if (screen === 'studio') { if (text) setHint(text); return; }
  $(screen).querySelector('.notice span').textContent = text;
  $('undo').hidden = true;
}

// ---- Script page

const script = $('script');
const isSample = text => Object.values(strings).some(s => s.sample === text);
let undoText = null;

function scriptChanged() {
  localStorage.setItem('cue.script', script.value);
  const { words, total } = parse(script.value, settings.preset);
  $('estimate').textContent = words ? t('estimate', { n: words, time: spokenTime(duration(total, settings.wpm)) }) : t('empty');
  $('rehearse').disabled = $('openCamera').disabled = !words;
}
function edit(text, message, caret = null) {
  undoText = script.value;
  script.value = text;
  if (caret !== null) script.setSelectionRange(caret, caret);
  scriptChanged();
  notify(message);
  $('undo').hidden = false;
}

script.oninput = () => { notify(''); scriptChanged(); };
$('undo').onclick = () => { script.value = undoText; scriptChanged(); notify(''); };
$('clear').onclick = () => { edit('', t('cleared')); script.focus(); };
$('suggest').onclick = () => {
  const text = suggestPauses(script.value);
  text === script.value ? notify(t('suggestedNone')) : edit(text, t('suggested'));
};
$('paste').onclick = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) return;
    const { value, selectionStart: from, selectionEnd: to } = script;
    edit(isSample(value) ? text : value.slice(0, from) + text + value.slice(to), t('pasted'));
  } catch { notify(t('pasteBlocked')); script.focus(); }
};
for (const button of all('[data-mark]')) {
  button.onpointerdown = e => e.preventDefault(); // Keeps the caret and the phone keyboard in place.
  button.onclick = () => {
    const { mark } = button.dataset;
    const change = mark === '|' ? addPause(script.value, script.selectionStart) : toggleCue(script.value, script.selectionStart, mark);
    change ? edit(change.text, t('marked'), change.caret) : notify(t('tapWord'));
  };
}

function setPace(wpm) {
  settings.wpm = wpm;
  for (const input of all('.wpm')) input.value = wpm;
  for (const out of all('.wpmText')) out.textContent = t(out.classList.contains('target') ? 'target' : 'wpm', { n: wpm });
  saveSettings();
  scriptChanged();
}
for (const input of all('.wpm')) input.oninput = () => setPace(+input.value);
for (const input of all('[name=preset]')) input.onchange = () => { settings.preset = input.value; applyLanguage(); };

function applyLanguage() {
  document.documentElement.lang = settings.lang;
  for (const el of all('[data-t]')) el.textContent = t(el.dataset.t);
  for (const el of all('[data-t-label]')) el.setAttribute('aria-label', t(el.dataset.tLabel));
  for (const el of all('[data-t-placeholder]')) el.placeholder = t(el.dataset.tPlaceholder);
  $('lang').textContent = t('switchLang');
  $('lang').lang = t('switchCode');
  $('openCamera').textContent = t('camera');
  $('presetName').textContent = t(settings.preset);
  $('presetHelp').textContent = t(`${settings.preset}Help`);
  document.querySelector(`[name=preset][value=${settings.preset}]`).checked = true;
  setPace(settings.wpm);
  setState(state);
}
$('lang').onclick = () => {
  const sample = isSample(script.value);
  settings.lang = t('switchCode');
  if (sample) script.value = t('sample');
  notify('');
  applyLanguage();
};

// ---- Ribbon

const NEIGHBOUR = 0.8, RADIUS = 900; // The arc bends around the lens above it.
let timeline = parse(''), dir = 'ltr', pos = 0, drawn = -1;
const words = new Map();

function wordElement(i) {
  let el = words.get(i);
  if (el) return el;
  const token = timeline.tokens[i];
  el = document.createElement('span');
  el.dir = dir;
  if (token.cue) {
    const arrow = document.createElement('i');
    arrow.className = `icon ${token.cue === 'lift' ? 'up' : 'down'}`;
    el.append(arrow);
  }
  if (token.rest) el.innerHTML = '<i class="icon rest"></i>';
  else el.append(token.text);
  $('ribbon').append(el);
  words.set(i, el);
  return el;
}
function place(el, x, scale) {
  el.style.opacity = x === null ? 0 : 1;
  if (x === null) return;
  el.style.transform = `translate(-50%) translate(${x}px, ${-(x * x) / (2 * RADIUS)}px) rotate(${-x / RADIUS}rad) scale(${scale})`;
}
function drawRibbon() {
  const { tokens } = timeline;
  const index = locate(timeline, pos);
  drawn = index;
  const from = Math.max(0, index - 1), to = Math.min(tokens.length, index + 4);
  for (const [i, el] of words) if (i < from || i >= to) { el.remove(); words.delete(i); }

  for (let i = from; i < to; i++) {
    const { cue } = tokens[i];
    const el = wordElement(i);
    el.className = i < index ? 'past' : i === index ? 'now' : cue ?? '';
    el.style.setProperty('--arrow', cue ? `var(--${cue})` : '');
  }
  const wide = i => (i >= 0 && i < tokens.length ? words.get(i).offsetWidth : 0);
  const upcoming = [];
  for (let i = index + 1; i < to; i++) upcoming.push(wide(i) * NEIGHBOUR);
  const layout = arrange({
    current: wide(index) || 1,
    previous: index > 0 ? wide(index - 1) * NEIGHBOUR : 0,
    upcoming,
    width: $('ribbon').clientWidth - 20,
  });
  const side = dir === 'rtl' ? -1 : 1;
  if (index < tokens.length) place(words.get(index), 0, layout.scale);
  if (index > 0) place(words.get(index - 1), layout.previous && layout.previous * side, layout.scale * NEIGHBOUR);
  upcoming.forEach((_, n) => place(words.get(index + 1 + n), layout.next[n] === undefined ? null : layout.next[n] * side, layout.scale * NEIGHBOUR));

  const token = tokens[index];
  if (state === 'running' || state === 'paused') {
    if (!token) setHint(t(stream ? 'hintEndRecording' : 'hintEnd'));
    else setHint(token.rest ? t('hintPause') : token.cue === 'lift' ? t('hintLift') : token.cue === 'lower' ? t('hintLower') : '', token.cue);
  }
}
function redraw() {
  for (const el of words.values()) el.remove();
  words.clear();
  if (screen === 'studio') drawRibbon();
}
function setHint(text, kind = '') { $('hint').textContent = text; $('hint').className = kind ?? ''; }

function applyDisplay() {
  $('ribbon').style.fontSize = `${settings.size}px`;
  $('ribbon').style.top = `${settings.top}px`;
  $('guide').style.display = settings.guide ? '' : 'none';
  document.body.classList.toggle('still', settings.still);
  $('size').value = settings.size;
  $('top').value = settings.top;
  $('showGuide').checked = settings.guide;
  $('still').checked = settings.still;
  saveSettings();
  redraw();
}
$('size').oninput = e => { settings.size = +e.target.value; applyDisplay(); };
$('top').oninput = e => { settings.top = +e.target.value; applyDisplay(); };
$('showGuide').onchange = e => { settings.guide = e.target.checked; applyDisplay(); };
$('still').onchange = e => { settings.still = e.target.checked; applyDisplay(); };
$('display').onclick = () => {
  $('displayOptions').hidden = !$('displayOptions').hidden;
  $('display').setAttribute('aria-expanded', !$('displayOptions').hidden);
};
addEventListener('resize', redraw);
document.fonts.ready.then(redraw);

// ---- Camera and microphone

let stream = null, audio = null, analyser = null, samples = null, level = 0;

async function openCamera() {
  if (!isSecureContext) throw new DOMException('', 'Insecure');
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new DOMException('', 'Unsupported');
  // Phones swap these two when held upright, so 1920 × 1080 comes back as 1080 × 1920.
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false },
    video: { facingMode: 'user', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } },
  });
  $('cam').srcObject = stream;
  await $('cam').play();
  // A stuck camera can "open" and never send a picture. Until it does, the size reads as 0 or 2 pixels.
  for (let tries = 0; $('cam').videoWidth < 16; tries++) {
    if (tries === 50) throw new DOMException('', 'NotReadableError');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  for (const track of stream.getTracks()) track.onended = () => finish('savedEnded');
  stream.getAudioTracks()[0].onmute = () => { if (state === 'running') micWasCut = true; };
  try {
    audio = new AudioContext();
    analyser = audio.createAnalyser();
    samples = new Float32Array(analyser.fftSize);
    audio.createMediaStreamSource(stream).connect(analyser);
    audio.resume();
  } catch { analyser = null; } // No meter is better than a fake one. Recording does not need it.
  $('meter').hidden = !analyser;
}
function closeCamera() {
  for (const track of stream?.getTracks() ?? []) { track.onended = null; track.stop(); }
  audio?.close();
  stream = audio = analyser = null;
  $('cam').srcObject = null;
}
function cameraError({ name }) {
  const known = {
    Insecure: 'errInsecure', Unsupported: 'errUnsupported', NotAllowedError: 'errDenied', SecurityError: 'errDenied',
    NotFoundError: 'errMissing', NotReadableError: 'errBusy', AbortError: 'errBusy',
  };
  return known[name] ? t(known[name]) : t('errOther', { name });
}
function drawMeter() {
  analyser.getFloatTimeDomainData(samples);
  let sum = 0;
  for (const s of samples) sum += s * s;
  const db = 10 * Math.log10(sum / samples.length + 1e-9);
  const now = Math.min(1, Math.max(0, (db + 60) / 50)); // −60 dB is silence, −10 dB is full.
  level = Math.max(now, level * 0.9);
  $('meter').querySelector('i').style.transform = `scaleX(${level.toFixed(3)})`;
}

// ---- Studio: idle, countdown, running, paused, finalizing

let state = 'idle', elapsed = 0, last = 0, opening = false, counting = 0, wake = null;

function setState(next) {
  state = document.body.dataset.state = next;
  const active = next === 'running' || next === 'paused';
  const label = active ? 'stop' : next === 'countdown' ? 'cancel' : stream ? 'record' : 'start';
  $('action').querySelector('span').textContent = t(label);
  $('action').disabled = next === 'finalizing';
  $('hold').textContent = t(next === 'paused' ? 'resume' : 'pause');
  $('hold').disabled = $('rewind').disabled = !active;
  $('leave').disabled = next !== 'idle';
  if (active) navigator.wakeLock?.request('screen').then(lock => { wake?.release(); wake = lock; }, () => {});
  else { wake?.release(); wake = null; }
}

async function openStudio(withCamera) {
  if (opening) return;
  opening = true;
  if (withCamera) {
    const from = screen;
    $('openCamera').textContent = t('opening');
    const nudge = setTimeout(() => notify(t('errWaiting')), 8000);
    try { await openCamera(); } catch (error) {
      closeCamera();
      if (from !== 'write') show('write');
      notify(cameraError(error));
      return;
    } finally { clearTimeout(nudge); opening = false; $('openCamera').textContent = t('camera'); }
  }
  opening = false;
  const ready = stream ? await cameraSummary() : t('readyRehearsal');
  timeline = parse(script.value, settings.preset);
  dir = direction(script.value);
  document.body.classList.toggle('rehearsal', !stream);
  $('meter').hidden = !analyser;
  show('studio');
  setState('idle');
  restart();
  applyDisplay();
  setHint(ready);
  requestAnimationFrame(frame);
}
async function cameraSummary() {
  const { videoWidth: w, videoHeight: h } = $('cam');
  const { quota = Infinity, usage = 0 } = (await navigator.storage?.estimate?.().catch(() => null)) ?? {};
  const mb = Math.floor((quota - usage) / 1e6);
  if (mb < 300) return t('lowSpace', { mb, min: Math.floor(mb / 60) });
  return t(w > h ? 'readyWide' : 'readyCamera', { w, h });
}
function restart() {
  pos = elapsed = 0;
  $('clock').textContent = clockText(0);
  $('progress').value = 0;
  redraw();
}

function frame() {
  if (screen !== 'studio') return;
  requestAnimationFrame(frame);
  if (analyser) drawMeter();
  if (state !== 'running') return;
  const now = performance.now(), ms = now - last;
  last = now;
  elapsed += ms;
  pos = advance(pos, ms, settings.wpm, timeline.total);
  $('clock').textContent = clockText(elapsed);
  $('progress').value = pos / timeline.total;
  if (locate(timeline, pos) !== drawn) drawRibbon();
  if (pos >= timeline.total && !stream) finish();
}
function run() {
  last = performance.now();
  setState('running');
  drawRibbon();
}

$('action').onclick = () => {
  if (state === 'running' || state === 'paused') return finish();
  if (state === 'countdown') return cancelCountdown();
  if (state !== 'idle') return;
  restart();
  if (!stream) return run();
  setState('countdown');
  setHint('');
  let left = 3;
  $('count').textContent = left;
  $('count').hidden = false;
  counting = setInterval(() => {
    $('count').textContent = --left;
    if (left) return;
    cancelCountdown();
    record();
  }, 1000);
};
function cancelCountdown() {
  clearInterval(counting);
  $('count').hidden = true;
  setState('idle');
}
$('hold').onclick = () => {
  if (state === 'running') { recorder?.pause(); setState('paused'); }
  else if (state === 'paused') { recorder?.resume(); run(); }
};
$('rewind').onclick = () => { pos = rewind(timeline, pos); $('progress').value = pos / timeline.total; drawRibbon(); };
$('leave').onclick = () => { closeCamera(); show('write'); };
$('rehearse').onclick = () => openStudio(false);
$('openCamera').onclick = () => openStudio(true);

// ---- Recording

// H.264 + AAC by name: a bare video/mp4 may give VP9 or Opus, which some apps refuse.
const FORMATS = ['video/mp4;codecs=avc1.640028,mp4a.40.2', 'video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm'];
let recorder = null, take = null, stopped = null, writes = null, unsaved = [], storageError = null, micWasCut = false;

function record() {
  const mimeType = FORMATS.find(f => MediaRecorder.isTypeSupported(f));
  const title = timeline.tokens.filter(w => !w.rest).slice(0, 7).map(w => w.text).join(' ');
  take = { id: Date.now(), title, type: mimeType?.split(';')[0] ?? 'video/webm', width: $('cam').videoWidth, height: $('cam').videoHeight, ms: 0, bytes: 0, done: false };
  unsaved = [];
  storageError = null;
  micWasCut = false;
  let n = 0;
  try {
    recorder = new MediaRecorder(stream, {
      mimeType, videoBitsPerSecond: 8e6, audioBitsPerSecond: 128e3,
      // Chrome only hands over MP4 data at a keyframe. Left alone that is every 5 s or more, all lost in a crash.
      videoKeyFrameIntervalDuration: 1000,
    });
    stopped = new Promise(resolve => { recorder.onstop = resolve; });
    recorder.onstart = run;
    recorder.onerror = () => finish('savedError');
    recorder.ondataavailable = ({ data }) => { if (data.size) keep(data, n++); };
    writes = store.putTake(take).catch(error => { storageError = error; });
    recorder.start(1000);
  } catch {
    recorder = null;
    setHint(t('errRecorder'));
    return;
  }
  setState('finalizing'); // Ignores taps until the recorder reports that capture has begun.
  navigator.storage?.persist?.().catch(() => {});
}
// After a failed write every later piece stays in memory, so the order is kept.
function keep(data, n) {
  writes = writes.then(async () => {
    if (!storageError) {
      try { return await store.addChunk(take.id, n, await data.arrayBuffer()); } catch (error) { storageError = error; }
    }
    unsaved.push(data);
    if (state === 'running' || state === 'paused') finish();
  });
}

async function finish(reason) {
  if (state === 'countdown') { cancelCountdown(); }
  if (state !== 'running' && state !== 'paused') {
    if (reason === 'savedEnded' && screen === 'studio' && !recorder) { closeCamera(); show('write'); notify(t('errLost')); }
    return;
  }
  if (!stream) {
    setState('idle');
    setHint(t('rehearsed', { time: spokenTime(elapsed) }));
    return;
  }
  setState('finalizing');
  setHint(t('saving'));
  take.ms = Math.round(elapsed);
  if (recorder.state !== 'inactive') recorder.stop();
  await stopped;
  await writes;
  recorder = null;
  closeCamera();

  let blob = await store.readTake(take).catch(() => new Blob());
  if (unsaved.length) blob = new Blob([blob, ...unsaved], { type: take.type });
  Object.assign(take, { bytes: blob.size, done: true });
  if (!storageError) await store.putTake(take).catch(error => { storageError = error; });
  setState('idle');
  if (!blob.size) {
    await store.deleteTake(take.id).catch(() => {});
    show('write');
    return notify(t('nothingRecorded'));
  }
  openReview(take, blob);
  if (storageError) notify(t('storageFull'));
  else if (reason) notify(t(reason));
  else if (micWasCut) notify(t('micCut'));
}

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { audio?.resume(); return; }
  if (state === 'countdown') cancelCountdown();
  else if (stream) finish('savedHidden');
  else if (state === 'running') setState('paused');
});
addEventListener('beforeunload', e => { if (recorder || (storageError && screen === 'review')) e.preventDefault(); });

// ---- Review and takes

let reviewed = null, url = null, file = null;

const describe = ({ id, ms, bytes, width, height, recovered }) => [
  new Date(id).toLocaleString(settings.lang, { dateStyle: 'medium', timeStyle: 'short' }),
  recovered ? t('recovered') : spokenTime(ms),
  `${(bytes / 1e6).toLocaleString(settings.lang, { maximumFractionDigits: 1 })} ${settings.lang === 'fr' ? 'Mo' : 'MB'}`,
  `${width}\u00a0×\u00a0${height}`,
].join(', ');

function openReview(entry, blob) {
  reviewed = entry;
  const stamp = new Date(entry.id - new Date(entry.id).getTimezoneOffset() * 60000).toISOString().slice(0, 16).replace(/[T:]/g, '-');
  file = new File([blob], `cue-${stamp}.${entry.type.includes('mp4') ? 'mp4' : 'webm'}`, { type: entry.type });
  url = URL.createObjectURL(file);
  $('playback').src = $('save').href = url;
  $('save').download = file.name;
  $('takeInfo').textContent = describe(entry);
  $('share').hidden = !navigator.canShare?.({ files: [file] });
  show('review');
}
function closeReview() {
  $('playback').pause();
  $('playback').removeAttribute('src');
  $('playback').load();
  URL.revokeObjectURL(url);
  reviewed = url = file = null;
}
// Browser recordings can lack a length, which breaks seeking. Jumping to the end makes the player find it.
$('playback').onloadedmetadata = ({ target }) => {
  if (target.duration !== Infinity) return;
  target.ontimeupdate = () => { target.ontimeupdate = null; target.currentTime = 0; };
  target.currentTime = 1e7;
};
$('share').onclick = () => navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') notify(t('shareFailed')); });
$('retake').onclick = () => { closeReview(); openStudio(true); };
$('remove').onclick = async () => {
  if (!confirm(t('confirmDelete'))) return;
  await store.deleteTake(reviewed.id).catch(() => {});
  closeReview();
  openTakes();
};
$('reviewBack').onclick = () => { closeReview(); openTakes(); };

async function openTakes() {
  show('takes');
  let list = [];
  try { list = await store.listTakes(); } catch { notify(t('storageBlocked')); }
  $('noTakes').hidden = list.length > 0;
  $('takeList').replaceChildren(...list.map(entry => {
    const item = document.createElement('li'), button = document.createElement('button'), info = document.createElement('small');
    info.textContent = describe(entry);
    button.append(entry.title || t('untitled'), info);
    button.onclick = async () => {
      const blob = await store.readTake(entry).catch(() => null);
      blob?.size ? openReview(entry, blob) : notify(t('readFailed'));
    };
    item.append(button);
    return item;
  }));
}
const countTakes = () => store.listTakes().then(({ length }) => { $('takeCount').textContent = length ? `(${length})` : ''; }, () => {});
$('toTakes').onclick = openTakes;
$('takesBack').onclick = () => { show('write'); };

// ---- Start

script.value = localStorage.getItem('cue.script') ?? t('sample');
applyLanguage();
applyDisplay();
store.recoverTakes()
  .then(saved => {
    countTakes();
    if (saved) notify(t('recoveredTakes'));
  })
  .catch(() => notify(t('storageBlocked')));
navigator.serviceWorker?.register('sw.js').catch(() => {});
