(() => {
'use strict';
const $ = id => document.getElementById(id);
const emu = new Videopac();
window.vpEmu = emu;   // handy for debugging in the browser console

/* ---------------- storage (best effort) ---------------- */
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};
const toB64 = u8 => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const fromB64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
const hex = n => (n >>> 0).toString(16).toUpperCase().padStart(8, '0');

/* ---------------- keys ---------------- */
// Matrix index = row * 8 + column = the character code the BIOS returns. 10 and 11 are not wired to any key
// (YES and NO share the Y and N lines, as MAME has it); rows 6 and 7 exist only on the G7400.
const KEY_LABEL = ['0','1','2','3','4','5','6','7','8','9',null,null,'SPACE','?','L','P','+','W','E','R','T','U','I','O',
  'Q','S','D','F','G','H','J','K','A','Z','X','C','V','B','M','.','−','×','÷','=','Y','N','CLEAR','ENTER',
  'RET','LOCK',':','|',']','¨',',','<','SHIFT','BREAK','CNTL',null,null,null,null,'ESC'];
const KEY_ALT = { 0: '#', 1: '!', 2: '"', 3: '£', 4: '$', 5: '%', 6: '&', 7: "'", 8: '(', 9: ')', 16: '↑', 40: '↓', 41: '↖', 42: '←', 43: '→',
  46: ';', 47: '_', 50: '*', 51: '@', 52: '[', 53: '^', 54: '/', 55: '>' };
const KEY_NAME = k => k === 44 ? 'Y / YES' : k === 45 ? 'N / NO' : KEY_LABEL[k];
/* Physical layouts. Columns count in half keys; a row entry is [key, first column, width in half keys].
   'R' is the reset key, which is wired to the CPU reset line rather than the matrix. */
const row = (keys, c0) => keys.map((k, i) => [k, c0 + 2 * i, 2]);
const KB_LAYOUTS = {
  g7000: { cols: 20, groups: [
    { labels: [['NUMERIC', 1, 20]], rows: [row([0,1,2,3,4,5,6,7,8,9], 1)] },
    { red: true, labels: [['FUNCTION', 1, 10], ['INPUT', 11, 18], ['RESET', 19, 20]],
      rows: [row([16,40,41,42,43], 1).concat([[44,11,2,'YES'],[45,13,2,'NO'],[46,15,2],[47,17,2],['R',19,2]])] },
    { labels: [['ALPHA', 1, 20]], rows: [row([24,17,18,19,20,44,21,22,23,15], 1), row([32,25,26,27,28,29,30,31,14], 2),
      row([33,34,35,36,37,45,38,39,13], 3), [[12, 1, 20]]] }
  ] },
  // The G7400 adds twelve keys (MAME's matrix rows 6 and 7) and second legends; where those extra keys sit is a best guess.
  g7400: { cols: 24, groups: [
    { labels: [['NUMERIC', 1, 20]], rows: [row([0,1,2,3,4,5,6,7,8,9], 1).concat([[52,21,2],[63,23,2]])] },
    { red: true, labels: [['FUNCTION', 1, 10], ['INPUT', 11, 18], ['RESET', 23, 24]],
      rows: [row([16,40,41,42,43], 1).concat([[44,11,2,'YES'],[45,13,2,'NO'],[46,15,2],[47,17,2],[57,19,2],[58,21,2],['R',23,2]])] },
    { labels: [['ALPHA', 1, 24]], rows: [row([24,17,18,19,20,44,21,22,23,15], 1).concat([[50,21,2],[51,23,2]]),
      row([32,25,26,27,28,29,30,31,14], 2).concat([[53,20,2],[48,22,3]]),
      row([33,34,35,36,37,45,38,39,13], 3).concat([[54,21,2],[55,23,2]]),
      [[49,1,3],[12,5,16],[56,21,4]]] }
  ] }
};
const CODE_KEY_BASE = { Space: 12, Slash: 13, Equal: 43, Minus: 40, Period: 39, Enter: 47, NumpadEnter: 47, Backspace: 46, Delete: 46,
  NumpadAdd: 16, NumpadMultiply: 41, NumpadDivide: 42, NumpadSubtract: 40, F1: 44, F2: 45 };
// laptops without a number pad: G7000 puts + × ÷ on spare keys; the G7400 needs those keys for its own symbols
const CODE_KEY_G7000 = { BracketRight: 16, Quote: 41, Backslash: 42 };
const CODE_KEY_G7400 = { Semicolon: 50, Backslash: 51, BracketRight: 52, BracketLeft: 55, Quote: 53, Comma: 54, CapsLock: 49,
  ShiftLeft: 56, ControlLeft: 58, Escape: 63, End: 57, Pause: 57, NumpadEnter: 48 };
let CODE_KEY = {};
const CODE_KEY_COMMON = {};
for (let i = 0; i < 10; i++) CODE_KEY_COMMON['Digit' + i] = i;
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach(ch => { const k = KEY_LABEL.indexOf(ch); if (k >= 0) CODE_KEY_COMMON['Key' + ch] = k; });
const JOY_CODES = {
  ArrowUp: [0, 1], ArrowRight: [0, 2], ArrowDown: [0, 4], ArrowLeft: [0, 8], ShiftRight: [0, 16], ControlRight: [0, 16],
  Numpad8: [1, 1], Numpad6: [1, 2], Numpad2: [1, 4], Numpad5: [1, 4], Numpad4: [1, 8], Numpad0: [1, 16]
};

/* ---------------- settings ---------------- */
const PAD_BUTTONS = [['A', 0], ['B', 1], ['X', 2], ['Y', 3], ['LB', 4], ['RB', 5], ['LT', 6], ['RT', 7], ['Select', 8], ['Start', 9]];
const DEFAULT_MAP = { 0: 'fire', 1: 'fire', 2: 'fire', 3: 'fire', 4: 3, 5: 4, 6: 46, 7: 47, 8: 2, 9: 1 };
const S = Object.assign({ tv: 'auto', showFps: false, resume: true, plus: 'auto', kbd: 'auto', glow: true, touch: 'auto', fold: 'auto', foldFit: 'fill', foldFix: 0, look: 'crt', vol: 70, both: true, swap: false,
  spaceFire: true, map: DEFAULT_MAP }, store.get('vp.settings', {}));
S.map = Object.assign({}, DEFAULT_MAP, S.map);
for (const n in S.map) if (S.map[n] === 10 || S.map[n] === 11) S.map[n] += 34;   // old YES/NO codes -> Y/N lines
const saveSettings = () => store.set('vp.settings', S);

/* ---------------- toast ---------------- */
let toastT = 0;
function toast(msg, err) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, err ? 5200 : 2600);
}

/* ---------------- machine state ---------------- */
let realBios = null, cart = null, paused = false;

function applyPlus() {
  const info = emu.biosInfo || { plus: false };
  emu.plusMode = realBios ? (S.plus === 'auto' ? !!info.plus : S.plus === 'on') : false;
  emu.setPalette();
  $('chipPlus').textContent = emu.plusMode ? 'Videopac+ on' : 'Videopac+ off';
  $('chipPlus').className = 'chip' + (emu.plusMode ? ' on' : '');
}
/* TV standard. Auto works like RetroArch's O2EM core: NTSC (60 Hz, Odyssey²) for the G7000 / Odyssey² BIOS,
   PAL (50 Hz) for the G7400, C52 and Jopac BIOS, which only exist as European machines. */
function tvStandard() {
  if (S.tv === 'PAL' || S.tv === 'NTSC') return S.tv;
  return realBios && emu.biosInfo && emu.biosInfo.region === 'PAL' ? 'PAL' : 'NTSC';
}
function applyRegion() {
  emu.setRegion(tvStandard());
  if (actx) emu.setSampleRate(actx.sampleRate);
  $('chipRegion').textContent = (tvStandard() === 'PAL' ? 'PAL 50 Hz' : 'NTSC 60 Hz') + (S.tv === 'auto' ? ' (auto)' : '');
}

function boot() {
  if (realBios) emu.loadBios(realBios); else emu.loadBios(DEMO_BIOS);
  if (cart) emu.loadCart(cart.data); else emu.ejectCart();
  applyPlus(); applyRegion(); buildKeyboard();
  emu.reset();
  renderSlots();
}

function setBios(data, quiet) {
  if (data.length !== 1024) throw new Error('A Videopac BIOS is exactly 1024 bytes. This file is ' + data.length + ' bytes.');
  realBios = data;
  store.set('vp.bios', toB64(data));
  boot();
  if (!quiet) toast('BIOS loaded: ' + emu.biosInfo.name + (cart ? '' : '. Insert a cartridge to play.'));
}

function setCart(name, data, quiet) {
  const probe = new Videopac();
  probe.loadCart(data);               // validates size, throws a readable error
  cart = { name: name.replace(/\.(bin|rom|o2|zip)$/i, ''), data, crc: probe.cartCrc };
  boot();
  rememberCart(cart);
  if (!quiet) toast(realBios ? 'Inserted ' + cart.name : 'Cartridge inserted. Load a BIOS to play it.');
}

function ejectCart() { cart = null; boot(); toast('Cartridge ejected'); }

function renderSlots() {
  const bn = $('biosName'), bm = $('biosMeta');
  if (realBios) {
    bn.textContent = emu.biosInfo.name; bn.className = 'val';
    bm.textContent = 'CRC ' + hex(emu.biosCrc); $('slotBios').classList.add('loaded');
  } else {
    bn.textContent = 'Not loaded, showing the controller test'; bn.className = 'val empty';
    bm.textContent = 'o2rom.bin or g7400.bin, 1 KB'; $('slotBios').classList.remove('loaded');
  }
  const cn = $('cartName'), cm = $('cartMeta');
  if (cart) {
    cn.textContent = cart.name; cn.className = 'val';
    cm.textContent = (cart.data.length / 1024) + ' KB · CRC ' + hex(cart.crc); $('slotCart').classList.add('loaded');
  } else {
    cn.textContent = 'Empty'; cn.className = 'val empty'; cm.textContent = '.bin, .rom or .zip'; $('slotCart').classList.remove('loaded');
  }
  $('btnEject').disabled = !cart;
  renderRecent();
}

/* recent cartridges */
function rememberCart(c) {
  let list = store.get('vp.recent', []).filter(r => r.crc !== c.crc);
  list.unshift({ name: c.name, crc: c.crc, b64: toB64(c.data) });
  list = list.slice(0, 12);
  while (list.length && !store.set('vp.recent', list)) list.pop();
  renderRecent();
}
function renderRecent() {
  const list = store.get('vp.recent', []), ul = $('recent');
  ul.textContent = '';
  $('recentWrap').hidden = list.length === 0;
  list.forEach(r => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'pick' + (cart && cart.crc === r.crc ? ' cur' : ''); b.textContent = r.name; b.title = 'Insert ' + r.name;
    b.onclick = () => { try { setCart(r.name, fromB64(r.b64)); } catch (e) { toast(e.message, true); } };
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'x'; x.textContent = '×'; x.setAttribute('aria-label', 'Remove ' + r.name + ' from recent');
    x.onclick = () => { store.set('vp.recent', store.get('vp.recent', []).filter(q => q.crc !== r.crc)); renderRecent(); };
    li.append(b, x); ul.append(li);
  });
}

/* ---------------- file loading ---------------- */
async function unzip(buf) {
  const u8 = new Uint8Array(buf), dv = new DataView(buf);
  let e = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('This zip file could not be read.');
  const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const list = [];
  for (let k = 0; k < n && dv.getUint32(p, true) === 0x02014b50; k++) {
    const nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    list.push({ method: dv.getUint16(p + 10, true), csize: dv.getUint32(p + 20, true), usize: dv.getUint32(p + 24, true),
      lo: dv.getUint32(p + 42, true), name: new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nl)) });
    p += 46 + nl + xl + cl;
  }
  const files = list.filter(f => !f.name.endsWith('/') && f.usize > 0 && f.usize <= 16384);
  files.sort((a, b) => (/\.(bin|rom|o2)$/i.test(b.name) - /\.(bin|rom|o2)$/i.test(a.name)) || b.usize - a.usize);
  const f = files[0];
  if (!f) throw new Error('No cartridge or BIOS image found inside the zip file.');
  const h = f.lo, start = h + 30 + dv.getUint16(h + 26, true) + dv.getUint16(h + 28, true);
  const raw = u8.subarray(start, start + f.csize);
  const name = f.name.split('/').pop();
  if (f.method === 0) return { name, data: raw.slice() };
  if (f.method !== 8) throw new Error('This zip uses a compression method the browser cannot unpack.');
  if (typeof DecompressionStream === 'undefined') throw new Error('This browser cannot unpack zip files. Unzip the file first.');
  const out = await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer();
  return { name, data: new Uint8Array(out) };
}

async function readFile(file) {
  const buf = await file.arrayBuffer();
  if (/\.zip$/i.test(file.name) || (buf.byteLength > 4 && new DataView(buf).getUint32(0, true) === 0x04034b50)) return unzip(buf);
  return { name: file.name, data: new Uint8Array(buf) };
}

async function handleFile(file, kind) {
  try {
    const { name, data } = await readFile(file);
    if (kind === 'bios' || (kind === 'auto' && data.length === 1024)) setBios(data);
    else setCart(name, data);
  } catch (e) { toast(e.message, true); }
  unlockAudio();
}
$('fileBios').onchange = e => { const f = e.target.files[0]; if (f) handleFile(f, 'bios'); e.target.value = ''; };
$('fileCart').onchange = e => { const f = e.target.files[0]; if (f) handleFile(f, 'cart'); e.target.value = ''; };
$('btnEject').onclick = ejectCart;

/* Files load only through the Load BIOS and Insert buttons. A file dropped on the page is
   ignored, so the browser does not open it in place of the emulator. */
window.addEventListener('dragover', e => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; });
window.addEventListener('drop', e => e.preventDefault());

/* ---------------- audio ----------------
   iPhone/iPad notes:
   - The audio context may only start from a tap, and iOS only honours touchend/click, so every
     gesture retries until the context reports 'running' (it can also drop to 'interrupted' after
     a call, Siri or switching apps).
   - The ring/silent switch mutes Web Audio unless the page plays as media: Safari's Audio Session
     API is used where present, otherwise a silent looping <audio> element does the same job.
   - Samples go to an AudioWorklet; ScriptProcessor is only a fallback (unreliable in Safari). */
let actx = null, muted = false, workletPort = null, spNode = null, outReady = false, silentEl = null;
let spRing = null, hpX = 0, hpY = 0, lp = 0;
/* Sound buffer with dynamic rate control. The emulator delivers one frame of samples at a time, paced by the screen;
   the sound card consumes them at its own clock. Instead of dropping samples when the two drift apart (an audible
   click), the reader plays up to 0.5% faster when too much is queued and slower when too little: a pitch change
   nobody can hear. Shared by the AudioWorklet and the ScriptProcessor fallback. */
class DrcRing {
  constructor(rate) {
    this.n = 32768; this.buf = new Float32Array(this.n); this.h = 0; this.pos = 0; this.last = 0;
    this.target = Math.round(rate * 0.06); this.started = false;
  }
  fill() { return (this.h - Math.floor(this.pos) + this.n) % this.n; }
  write(d, len) {
    const b = this.buf, n = this.n; let h = this.h;
    for (let i = 0; i < len; i++) { b[h] = d[i]; h = (h + 1) % n; }
    this.h = h;
    if (this.fill() > this.target * 6) this.pos = (h - this.target + n) % n;   // far behind (page was hidden): skip ahead once
  }
  read(o) {
    const b = this.buf, n = this.n;
    let fill = this.fill();
    if (!this.started && fill >= this.target) this.started = true;
    const step = 1 + Math.max(-0.005, Math.min(0.005, (fill - this.target) / this.target * 0.01));
    for (let i = 0; i < o.length; i++) {
      if (this.started && fill > 2) {
        const p = Math.floor(this.pos), f = this.pos - p, a = b[p];
        this.last = a + (b[(p + 1) % n] - a) * f;
        this.pos += step; if (this.pos >= n) this.pos -= n;
        fill -= step;
      } else { this.started = false; this.last *= 0.98; }        // ran dry: fade, then wait until the buffer is refilled
      o[i] = this.last;
    }
  }
}
const WORKLET_SRC = DrcRing.toString() + `
class VPOut extends AudioWorkletProcessor {
  constructor() {
    super();
    this.r = new DrcRing(sampleRate);
    this.port.onmessage = e => { const { d, len } = e.data; this.r.write(d, len); this.port.postMessage(d, [d.buffer]); };
  }
  process(inputs, outputs) {
    const out = outputs[0];
    this.r.read(out[0]);
    for (let c = 1; c < out.length; c++) out[c].set(out[0]);
    return true;
  }
}
registerProcessor('vp-out', VPOut);`;
const audioPool = [];     // sample buffers travel to the worklet and back, so no new buffer is made every frame

function silentWavUrl() {
  const n = 4410, b = new ArrayBuffer(44 + n * 2), v = new DataView(b), w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 44100, true); v.setUint32(28, 88200, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}
function playbackMode() {
  if (navigator.audioSession) {
    try { if (navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; return; } catch (e) {}
  }
  const iOS = /iP(hone|ad|od)/.test(navigator.platform) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!iOS) return;
  try {
    if (!silentEl) { silentEl = document.createElement('audio'); silentEl.setAttribute('playsinline', ''); silentEl.setAttribute('x-webkit-airplay', 'deny'); silentEl.loop = true; silentEl.src = silentWavUrl(); }
    if (silentEl.paused) silentEl.play().catch(() => {});
  } catch (e) {}
}
function buildOutput() {
  if (actx.audioWorklet && window.AudioWorkletNode) {
    const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
    actx.audioWorklet.addModule(url).then(() => {
      const node = new AudioWorkletNode(actx, 'vp-out', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
      node.connect(actx.destination);
      workletPort = node.port; workletPort.onmessage = e => { if (audioPool.length < 16) audioPool.push(e.data); };
      outReady = true; updateSoundNote();
    }).catch(() => scriptOutput());
  } else scriptOutput();
}
function scriptOutput() {
  spRing = new DrcRing(actx.sampleRate);
  spRing.target = Math.round(actx.sampleRate * 0.1);    // ScriptProcessor asks in big blocks: keep more queued
  spNode = actx.createScriptProcessor(2048, 1, 1);      // kept referenced; Safari drops unreferenced nodes
  spNode.onaudioprocess = ev => spRing.read(ev.outputBuffer.getChannelData(0));
  spNode.connect(actx.destination);
  outReady = true; updateSoundNote();
}
function updateSoundNote() {
  const on = !!(actx && actx.state === 'running' && outReady);
  $('soundNote').hidden = on;
  $('soundNote').textContent = actx ? 'Tap to turn on sound' : 'Tap, click or press a key to turn on sound';
}
function unlockAudio() {
  playbackMode();
  if (!actx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { actx = new AC({ latencyHint: 'interactive' }); } catch (e) { try { actx = new AC(); } catch (e2) { actx = null; return; } }
    emu.setSampleRate(actx.sampleRate);
    actx.onstatechange = updateSoundNote;
    buildOutput();
  }
  if (actx.state !== 'running') {
    actx.resume().then(updateSoundNote, () => {});
    try {                                                 // a one-sample buffer, played inside the tap, unlocks older iOS
      const s = actx.createBufferSource(); s.buffer = actx.createBuffer(1, 1, actx.sampleRate); s.connect(actx.destination); s.start(0);
    } catch (e) {}
  }
  updateSoundNote();
}
function pushAudio() {
  if (!actx || actx.state !== 'running' || !outReady) return;
  const n = emu.aLen, buf = emu.aBuf, g = muted || paused ? 0 : (S.vol / 100) * 0.35;
  let chunk = audioPool.pop();
  if (!chunk || chunk.length < n) chunk = new Float32Array(Math.max(2048, n));
  for (let i = 0; i < n; i++) {
    const x = buf[i];
    hpY = x - hpX + 0.995 * hpY; hpX = x;          // remove DC
    lp += (hpY - lp) * 0.45;                        // soften the square wave edges
    chunk[i] = lp * g;
  }
  if (workletPort) { workletPort.postMessage({ d: chunk, len: n }, [chunk.buffer]); return; }
  if (spRing) spRing.write(chunk, n);
  audioPool.push(chunk);
}
['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'].forEach(t => window.addEventListener(t, unlockAudio, { capture: true }));
document.addEventListener('visibilitychange', () => { if (!document.hidden && actx && actx.state !== 'running') actx.resume().then(updateSoundNote, () => {}); updateSoundNote(); });
window.vpAudioInfo = () => ({ state: actx ? actx.state : 'none', output: workletPort ? 'worklet' : spNode ? 'script' : 'none', rate: actx ? actx.sampleRate : 0, buffersReturned: audioPool.length });

/* ---------------- input ---------------- */
const kbJoy = [0, 0];
const heldKeys = new Map();     // vp key -> Set of sources
const minHold = new Map();      // vp key -> release-not-before timestamp
function keyDown(k, src) { if (!heldKeys.has(k)) heldKeys.set(k, new Set()); heldKeys.get(k).add(src); minHold.set(k, performance.now() + 90); keyVisual(k); }
function keyUp(k, src) { const s = heldKeys.get(k); if (s) { s.delete(src); if (!s.size) heldKeys.delete(k); } keyVisual(k); }

// Form controls that use the arrow keys themselves keep them; checkboxes do not, so the game keeps responding after ticking one.
const editable = el => el && ((el.tagName === 'INPUT' && el.type !== 'checkbox') || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA');
window.addEventListener('keydown', e => {
  if (editable(e.target) || e.metaKey || e.ctrlKey && e.code !== 'ControlRight' && !(e.code === 'ControlLeft' && CODE_KEY.ControlLeft)) return;
  let used = false;
  if (S.spaceFire && e.code === 'Space') { kbJoy[0] |= 16; used = true; }
  else if (JOY_CODES[e.code]) { const [p, b] = JOY_CODES[e.code]; kbJoy[p] |= b; used = true; }
  else if (e.code in CODE_KEY && !(e.code === 'Escape' && gameMode)) { if (!e.repeat) keyDown(CODE_KEY[e.code], 'kb:' + e.code); used = true; }
  if (used) e.preventDefault();
});
window.addEventListener('keyup', e => {
  if (S.spaceFire && e.code === 'Space') kbJoy[0] &= ~16;
  else if (JOY_CODES[e.code]) { const [p, b] = JOY_CODES[e.code]; kbJoy[p] &= ~b; }
  else if (e.code in CODE_KEY) keyUp(CODE_KEY[e.code], 'kb:' + e.code);
});
window.addEventListener('blur', () => { kbJoy[0] = kbJoy[1] = 0; heldKeys.clear(); document.querySelectorAll('.key.down').forEach(k => k.classList.remove('down')); });

/* on-screen membrane keyboard */
const keyEls = new Map();      // vp key -> on-screen buttons (YES and Y share a line, so one key can light two buttons)
let kbLayout = '';
function wantedKeyboard() {
  if (S.kbd !== 'auto') return S.kbd;
  return realBios && emu.biosInfo && emu.biosInfo.plus ? 'g7400' : 'g7000';
}
function resetConsole() { emu.reset(); if (paused) togglePause(); toast('Console reset'); }
function buildKeyboard() {
  const name = wantedKeyboard();
  CODE_KEY = Object.assign({}, CODE_KEY_COMMON, CODE_KEY_BASE, name === 'g7400' ? CODE_KEY_G7400 : CODE_KEY_G7000);
  if (name === kbLayout) return;
  kbLayout = name;
  const L = KB_LAYOUTS[name], m = $('membrane'), rows = [];
  m.textContent = ''; keyEls.clear();
  m.classList.toggle('g74', name === 'g7400');
  let r = 1;
  L.groups.forEach((g, gi) => {
    const top = r;
    rows.push('var(--lr)'); r++;                                     // label row; the frame's top edge runs through it
    for (const keys of g.rows) {
      for (const [k, c0, w, txt] of keys) {
        const b = document.createElement('button');
        b.type = 'button'; b.style.gridArea = r + ' / ' + (c0 + 1) + ' / ' + (r + 1) + ' / span ' + w;
        const label = txt || (k === 'R' ? '△' : KEY_LABEL[k]);
        b.className = 'key' + (k === 'R' ? ' reset' : k === 12 ? ' space' : label.length > 1 ? ' sm' : '');
        if (k === 12) b.innerHTML = '<b>SPACE</b>';
        else {
          const SHORT = { CLEAR: 'CLR', ENTER: 'ENT', BREAK: 'BRK' };
          if (SHORT[label]) b.innerHTML = '<span class="ml">' + label + '</span><span class="ms">' + SHORT[label] + '</span>';
          else b.textContent = label;
          if (name === 'g7400' && KEY_ALT[k]) { const i = document.createElement('i'); i.textContent = KEY_ALT[k]; b.prepend(i); }
        }
        b.setAttribute('aria-label', k === 'R' ? 'Reset' : 'Videopac key ' + label);
        if (k === 'R') {
          b.addEventListener('pointerdown', e => { e.preventDefault(); b.classList.add('down'); });
          const up = () => b.classList.remove('down');
          b.addEventListener('pointerup', () => { if (b.classList.contains('down')) resetConsole(); up(); });
          b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
          b.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.repeat) { e.stopPropagation(); e.preventDefault(); resetConsole(); } });
        } else {
          const src = 'scr:' + k;
          b.addEventListener('pointerdown', e => { e.preventDefault(); b.setPointerCapture && b.setPointerCapture(e.pointerId); keyDown(k, src); });
          const up = () => keyUp(k, src);
          b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('lostpointercapture', up);
          b.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.repeat) { e.stopPropagation(); e.preventDefault(); keyDown(k, src); } });
          b.addEventListener('keyup', e => { if (e.key === 'Enter') up(); });
          if (!keyEls.has(k)) keyEls.set(k, []);
          keyEls.get(k).push(b);
        }
        m.append(b);
      }
      rows.push('auto'); r++;
    }
    rows.push('var(--br)'); r++;                                      // inside bottom margin of the frame
    const f = document.createElement('div');
    f.className = 'kgrp' + (g.red ? ' red' : ''); f.style.gridArea = top + ' / 1 / ' + r + ' / -1';
    m.append(f);
    for (const [t, c0, c1] of g.labels) {
      const s = document.createElement('span');
      s.className = 'klbl' + (g.red ? ' red' : ''); s.textContent = t; s.style.gridArea = top + ' / ' + (c0 + 1) + ' / ' + (top + 1) + ' / ' + (c1 + 2);
      m.append(s);
    }
    if (gi < L.groups.length - 1) { rows.push('var(--gr)'); r++; }
  });
  m.style.gridTemplateRows = rows.join(' ');
  for (const k of heldKeys.keys()) keyVisual(k);
}
function keyVisual(k) { const els = keyEls.get(k); if (els) for (const el of els) el.classList.toggle('down', heldKeys.has(k)); }

/* touch controls */
let touchJoy = 0, touchFire = 0;
(() => {
  const pad = $('dpad'), knob = $('knob'), arrows = { 1: pad.querySelector('.u'), 2: pad.querySelector('.r'), 4: pad.querySelector('.d'), 8: pad.querySelector('.l') };
  const setDir = (bits, dx, dy) => {
    touchJoy = bits;
    for (const b in arrows) arrows[b].classList.toggle('lit', !!(bits & b));
    knob.style.transform = `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px))`;
  };
  const track = e => {
    const r = pad.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    let dx = e.clientX - cx, dy = e.clientY - cy; const d = Math.hypot(dx, dy), max = r.width * 0.3;
    if (d < r.width * 0.12) return setDir(0, 0, 0);
    const a = Math.atan2(dy, dx), oct = Math.round(a / (Math.PI / 4)) & 7;
    const bits = [2, 2 | 4, 4, 4 | 8, 8, 8 | 1, 1, 1 | 2][oct];
    if (d > max) { dx *= max / d; dy *= max / d; }
    setDir(bits, dx, dy);
  };
  pad.addEventListener('pointerdown', e => { e.preventDefault(); pad.setPointerCapture(e.pointerId); track(e); });
  pad.addEventListener('pointermove', e => { if (pad.hasPointerCapture(e.pointerId)) track(e); });
  const end = () => setDir(0, 0, 0);
  pad.addEventListener('pointerup', end); pad.addEventListener('pointercancel', end);
  const fire = $('fireBtn');
  fire.addEventListener('pointerdown', e => { e.preventDefault(); fire.setPointerCapture(e.pointerId); touchFire = 16; fire.classList.add('lit'); });
  const fup = () => { touchFire = 0; fire.classList.remove('lit'); };
  fire.addEventListener('pointerup', fup); fire.addEventListener('pointercancel', fup);
  document.querySelectorAll('[data-tkey]').forEach(b => {
    const k = +b.dataset.tkey, src = 'tch:' + k;
    b.addEventListener('pointerdown', e => { e.preventDefault(); keyDown(k, src); });
    b.addEventListener('pointerup', () => keyUp(k, src)); b.addEventListener('pointercancel', () => keyUp(k, src));
  });
})();
function isTouchDevice() { return !!(window.matchMedia && (matchMedia('(pointer: coarse)').matches || matchMedia('(any-pointer: coarse)').matches)) || (navigator.maxTouchPoints > 0 && !(window.matchMedia && matchMedia('(hover: hover)').matches)); }
function applyTouch() {
  const coarse = isTouchDevice();
  $('touchpad').hidden = !(S.touch === 'on' || (S.touch === 'auto' && coarse));
  if (typeof setGameClasses === 'function') setGameClasses();
}

/* gamepads */
let padBlocked = false, padNames = [];
const padKeyHeld = new Set();
function readPads() {
  let pads = [];
  try { pads = navigator.getGamepads ? [...navigator.getGamepads()].filter(p => p && p.connected) : []; }
  catch (e) { padBlocked = true; }
  const bits = [0, 0], nowKeys = new Set();
  pads.slice(0, 2).forEach((p, i) => {
    let b = 0;
    const btn = n => p.buttons[n] && (p.buttons[n].pressed || p.buttons[n].value > 0.5);
    const ax = p.axes[0] || 0, ay = p.axes[1] || 0;
    if (btn(12) || ay < -0.45) b |= 1;
    if (btn(15) || ax > 0.45) b |= 2;
    if (btn(13) || ay > 0.45) b |= 4;
    if (btn(14) || ax < -0.45) b |= 8;
    for (const [, n] of PAD_BUTTONS) {
      if (!btn(n)) continue;
      const act = S.map[n];
      if (act === 'fire') b |= 16; else if (act !== 'none' && act !== undefined && act !== '') nowKeys.add(+act);
    }
    bits[i] = b;
  });
  for (const k of nowKeys) if (!padKeyHeld.has(k)) { padKeyHeld.add(k); keyDown(k, 'pad'); }
  for (const k of [...padKeyHeld]) if (!nowKeys.has(k)) { padKeyHeld.delete(k); keyUp(k, 'pad'); }
  const names = pads.slice(0, 2).map(p => p.id.replace(/\(.*$/, '').replace(/\s+/g, ' ').trim());
  if (names.join('|') !== padNames.join('|')) {
    const had = padNames.length > 0;
    padNames = names; updatePadUi();
    if (isTouchDevice() && had !== names.length > 0) setCtlView(names.length ? 'keys' : 'pad');
  }
  return bits;
}
window.addEventListener('gamepadconnected', e => { toast('Controller connected: ' + e.gamepad.id.split('(')[0].trim()); });
window.addEventListener('gamepaddisconnected', () => toast('Controller disconnected'));
function updatePadUi() {
  const n = padNames.length;
  $('chipPads').textContent = n ? (n === 1 ? '1 controller' : '2 controllers') : 'No controller';
  $('chipPads').className = 'chip' + (n ? ' on' : '');
  const kb1 = S.spaceFire ? 'Arrows + Space' : 'Arrows + Right Shift', kb2 = 'Numpad 8 4 6 2 + 0';
  const p1 = [padNames[0] ? 'Controller 1' : null, kb1, !$('touchpad').hidden ? 'touch' : null].filter(Boolean);
  const p2 = [padNames[1] ? 'Controller 2' : null, kb2].filter(Boolean);
  let a = p1, b = p2;
  if (S.swap) [a, b] = [b, a];
  if (S.both) { $('src0').textContent = 'Every controller and the keyboard'; $('src1').textContent = 'Same as player 1'; }
  else { $('src0').textContent = a.join(', '); $('src1').textContent = b.join(', '); }
  const list = $('padList');
  list.hidden = !n;
  list.textContent = padNames.map((nm, i) => 'Controller ' + (i + 1) + ': ' + (nm.length > 40 ? nm.slice(0, 40) + '…' : nm)).join(' · ');
  const note = $('padNote');
  let blocked = padBlocked;
  try { if (document.featurePolicy && !document.featurePolicy.allowsFeature('gamepad')) blocked = true; } catch (e) {}
  if (blocked) { note.hidden = false; note.textContent = 'This embedded view blocks game controllers. Open the page in its own browser tab to use one.'; }
  else if (!n) { note.hidden = false; note.textContent = 'Connect a controller and press any button on it to wake it up.'; }
  else note.hidden = true;
}

/* port indicators */
const crossEls = [0, 1].map(i => {
  const c = $('cross' + i), cells = {};
  ['n', 'u', 'n', 'l', 'f', 'r', 'n', 'd', 'n'].forEach(t => { const b = document.createElement('b'); b.className = t === 'n' ? 'n' : t === 'f' ? 'f' : ''; c.append(b); if (t !== 'n') cells[t] = b; });
  return cells;
});
const lastJoy = [-1, -1];
function showJoy(i, v) {
  if (lastJoy[i] === v) return; lastJoy[i] = v;
  const c = crossEls[i];
  c.u.classList.toggle('lit', !!(v & 1)); c.r.classList.toggle('lit', !!(v & 2)); c.d.classList.toggle('lit', !!(v & 4));
  c.l.classList.toggle('lit', !!(v & 8)); c.f.classList.toggle('lit', !!(v & 16));
}

function pollInput() {
  const pb = readPads();
  let p1 = kbJoy[0] | pb[0] | touchJoy | touchFire, p2 = kbJoy[1] | pb[1];
  if (S.both) p1 = p2 = p1 | p2;
  else if (S.swap) [p1, p2] = [p2, p1];
  emu.joy[0] = p1; emu.joy[1] = p2;
  showJoy(0, p1); showJoy(1, p2);
  const now = performance.now(), keys = emu.keys;
  keys.fill(0);
  for (const k of heldKeys.keys()) keys[k] = 1;
  for (const [k, t] of minHold) { if (t > now) keys[k] = 1; else { minHold.delete(k); } }
}

/* ---------------- controller mapping UI ---------------- */
(() => {
  const grid = $('mapGrid');
  PAD_BUTTONS.forEach(([name, n]) => {
    const id = 'map' + n, lab = document.createElement('label'); lab.htmlFor = id; lab.textContent = name;
    const sel = document.createElement('select'); sel.id = id;
    const opts = [['fire', 'Fire'], ['none', 'Nothing']].concat(KEY_LABEL.map((l, i) => [String(i), 'Key ' + KEY_NAME(i)]).filter(([i]) => KEY_LABEL[i]));
    for (const [v, t] of opts) { const o = document.createElement('option'); o.value = v; o.textContent = t; sel.append(o); }
    sel.value = String(S.map[n]);
    sel.onchange = () => { S.map[n] = sel.value === 'fire' || sel.value === 'none' ? sel.value : +sel.value; saveSettings(); };
    grid.append(lab, sel);
  });
})();

/* ---------------- settings wiring ---------------- */
function bindSelect(id, key, after) { const el = $(id); el.value = S[key]; el.onchange = () => { S[key] = el.value; saveSettings(); after && after(); }; }
function bindCheck(id, key, after) { const el = $(id); el.checked = !!S[key]; el.onchange = () => { S[key] = el.checked; saveSettings(); after && after(); }; }
bindSelect('optRegion', 'tv', () => { applyRegion(); toast(tvStandard() === 'PAL' ? 'PAL timing, 50 frames per second' : 'NTSC timing, 60 frames per second'); });
bindCheck('optResume', 'resume', () => { if (!S.resume) store.del('vp.resume'); });
bindCheck('optShowFps', 'showFps', () => { $('fpsNote').hidden = !S.showFps; });
$('fpsNote').hidden = !S.showFps;
bindSelect('optPlus', 'plus', () => { applyPlus(); emu.reset(); });
bindSelect('optTouch', 'touch', () => { applyTouch(); updatePadUi(); });
bindSelect('optFold', 'fold', () => { if (typeof onOrientation === 'function') { onOrientation(); queueLayout(); } });
bindSelect('optLook', 'look', () => { applyLook(); drawFrame(); });
bindCheck('optGlow', 'glow', () => { applyLook(); drawFrame(); });
bindSelect('optKbd', 'kbd', () => { buildKeyboard(); });
bindSelect('optFoldFit', 'foldFit', () => queueLayout());
bindCheck('optBoth', 'both', () => { updatePadUi(); renderPort(); });
bindCheck('optSwap', 'swap', () => { updatePadUi(); renderPort(); });
/* joystick port switch (toolbar and play mode): '1', '2' or 'both' */
const portMode = () => S.both ? 'both' : (S.swap ? '2' : '1');
function renderPort() {
  const m = portMode();
  $('btnPort1').setAttribute('aria-pressed', m !== '2');
  $('btnPort2').setAttribute('aria-pressed', m !== '1');
  $('btnGamePort').textContent = m === 'both' ? 'Joy 1+2' : 'Joy ' + m;
}
function setPort(p) {
  S.both = p === 'both'; S.swap = p === '2'; saveSettings();
  $('optBoth').checked = S.both; $('optSwap').checked = S.swap;
  renderPort(); updatePadUi();
  toast(p === 'both' ? 'Your controls drive both joysticks' : 'Your controls drive joystick ' + p);
}
$('btnPort1').onclick = () => setPort('1');
$('btnPort2').onclick = () => setPort('2');
$('btnGamePort').onclick = () => setPort(portMode() === '1' ? '2' : '1');
renderPort();
bindCheck('optSpaceFire', 'spaceFire', updatePadUi);
$('optVol').value = S.vol; $('optVol').oninput = e => { S.vol = +e.target.value; saveSettings(); };

/* ---------------- transport ---------------- */
function togglePause() {
  paused = !paused;
  $('btnPause').setAttribute('aria-pressed', paused);
  $('btnPause').querySelector('span').textContent = paused ? 'Resume' : 'Pause';
  $('pausedBadge').hidden = !paused;
}
$('btnPause').onclick = togglePause;
$('btnReset').onclick = resetConsole;
$('btnMute').onclick = () => { muted = !muted; $('btnMute').setAttribute('aria-pressed', muted); $('btnMute').textContent = muted ? 'Sound off' : 'Sound on'; };
/* play mode: console fills the screen; real full screen where the browser allows it,
   otherwise (iPhone) a fixed full-window layout. Phones enter it automatically in landscape. */
const consoleEl = $('console');
let gameMode = null;   // null, 'user', 'auto' (held sideways) or 'fold' (half-folded)

/* Half-folded "laptop" pose, e.g. an iPhone Duo with the bottom half lying flat: the picture goes on
   the top half and the controls on the bottom half, split at the fold.
   - Automatic: the Viewport Segments API reports two stacked areas and where the fold is (Safari 27.1
     on iPhone Duo, behind the "Device Posture API" and "Viewport Segments API" feature flags; Chrome
     on Android foldables).
   - Manual (setting "Split whenever sideways"): Safari does not say where the fold is, so it is taken
     to be the middle of the physical screen, assuming the page ends at the bottom of the screen. */
const mq = q => { try { return window.matchMedia ? matchMedia(q) : null; } catch (e) { return null; } };
const MQ_FOLDED = mq('(device-posture: folded)'), MQ_VSEG = mq('(vertical-viewport-segments: 2)'), MQ_HSEG = mq('(horizontal-viewport-segments: 2)');
const isFolded = () => {
  try { if (navigator.devicePosture && navigator.devicePosture.type === 'folded') return true; } catch (e) {}
  return !!(MQ_FOLDED && MQ_FOLDED.matches);
};
// Fold position from CSS, for when window.viewport.segments is not available to scripts:
// two hidden probes are placed at env(viewport-segment-bottom 0 0) and env(viewport-segment-top 0 1).
let foldProbes = null;
function cssFold() {
  if (!(MQ_VSEG && MQ_VSEG.matches)) return null;
  if (!foldProbes) {
    foldProbes = ['env(viewport-segment-bottom 0 0, -1px)', 'env(viewport-segment-top 0 1, -1px)'].map(v => {
      const d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:0;width:1px;height:1px;visibility:hidden;pointer-events:none;top:' + v;
      document.body.append(d); return d;
    });
  }
  const a = foldProbes[0].getBoundingClientRect().top, b = foldProbes[1].getBoundingClientRect().top;
  return a > 0 && b >= a ? { top: 0, foldTop: a, foldBottom: b, bottom: window.innerHeight, source: 'device' } : null;
}
/* Where the fold is, after the user's own correction (Fold line button). */
let stableFold = null;
function foldSplit() {
  let r = rawFoldSplit();
  if (r && S.foldFix) {
    const H = window.innerHeight, adj = Math.max(-H * 0.3, Math.min(H * 0.3, S.foldFix));
    r = Object.assign({}, r, { foldTop: r.foldTop + adj, foldBottom: r.foldBottom + adj, adjusted: adj });
  }
  // Small wobbles in what the browser reports (a few pixels) must not move the picture: keep the last split.
  if (r && stableFold && r.bottom === stableFold.bottom && Math.abs(r.foldTop - stableFold.foldTop) < 12 && Math.abs(r.foldBottom - stableFold.foldBottom) < 12) return stableFold;
  stableFold = r;
  return r;
}
/* Where the fold should be if the page reaches the bottom of the screen: halfway down the screen. */
function screenTall() {
  const landscape = window.innerWidth > window.innerHeight;
  return landscape ? Math.min(screen.width, screen.height) : Math.max(screen.width, screen.height);
}
// true when the page covers the whole screen (home-screen app, or Safari's bars hidden): the fold is then exactly halfway down
const fullPage = () => window.innerHeight >= screenTall() - 2;
function expectedFold() {
  const H = window.innerHeight;
  if (fullPage()) return H / 2;
  let y = H - screenTall() / 2;
  if (!(y > H * 0.3 && y < H * 0.7)) y = H / 2;
  return y;
}
/* Safari's reported fold is checked against the screen: a hinge more than 6% of the page tall, or a fold far from
   the middle of the screen, is taken as a misreport and replaced by the halfway estimate. */
function rawFoldSplit() {
  const r = reportedFold();
  if (!r || r.source !== 'device') return r;
  const H = window.innerHeight, exp = expectedFold(), mid = (r.foldTop + r.foldBottom) / 2;
  if (r.foldBottom - r.foldTop > H * 0.06 || Math.abs(mid - exp) > H * (fullPage() ? 0.015 : 0.12))
    return { top: 0, foldTop: exp, foldBottom: exp, bottom: H, source: 'corrected', reported: [r.foldTop, r.foldBottom] };
  return r;
}
function reportedFold() {
  if (S.fold === 'off') return null;
  try {
    const segs = window.viewport && window.viewport.segments;
    if (segs && segs.length === 2) {
      const [a, b] = [...segs].sort((x, y) => x.top - y.top);
      if (b.top >= a.bottom - 1 && Math.abs(a.left - b.left) < 2 && Math.abs(a.width - b.width) < 2) {
        // Segments should cover the page from 0 to its height. If they run past the bottom, they were given
        // in screen coordinates (counting the browser bar above the page): shift them up by the difference.
        const shift = b.bottom - window.innerHeight > 4 ? b.bottom - window.innerHeight : 0;
        return { top: Math.max(0, a.top - shift), foldTop: a.bottom - shift, foldBottom: b.top - shift, bottom: b.bottom - shift, source: 'device', shift };
      }
    }
  } catch (e) {}
  const css = cssFold();
  if (css) return css;
  // No fold position reported: estimate it when the phone says it is folded (only the posture flag
  // is on) or when the setting asks for the split. Only on a big screen held sideways, never on a
  // phone-sized one (the iPhone Duo's outer screen does not fold).
  const w = window.innerWidth, h = window.innerHeight;
  const big = Math.min(w, h) >= 450 && Math.max(w, h) >= 700 && (w > h || isFolded());   // the Duo's inner screen, either way round
  if (big && isTouch() && (S.fold === 'on' || isFolded())) {
    const y = expectedFold();
    return { top: 0, foldTop: y, foldBottom: y, bottom: h, source: S.fold === 'on' ? 'setting' : 'posture' };
  }
  return null;
}
/* Fold line adjuster: drag a line to where the hinge really is; the correction is saved. */
function foldInfo() {
  const r = rawFoldSplit();
  return r ? 'Fold from ' + ({ device: 'Safari', posture: 'posture estimate', setting: 'setting estimate', corrected: 'screen middle (Safari said ' + (r.reported || []).map(Math.round).join('–') + ')' }[r.source] || r.source) + ' at ' +
    Math.round(r.foldTop) + (Math.round(r.foldBottom) !== Math.round(r.foldTop) ? '–' + Math.round(r.foldBottom) : '') + ' px' +
    (r.shift ? ' (shifted ' + Math.round(r.shift) + ')' : '') + ' · your correction ' + Math.round(S.foldFix) + ' px · page ' +
    innerWidth + '×' + innerHeight + ' · screen ' + screen.width + '×' + screen.height : 'No fold detected';
}
function showFoldGuide(on) {
  const g = $('foldGuide');
  g.hidden = !on;
  if (on) { const s = foldSplit(); g.style.setProperty('--fy', (s ? (s.foldTop + s.foldBottom) / 2 : innerHeight / 2) + 'px'); $('foldInfo').textContent = foldInfo(); }
  else saveSettings();
}
(() => {
  const g = $('foldGuide');
  const move = e => {
    const r = rawFoldSplit(); if (!r) return;
    S.foldFix = Math.round(e.clientY - (r.foldTop + r.foldBottom) / 2); stableFold = null;
    g.style.setProperty('--fy', e.clientY + 'px'); $('foldInfo').textContent = foldInfo(); queueLayout();
  };
  g.addEventListener('pointerdown', e => { if (e.target.closest('button')) return; e.preventDefault(); g.setPointerCapture(e.pointerId); move(e); });
  g.addEventListener('pointermove', e => { if (g.hasPointerCapture(e.pointerId)) move(e); });
  $('btnFoldDone').onclick = () => showFoldGuide(false);
  $('btnFoldReset').onclick = () => { S.foldFix = 0; stableFold = null; queueLayout(); showFoldGuide(true); };
})();
function layoutFold(c, s) {
  const cs = getComputedStyle(c);
  const inL = Math.max(0, parseFloat(cs.paddingLeft) - 8), inR = Math.max(0, parseFloat(cs.paddingRight) - 8);
  const inT = Math.max(0, parseFloat(cs.paddingTop) - 8), pb = parseFloat(cs.paddingBottom);
  const W = c.clientWidth, top = Math.max(s.top, inT), boxH = Math.max(60, s.foldTop - top), boxW = W - inL - inR;
  // Fill: the picture takes the whole top half (stretched sideways). Keep: largest 4:3 picture that fits.
  let tvw = boxW, tvh = boxH;
  if (S.foldFit === 'keep') { tvh = Math.min(boxH, boxW * 0.75); tvw = tvh * 4 / 3; }
  const ctlTop = s.foldBottom + 8, ctlBottom = Math.min(s.bottom, c.clientHeight - pb), ctlH = Math.max(80, ctlBottom - ctlTop);
  const set = (k, v) => c.style.setProperty(k, Math.round(v) + 'px');
  tvw = Math.floor(tvw); tvh = Math.floor(tvh);
  set('--tvw', tvw); set('--tvh', tvh); set('--tvleft', inL + (boxW - tvw) / 2); set('--tvtop', top + (boxH - tvh) / 2);
  if (c.classList.contains('kbview')) set('--ctltop', ctlTop), set('--ctlh', ctlH);
  else {
    // buttons in a row just below the fold; joystick, 1 / 2 / ENTER and fire along the bottom edge, nearest your thumbs
    const room = ctlH - 52 - 14;
    const pad = Math.round(Math.max(96, Math.min(170, room, (W - inL - inR - 220) / 1.72))), fire = Math.round(pad * 0.72);
    set('--btntop', ctlTop + 4);
    set('--ctltop', ctlBottom - 14 - pad); set('--ctlh', pad); set('--pad', pad); set('--fire', fire);
  }
  c.classList.add('lay-fold');
  if (c.classList.contains('kbview')) {
    // keyboard across the bottom half; exit, joystick and keyboard buttons stacked in a column on its left
    set('--bcl', inL + 10); set('--kbleft', inL + 10 + 88 + 10); set('--kbright', inR + 8);   // column: exit, Joy, Joystick, Fold line
    fitKeyboard(ctlH - 4, 64);
  }
  c.dataset.fold = s.source;
}
/* Sizes the play-mode layout for the current screen. Two arrangements are compared and the one
   with the wider picture wins: 'side' (joystick left, fire and keys right) suits long phones held
   sideways; 'below' (controls under the picture) suits portrait and near-square screens. */
function layoutGame() {
  const c = consoleEl;
  c.classList.remove('lay-side', 'lay-below', 'keys-row', 'lay-fold', 'lay-kbelow', 'lay-kside');
  delete c.dataset.fold;
  if (!gameMode) return;
  c.style.setProperty('--topres', '0px');
  const split = foldSplit();
  if (split) { layoutFold(c, split); return; }
  const cs = getComputedStyle(c);
  const W = c.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
  const fullH = c.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  if (c.classList.contains('kbview')) { layoutKeys(c, W, fullH - 48); return; }
  let r = planGame(W, fullH);
  // The exit button (top left) and joystick switch (top right) sit in the corners. If the picture
  // leaves no margin beside them and no room above it, reserve a strip at the top so they never cover the game.
  const content = r.tvw * 0.75 + (r.lay === 'lay-below' ? r.rowH + 12 : 0);
  if ((W - r.tvw) / 2 < 200 && (fullH - content) / 2 < 48) {   // room for the corner buttons
    r = planGame(W, fullH - 48);
    c.style.setProperty('--topres', '48px');
  }
  const { lay, pad, fire, keysRow } = r; let tvw = r.tvw;
  tvw = Math.max(160, Math.floor(tvw));
  c.style.setProperty('--tvw', tvw + 'px');
  c.style.setProperty('--pad', pad + 'px');
  c.style.setProperty('--fire', fire + 'px');
  c.style.setProperty('--roww', Math.min(W, Math.max(tvw, 2 * pad + 120)) + 'px');
  if (lay) c.classList.add(lay);
  c.classList.toggle('keys-row', keysRow);
}
/* Keyboard height is a straight line in the key height (--kh): measure it at two key heights and solve. */
function keyboardLine() {
  const m = $('membrane'), h = kh => { m.style.setProperty('--kh', kh + 'px'); return m.offsetHeight; };
  const a = h(20), b = h(40), slope = (b - a) / 20;
  return { slope, over: a - 20 * slope };
}
function fitKeyboard(availH, maxKh) {
  const { slope, over } = keyboardLine();
  const kh = Math.max(20, Math.min(maxKh, Math.floor((availH - over) / slope)));
  $('membrane').style.setProperty('--kh', kh + 'px');
  return kh;
}
/* Play mode with the keyboard instead of the touch joystick: keyboard under the picture (portrait) or
   beside it (phones held sideways), whichever leaves the bigger picture with keys still easy to hit. */
function layoutKeys(c, W, H) {
  c.style.setProperty('--topres', '48px');
  const cols = KB_LAYOUTS[kbLayout || 'g7000'].cols, { slope, over } = keyboardLine(), gap = 12;
  const khBelow = Math.max(26, Math.min(44, Math.round(W / cols * 1.2)));
  const below = { lay: 'lay-kbelow', tvw: Math.min(W, (H - (over + slope * khBelow) - gap) * 4 / 3), kbw: W, kh: khBelow };
  let side = null;
  const sTv = Math.min(H * 4 / 3, W - (cols * 15 + 12) - gap);
  if (sTv > 0) {
    const kbw = W - sTv - gap, kh = Math.min(46, Math.floor((H - over) / slope), Math.round(kbw / cols * 1.4));
    if (kh >= 24) side = { lay: 'lay-kside', tvw: sTv, kbw, kh };
  }
  if (below.tvw >= W) below.kh = Math.max(khBelow, Math.min(48, Math.floor((H - W * 0.75 - gap - over) / slope)));   // spare height: bigger keys
  const r = side && side.tvw > below.tvw + 20 ? side : below;
  const tvw = Math.max(120, Math.floor(r.tvw));
  c.style.setProperty('--tvw', tvw + 'px');
  c.style.setProperty('--kbw', Math.floor(r.lay === 'lay-kside' ? W - tvw - gap : r.kbw) + 'px');
  $('membrane').style.setProperty('--kh', r.kh + 'px');
  c.classList.add(r.lay);
}
function planGame(W, H) {
  const gap = 12, keysColH = 3 * 40 + 2 * 8, keysRowW = 44 + 44 + 76 + 2 * 8;   // the 1 / 2 / ENTER buttons
  let tvw, lay = null, pad = 148, fire = 104, keysRow = false, rowH = 0;
  if ($('touchpad').hidden) tvw = Math.min(W, H * 4 / 3);
  else {
    // Try joystick sizes from a comfortable minimum up to 150 px; score = picture width plus a
    // bonus for a bigger joystick, so the picture wins unless the difference is small.
    const lo = Math.min(W, H) < 400 ? 96 : 110, hi = Math.max(lo, Math.min(150, Math.round(Math.min(W, H) * 0.3)));
    let best = null;
    for (let p = lo; p <= hi; p += 2) {
      const f = Math.round(p * 0.72);
      const side = Math.min(H * 4 / 3, W - 2 * (p + 12) - 2 * gap);
      const row = W >= p + f + keysRowW + 3 * gap;               // keys fit side by side under the picture
      const below = Math.min(W, (H - Math.max(p, row ? 44 : keysColH) - gap) * 4 / 3);
      for (const [l, v, kr] of [['lay-side', side, false], ['lay-below', below, row]]) {
        const score = v + 0.8 * p;
        if (!best || score > best.score) best = { score, l, v, p, f, kr, rh: Math.max(p, kr ? 44 : keysColH) };
      }
    }
    lay = best.l; tvw = best.v; pad = best.p; fire = best.f; keysRow = best.kr; rowH = best.rh;
  }
  return { tvw, lay, pad, fire, keysRow, rowH };
}
/* Touch joystick or keyboard under the screen. Connecting a controller on a touch device switches to the
   keyboard (the controller does the joystick); disconnecting it brings the touch joystick back. */
let ctlView = 'pad';
const kbWrap = $('kbWrap'), kbHome = kbWrap.parentNode;
function placeKeyboard() {
  const inCon = ctlView === 'keys' && (!!gameMode || !$('touchpad').hidden);
  if (inCon && kbWrap.parentNode !== consoleEl) consoleEl.insertBefore(kbWrap, $('touchpad').nextSibling);
  else if (!inCon && kbWrap.parentNode !== kbHome) kbHome.append(kbWrap);
  consoleEl.classList.toggle('kbview', inCon);
  $('membrane').classList.toggle('compact', inCon && !!gameMode);
  if (!(inCon && gameMode)) $('membrane').style.removeProperty('--kh');
  $('kbAway').hidden = !inCon;
  const label = ctlView === 'keys' ? 'Joystick' : 'Keyboard';
  $('btnGameKeys').textContent = label; $('btnKeys').textContent = label;
  $('btnKeys').hidden = $('touchpad').hidden;
  $('btnKeys').setAttribute('aria-pressed', ctlView === 'keys');
}
function setCtlView(v) { if (v === ctlView) return; ctlView = v; setGameClasses(); }
$('btnGameKeys').onclick = () => setCtlView(ctlView === 'keys' ? 'pad' : 'keys');
$('btnKeys').onclick = () => setCtlView(ctlView === 'keys' ? 'pad' : 'keys');
let layoutQueued = false;
function queueLayout() { if (layoutQueued) return; layoutQueued = true; requestAnimationFrame(() => { layoutQueued = false; layoutGame(); }); }
function setGameClasses() {
  placeKeyboard();
  consoleEl.classList.toggle('game', !!gameMode);
  consoleEl.classList.toggle('notouch', $('touchpad').hidden);
  document.body.classList.toggle('gaming', !!gameMode);
  $('fullLabel').textContent = gameMode ? 'Exit play mode' : (isTouch() ? 'Play mode' : 'Full screen');
  layoutGame();
}
const isTouch = () => !!(window.matchMedia && (matchMedia('(pointer: coarse)').matches || matchMedia('(any-pointer: coarse)').matches)) || (navigator.maxTouchPoints > 0 && !(window.matchMedia && matchMedia('(hover: hover)').matches));
function enterGame(how) {
  gameMode = how; setGameClasses();
  if (how === 'user') {
    const req = consoleEl.requestFullscreen || consoleEl.webkitRequestFullscreen;
    if (req) { try { const p = req.call(consoleEl); if (p && p.catch) p.catch(() => {}); } catch (e) {} }
  }
}
function exitGame() {
  if (!$('foldGuide').hidden) showFoldGuide(false);
  gameMode = null; setGameClasses();
  const fe = document.fullscreenElement || document.webkitFullscreenElement;
  if (fe) { const x = document.exitFullscreen || document.webkitExitFullscreen; try { const p = x.call(document); if (p && p.catch) p.catch(() => {}); } catch (e) {} }
}
$('btnFull').onclick = () => { gameMode ? exitGame() : enterGame('user'); };
$('btnExitGame').onclick = exitGame;
$('btnFoldAdj').onclick = () => showFoldGuide(true);
['fullscreenchange', 'webkitfullscreenchange'].forEach(t => document.addEventListener(t, () => {
  if (!(document.fullscreenElement || document.webkitFullscreenElement) && gameMode === 'user' && !isTouch()) { gameMode = null; setGameClasses(); }
}));
window.addEventListener('keydown', e => { if (e.key === 'Escape' && gameMode) exitGame(); });
const phoneLandscape = window.matchMedia ? matchMedia('(orientation: landscape)') : null;
function onOrientation() {
  const fold = isFolded() && !!foldSplit();
  const land = window.innerWidth > window.innerHeight && window.innerHeight <= 700 && isTouch();
  if ((fold || land) && !gameMode) enterGame(fold ? 'fold' : 'auto');
  else if (!fold && !land && (gameMode === 'auto' || gameMode === 'fold')) exitGame();
  else queueLayout();
}
if (phoneLandscape) (phoneLandscape.addEventListener ? phoneLandscape.addEventListener('change', onOrientation) : phoneLandscape.addListener(onOrientation));
window.addEventListener('resize', () => { onOrientation(); queueLayout(); });
if (window.visualViewport) window.visualViewport.addEventListener('resize', queueLayout);
window.addEventListener('orientationchange', () => setTimeout(onOrientation, 200));
/* Safari on the iPhone Duo does not always announce a fold (no resize, and the posture 'change'
   event may not fire), so every fold-related signal triggers a few delayed re-checks, and a cheap
   check runs a few times a second and re-lays out the moment the fold state changes. */
let foldSig = '';
function foldSignature() {
  const s = foldSplit();
  return (isFolded() ? 'F' : 'C') + window.innerWidth + 'x' + window.innerHeight + (s ? ':' + Math.round(s.foldTop) + '-' + Math.round(s.foldBottom) : '');
}
let foldPending = '';
function checkFold() {
  const s = foldSignature();
  if (s === foldSig) { foldPending = ''; return; }
  if (s !== foldPending) { foldPending = s; setTimeout(checkFold, 120); return; }   // act once the new state is seen twice in a row
  foldPending = ''; foldSig = s; onOrientation(); queueLayout();
}
function checkFoldSoon() { checkFold(); [80, 160, 300, 600, 1200].forEach(t => setTimeout(checkFold, t)); }
try { if (navigator.devicePosture) navigator.devicePosture.addEventListener('change', checkFoldSoon); } catch (e) {}
[MQ_FOLDED, MQ_VSEG, MQ_HSEG].forEach(m => { if (m) try { m.addEventListener ? m.addEventListener('change', checkFoldSoon) : m.addListener(checkFoldSoon); } catch (e) {} });
setInterval(() => { if (!document.hidden && (gameMode || isTouchDevice())) checkFold(); }, 300);   // fold polling only where a fold can happen
let memState = null;
const stateKey = () => 'vp.state.' + hex(emu.biosCrc) + '.' + hex(emu.cartCrc);
$('btnSave').onclick = () => {
  if (!realBios) { toast('Load a BIOS first. There is nothing to save in the controller test.', true); return; }
  const s = emu.getState(); memState = { key: stateKey(), s };
  toast(store.set(stateKey(), s) ? 'State saved for ' + (cart ? cart.name : 'this BIOS') : 'State saved until you close this page');
};
$('btnLoad').onclick = () => {
  const s = store.get(stateKey(), null) || (memState && memState.key === stateKey() ? memState.s : null);
  if (!s) { toast('No saved state for this cartridge yet.', true); return; }
  try { emu.setState(s); toast('State loaded'); } catch (e) { toast('That saved state could not be loaded.', true); }
};

/* ---------------- main loop ---------------- */
const canvas = $('screen'), ctx = canvas.getContext('2d', { alpha: false });
const img = new ImageData(new Uint8ClampedArray(emu.fb.buffer), VP_W, VP_H);
const fbBytes = new Uint8Array(emu.fb.buffer);
/* picture style: the CRT looks are drawn by the WebGL shader on #crt; the others use the plain 2D canvas */
let crt = null, crtOn = false;
try { crt = new CrtRenderer($('crt')); crt.onlost = () => { crt = null; applyLook(); }; } catch (e) { crt = null; }
function applyLook() {
  const look = S.look, wantCrt = (look === 'crt' || look === 'crtflat') && !!crt;
  crtOn = wantCrt;
  if (crt) { crt.setCurve(look === 'crt' ? 1 : 0); crt.setGlow(S.glow); }
  $('optGlow').disabled = !wantCrt;
  $('crt').hidden = !wantCrt; $('screen').hidden = wantCrt;
  $('tv').classList.toggle('scan', look === 'scan' || ((look === 'crt' || look === 'crtflat') && !crt));
  $('tv').classList.toggle('smooth', look === 'smooth');
}
window.vpCrt = () => crt;
function drawFrame(fresh) { if (crtOn) crt.draw(fbBytes, !!fresh); else ctx.putImageData(img, -9, -5); }
if (window.ResizeObserver) new ResizeObserver(() => { if (crtOn) drawFrame(); }).observe($('crt'));
applyLook();
let last = performance.now(), acc = 0, frames = 0, fpsT = last;
/* Frame pacing: a time accumulator, so the console always runs at exactly 50 (PAL) or 60 (NTSC) frames per
   second of real time, whatever the screen's refresh rate. A frame may start up to a quarter frame early: when the
   screen refreshes at the console's rate, timing noise then never doubles or skips a frame, and no time is lost. */
function frame(t) {
  requestAnimationFrame(frame);
  const dt = Math.min(200, t - last); last = t;
  if (paused) { pollInput(); return; }
  const fd = 1000 / emu.fps;
  acc += dt;
  const want = Math.min(4, Math.floor(acc / fd + 0.25));
  for (let n = 0; n < want; n++) { pollInput(); emu.runFrame(); pushAudio(); frames++; }
  acc -= want * fd;
  if (acc > 2 * fd) acc = 0;                       // after a long stall (tab hidden, slow device) do not race to catch up
  if (want) drawFrame(true);
  if (t - fpsT >= 1000) {
    const fps = frames * 1000 / (t - fpsT), txt = Math.round(fps) + ' fps';
    $('chipFps').textContent = txt;
    if (S.showFps) $('fpsNote').textContent = txt + ' of ' + emu.fps + (fps < emu.fps * 0.97 ? ' · running slow' : '');
    frames = 0; fpsT = t;
  }
}

/* ---------------- continue where you left off ----------------
   The game is saved when the page is hidden or closed (and every 30 seconds while playing), and restored the
   next time the app opens with the same BIOS and cartridge. iPhone Safari may unload a page in the background,
   so without this a game would restart from the title screen. */
const resumeKey = () => hex(emu.biosCrc) + '.' + hex(emu.cartCrc);
function saveResume() {
  if (!S.resume || !realBios) return;
  try { store.set('vp.resume', { key: resumeKey(), s: emu.getState() }); } catch (e) {}
}
function resumeGame() {
  if (!S.resume || !realBios) return false;
  const r = store.get('vp.resume', null);
  if (!r || r.key !== resumeKey()) return false;
  try { emu.setState(r.s); } catch (e) { return false; }
  toast('Continuing where you left off. Press Reset to start over.');
  return true;
}
document.addEventListener('visibilitychange', () => { if (document.hidden) saveResume(); });
window.addEventListener('pagehide', saveResume);
setInterval(() => { if (!paused && !document.hidden) saveResume(); }, 30000);

/* ---------------- start ---------------- */
try { const b = store.get('vp.bios', null); if (b) realBios = fromB64(b); if (realBios && realBios.length !== 1024) realBios = null; } catch (e) { realBios = null; }
try { const r = store.get('vp.recent', []); if (r.length) { const d = fromB64(r[0].b64); const pr = new Videopac(); pr.loadCart(d); cart = { name: r[0].name, data: d, crc: pr.cartCrc }; } } catch (e) { cart = null; }
if (window.matchMedia && matchMedia('(max-width: 600px)').matches) document.querySelectorAll('details.fold[data-mobile-closed]').forEach(d => { d.open = false; });
applyTouch();
setGameClasses();
onOrientation();
boot();
updatePadUi();
if (!resumeGame() && realBios) toast(cart ? 'Ready: ' + cart.name : 'BIOS ready. Insert a cartridge.');
requestAnimationFrame(frame);
setInterval(() => { if (!padNames.length) updatePadUi(); }, 2000);
})();
