// 必殺野球 ズバカン！ ブラウザ版（docs/ブラウザ版設計.md）。
// Windows の Platform/Window.cs（窓・キー・1/60秒の進め方・整数倍の拡大）と Platform/WaveOut.cs（音の出口）の代わり。
// ゲームそのもの（source/src の C#）は WebAssembly で動き、ここは画面・キー・タッチ・音・記録の受け渡しだけをする。
// index.html が main.js?v=… で読む（build_web.ps1 が中身から決める）。同じ印を audio.js・clock.js・pad.js・dotnet.js にも付け、
// 古いファイルが混ざらないようにする（GitHub Pages はファイルを10分ほど覚えさせる）。_framework の中のほかのファイルは名前に印がある
const V = new URL(import.meta.url).search;
const { PcmQueue } = await import('./audio.js' + V);
const { makeClock } = await import('./clock.js' + V);
const { planLayout, createPad } = await import('./pad.js' + V);

const W = 256, H = 240, RATE = 44100;
const SAVE_KEY = 'zubakan/save.txt';           // GitHub Pages は同じ利用者のリポジトリでオリジンを共有するので、名前を付けて分ける
const $ = (id) => document.getElementById(id);
const canvas = $('game'), cover = $('cover'), coverMsg = $('cover-msg'), padRoot = $('pad');
const ctx = canvas.getContext('2d', { alpha: false });
const off = document.createElement('canvas'); off.width = W; off.height = H;
const offCtx = off.getContext('2d');
const img = offCtx.createImageData(W, H);
const px32 = new Uint32Array(img.data.buffer);
const fb = new Uint8Array(W * H), lutRaw = new Int32Array(256), lut = new Uint32Array(256);
const BTN = { Up: 1, Down: 2, Left: 4, Right: 8, Z: 16, X: 32, C: 64, A: 128, Start: 256, Esc: 512 };

let exports = null, G = null;                  // G = exports.Zubakan.WebMain
let state = 'loading';                         // loading → ready（はじめる前）→ run → quit / error / busy
const zb = window.zb = { state: () => state, frames: new Float32Array(1 << 15), fNeed: new Uint16Array(1 << 15), fN: new Uint8Array(1 << 15), nFrames: 0, long: [] };

// ------------------------------------------------------------------ 画面
function present(fbView, lutView, sx, sy) {
  fbView.copyTo(fb); lutView.copyTo(lutRaw);
  for (let i = 0; i < 256; i++) { const v = lutRaw[i]; lut[i] = 0xFF000000 | ((v & 0xFF) << 16) | (v & 0xFF00) | ((v >> 16) & 0xFF); }
  if (sx === 0 && sy === 0) { for (let i = 0; i < W * H; i++) px32[i] = lut[fb[i]]; }
  else {
    const black = lut[0x0F];                    // Windows の Gfx.ToArgb と同じ: ずらして空いた所は黒
    for (let y = 0; y < H; y++) {
      const yy = y - sy;
      for (let x = 0; x < W; x++) { const xx = x - sx; px32[y * W + x] = xx < 0 || yy < 0 || xx >= W || yy >= H ? black : lut[fb[yy * W + xx]]; }
    }
  }
  offCtx.putImageData(img, 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, 0, 0, canvas.width, canvas.height);
}

// ------------------------------------------------------------------ 置き場所（ゲームの画面と、タッチの操作盤）
// 操作盤は、タッチの端末（主な指し示しが指）では初めから出し、キーを押すと隠し、画面をさわるとまた出す
const pad = createPad(padRoot, BTN);
let padOn = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
let insetOverride = null;                      // 確かめ用: 安全な領域（切り欠き）を決めた値にする
const probe = document.createElement('div'); probe.id = 'safe-probe'; document.body.appendChild(probe);
function insets() {
  if (insetOverride) return insetOverride;
  const cs = getComputedStyle(probe), n = (v) => parseFloat(v) || 0;
  return { t: n(cs.paddingTop), r: n(cs.paddingRight), b: n(cs.paddingBottom), l: n(cs.paddingLeft) };
}
let lastDpr = 0, plan = null;
// Windows と同じく 256x240 を整数倍（端末の画素で数える）・最近傍で拡大し、余りは黒。操作盤は画面に重ねない
function layout() {
  const dpr = lastDpr = window.devicePixelRatio || 1;
  plan = planLayout(window.innerWidth, window.innerHeight, dpr, insets(), padOn);
  const g = plan.game, wd = g.wd, hd = g.hd;
  if (canvas.width !== wd || canvas.height !== hd) { canvas.width = wd; canvas.height = hd; }
  canvas.style.width = g.w + 'px'; canvas.style.height = g.h + 'px';
  canvas.style.left = g.x + 'px'; canvas.style.top = g.y + 'px';
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(off, 0, 0, wd, hd);
  padRoot.hidden = !padOn;
  if (padOn) pad.apply(plan);
}
function setPad(on) {
  if (padOn === on) return;
  padOn = on; pad.clear(); padMask = 0; sync(); layout();
}
// 向きを変えたとき、安全な領域（env(safe-area-inset-*)）が大きさより少し遅れて変わる端末があるので、少しあとにもう一度置き直す
const relayout = () => { layout(); setTimeout(layout, 120); setTimeout(layout, 500); };
window.addEventListener('resize', relayout);
window.addEventListener('orientationchange', relayout);
if (window.visualViewport) window.visualViewport.addEventListener('resize', relayout);
// 安全な領域だけが変わったとき（大きさの知らせがない）のために、0.5秒ごとに見直す
let insetCheck = 0;
function checkInsets() {
  if (!plan) return;
  const a = insets(), b = plan.view.ins;
  if (a.t !== b.t || a.r !== b.r || a.b !== b.b || a.l !== b.l || window.innerWidth !== plan.view.vw || window.innerHeight !== plan.view.vh) layout();
}

// ------------------------------------------------------------------ ゲームへ渡すボタン（キーと操作盤を合わせる）
// キーと指のどちらかで押されていれば押している。押し始めに G.KeyDown、すべて放したら G.KeyUp（Windows の同じボタンに2つのキーと同じ考え）
let keyMask = 0, padMask = 0, sentMask = 0;
zb.inLog = []; zb.trackInput = false; zb.gameSeen = new Set();
function sync() {
  const m = state === 'run' ? (keyMask | padMask) : 0;
  const on = m & ~sentMask, offm = sentMask & ~m;
  if (on || offm) {
    for (let b = 1; b <= 512; b <<= 1) { if (on & b) G.KeyDown(b); if (offm & b) G.KeyUp(b); }
    sentMask = m;
    if (zb.trackInput && zb.inLog.length < 20000) zb.inLog.push([Math.round(performance.now()), m]);
  }
  pad.render(padMask);
}

// ------------------------------------------------------------------ キー（Windows の GameWindow.map と同じ割り当て）
const held = new Map();                        // 押している物理キー → ボタン（同じボタンに2つのキーがあっても、両方放すまで放さない）
function keyBtn(e) {
  switch (e.key) {
    case 'ArrowUp': case 'Up': return BTN.Up;
    case 'ArrowDown': case 'Down': return BTN.Down;
    case 'ArrowLeft': case 'Left': return BTN.Left;
    case 'ArrowRight': case 'Right': return BTN.Right;
    case 'Enter': return BTN.Start;
    case 'Escape': case 'Esc': return BTN.Esc;
    case ' ': case 'Spacebar': return BTN.Z;
  }
  const k = e.key || '';
  if (k.length === 1 && k.charCodeAt(0) < 128) {
    switch (k.toLowerCase()) { case 'z': return BTN.Z; case 'x': return BTN.X; case 'c': return BTN.C; case 'a': return BTN.A; case 'p': return BTN.Esc; }
    return 0;
  }
  // 日本語入力の途中（key が Process）や かな入力: キーの場所で決める（Windows は IME を切って同じキーになる）
  switch (e.code) {
    case 'KeyZ': case 'Space': return BTN.Z; case 'KeyX': return BTN.X; case 'KeyC': return BTN.C; case 'KeyA': return BTN.A; case 'KeyP': return BTN.Esc;
    case 'Enter': case 'NumpadEnter': return BTN.Start; case 'Escape': return BTN.Esc;
    case 'ArrowUp': return BTN.Up; case 'ArrowDown': return BTN.Down; case 'ArrowLeft': return BTN.Left; case 'ArrowRight': return BTN.Right;
  }
  return 0;
}
const keyId = (e) => e.code || ('key:' + e.key);
function heldMask() { let m = 0; for (const b of held.values()) m |= b; return m; }
// Tab・F10・Alt だけ（押して放す）は、ブラウザが焦点をページの外（ツールバー・メニュー）へ移す。焦点が離れると試合が「ひとやすみ」になり、
// そのあとのキーがゲームに届かない。Windows の窓ではどれも何も起きない（IsInputKey・SC_KEYMENU）ので、ブラウザの既定の動きを止める
let altAlone = false;
function onKeyDown(e) {
  if (e.key === 'Alt') { if (!e.repeat) altAlone = true; } else altAlone = false;
  if (state !== 'error' && (e.key === 'Tab' || e.key === 'F10' || e.key === 'Alt')) { e.preventDefault(); return; }
  if (!isModifier(e) && padOn) setPad(false);                  // キーで遊ぶ人には操作盤を隠す（画面をさわるとまた出る）
  gesture();
  if (state === 'ready') { if (!isModifier(e)) { e.preventDefault(); start(); } return; }
  if (state === 'quit') { if (e.key === 'Enter' || keyBtn(e) === BTN.Z) { e.preventDefault(); location.reload(); } return; }
  if (state !== 'run') return;
  if (e.key === 'Enter' && e.altKey) { e.preventDefault(); if (!e.repeat) toggleFull(); return; }   // Windows と同じ Alt+Enter（F11 はブラウザの全画面にまかせる）
  if (e.key === 'F12') { e.preventDefault(); if (!e.repeat) shot(); return; }                     // Windows と同じ F12 で画面を保存（3倍の PNG）
  const b = keyBtn(e); if (!b) return;
  e.preventDefault();
  const id = keyId(e); if (e.repeat || held.has(id)) return;
  held.set(id, b); keyMask = heldMask(); sync();
}
function onKeyUp(e) {
  if (e.key === 'Alt') { if (altAlone && state !== 'error') e.preventDefault(); altAlone = false; }
  const id = keyId(e), b = held.get(id); if (b === undefined) return;
  e.preventDefault(); held.delete(id); keyMask = heldMask(); sync();
}
const isModifier = (e) => ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab', 'F5', 'F11', 'F12'].includes(e.key);
window.addEventListener('keydown', onKeyDown);
window.addEventListener('keyup', onKeyUp);
// 押しているキー・指をすべて放す（Windows の OnDeactivate と同じ。試合なら一時停止）
function deactivate() {
  held.clear(); pad.clear(); keyMask = padMask = sentMask = 0;
  if (state === 'run') G.Deactivate();
}
window.addEventListener('blur', deactivate);

// ------------------------------------------------------------------ タッチの操作盤の指（pointer events。指ごとに pointerId で分けるので、方向と Z を同時に押せる）
function onPtrDown(e) {
  if (e.pointerType !== 'mouse' && !padOn) { setPad(true); return; }   // 隠れているときの最初のひとさわりは、操作盤を出すだけ（ボタンにしない）
  if (!padOn || state !== 'run') return;
  if (pad.down(e.pointerId, e.clientX, e.clientY)) { e.preventDefault(); padMask = pad.mask(); sync(); }
}
function onPtrMove(e) {
  if (pad.move(e.pointerId, e.clientX, e.clientY)) { e.preventDefault(); padMask = pad.mask(); sync(); }
}
function onPtrUp(e) {
  if (pad.up(e.pointerId)) { padMask = pad.mask(); sync(); }
}
window.addEventListener('pointerdown', onPtrDown, { passive: false });
window.addEventListener('pointermove', onPtrMove, { passive: false });
window.addEventListener('pointerup', onPtrUp);
window.addEventListener('pointercancel', onPtrUp);

// 隠れる・離れるとき: キーと指を放し、記録を書き（Windows の終了時の Settings.Save と同じ）、音を止める。ゲームは requestAnimationFrame が
// 呼ばれないので止まる（試合なら「ひとやすみ」が開いている）。戻ったら音を続け、時計は戻った所から数える（早送りしない）
const saveNow = () => { if (G && (state === 'run' || state === 'quit')) G.SaveNow(); };
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { deactivate(); saveNow(); suspendAudio(); readyHidden(); }
  else { resync = true; resumeAudio(); readyShown(); }
});
window.addEventListener('pagehide', saveNow);
document.addEventListener('freeze', saveNow);

// Android の「戻る」（ボタン・端から引く動き）: 遊んでいる間は、1回目はページを離れずに「ひとやすみ」（試合なら。Windows でほかの窓へ移ったときと同じ）。
// はじめるときに履歴を1つ足しておき、戻るで消えたらまた足す。続けてもう一度戻る（その間にさわらない）と、ブラウザが足した履歴を飛ばしてページを離れる
// （利用者の操作なしに足した履歴は戻るで飛ばされる。Chrome の決まり）。はじめる前・「おわる」のあとは、ふつうに戻る
function pushGuard() { try { history.pushState({ zb: 1 }, ''); } catch (e) { } }
window.addEventListener('popstate', () => { if (state === 'run') { deactivate(); pushGuard(); zb.backs = (zb.backs || 0) + 1; } });

// タッチでページが動かないように（ダブルタップの拡大・長押しのメニュー・ピンチ・引っぱって更新・文字の選択の虫めがね）
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault());
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('touchstart', (e) => { if (state !== 'error') e.preventDefault(); }, { passive: false });
document.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
document.addEventListener('selectstart', (e) => e.preventDefault());

// ------------------------------------------------------------------ 全画面・写真
function toggleFull() { setFull(!document.fullscreenElement); }
// 全画面は利用者の操作の中（いま操作したばかり）でしか頼めない。ゲームが全画面を頼むのは次の requestAnimationFrame の中なので、
// キー（keydown は操作に数えられる）なら間に合うが、指は押した（pointerdown は数えられない）だけでは間に合わないことがある
// （前に指を離してから5秒より長くたつと断られる）。そのときは頼むのを待たせ、その指を離したとき（pointerup・touchend）に頼む
let pendingFull = false;
function reqFull() { document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => { if (G) G.FullChanged(false); }); }
function setFull(on) {
  const el = document.documentElement;
  if (!on) pendingFull = false;
  try {
    if (on && !document.fullscreenElement && el.requestFullscreen) {
      if (navigator.userActivation && !navigator.userActivation.isActive) { pendingFull = true; zb.fullPend = (zb.fullPend || 0) + 1; return; }
      reqFull();
    }
    else if (!on && document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(() => {});
    else if (on && !el.requestFullscreen) G.FullChanged(false);   // iPhone の Safari などは使えない
  } catch (e) { G.FullChanged(false); }
}
function flushFull() {
  if (!pendingFull) return;
  pendingFull = false;
  if (state !== 'run' || document.fullscreenElement) return;
  zb.fullFlush = (zb.fullFlush || 0) + 1;
  try { reqFull(); } catch (e) { G.FullChanged(false); }
}
// 全画面の間、Chrome・Edge では Esc をゲームに渡す（Keyboard Lock。短く押すと ひとやすみ・もどる、長く押すと全画面を出る）。
// 使えないブラウザ（Safari・Firefox）では Esc は全画面を出るだけ（P・X・Enter で ひとやすみ・もどる）
function lockEsc(on) {
  const kb = navigator.keyboard; if (!kb || !kb.lock) return;
  try { if (on) kb.lock(['Escape']).then(() => { zb.escLocked = true; }).catch(() => { zb.escLocked = false; }); else { kb.unlock(); zb.escLocked = false; } } catch (e) { }
}
document.addEventListener('fullscreenchange', () => { const on = !!document.fullscreenElement; lockEsc(on); if (G) G.FullChanged(on); setTimeout(layout, 0); });
document.addEventListener('fullscreenerror', () => { if (G) G.FullChanged(false); });
function shot() {
  const c = document.createElement('canvas'); c.width = W * 3; c.height = H * 3;
  const x = c.getContext('2d'); x.imageSmoothingEnabled = false; x.drawImage(off, 0, 0, c.width, c.height);
  const d = new Date(), p = (n, k) => String(n).padStart(k, '0');
  const name = 'zubakan_' + d.getFullYear() + p(d.getMonth() + 1, 2) + p(d.getDate(), 2) + '_' + p(d.getHours(), 2) + p(d.getMinutes(), 2) + p(d.getSeconds(), 2) + '_' + p(d.getMilliseconds(), 3) + '.png';
  c.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    zb.lastShot = name; G.ShotTaken();
  }, 'image/png');
}

// ------------------------------------------------------------------ 音
let actx = null, node = null, spnQueue = null, analyser = null, audioReady = false;
// ためておく音の量（44.1kHz の数）。ふだんは60ミリ秒。足りなくなったら少しずつ増やし（最大0.15秒）、試合の外で10秒足りていれば戻す。
// 試合の中では戻さない（効果音は、ためておいた音のあとに鳴るので、ためておく量だけ絵より遅れて聞こえる。魔球の予兆の音・ししおどしの拍は
// 打つ手がかりなので、試合の中で遅れが1球ごとに変わらないようにする。増えるのは足りなくなって音が切れたときだけ）
const BASE = 2646, MAXT = 6615;
let sent = 0, ackC = 0, ackCtx = 0, ackT = 0, ackU = 0, target = BASE, lastLoop = 0, runSince = 0, lastLong = 0, lastGrow = 0, lastResume = 0;
const audioInfo = zb.audio = { rms: 0, maxRms: 0, pushed: 0, underruns: 0, stallUnder: 0, target: () => target, rate: 0, kind: '', suspends: 0, resumes: 0, grows: 0, shrinks: 0, maxTarget: BASE, boosts: 0 };
function audio(view, count) {
  const pcm = new Int16Array(count); view.copyTo(new Uint8Array(pcm.buffer));
  if (zb.measureAudio) { let sum = 0; for (let i = 0; i < count; i += 4) { const v = pcm[i]; sum += v * v; } audioInfo.rms = Math.sqrt(sum / Math.max(1, count / 4)) / 32768; if (audioInfo.rms > audioInfo.maxRms) audioInfo.maxRms = audioInfo.rms; }
  audioInfo.pushed += count; sent += count;
  if (node) node.port.postMessage({ pcm }, [pcm.buffer]); else if (spnQueue) spnQueue.push(pcm);
}
zb.measureAudio = true;
// 音の出口（worklet）からの知らせ: c＝使った数、u＝足りなくなった回、t＝知らせを出したときの音の時計（AudioContext の currentTime）
function onAck(c, u, t) {
  const now = performance.now(); ackC = c; ackCtx = t; ackT = now;
  if (u > ackU) {
    // 足りなくなった: 見えていて回っている間なら、ためておく量を少し増やす。隠れて止まった間と、長くかかったフレーム
    // （試合に入るときの球場の下ごしらえなど。そのときは曲も止めている）・音を続けたすぐあとは数えない（増やしても防げないので）
    if (!document.hidden && state === 'run' && now - lastLoop < 100 && now - runSince > 1000 && now - lastLong > 500 && now - lastResume > 500) {
      audioInfo.underruns += u - ackU; if (target < MAXT) { target = Math.min(MAXT, target + 441); audioInfo.grows++; } if (target > audioInfo.maxTarget) audioInfo.maxTarget = target; lastGrow = now;
    }
    else audioInfo.stallUnder += u - ackU;
    ackU = u;
  }
}
// 1回に作る音は、進めるフレームの分（1フレーム735）＋441（10ミリ秒）まで（ためておいた音が目標の半分より少ないときは＋1323＝30ミリ秒まで）。
// 足りない分は何回かに分けて作る（遅い端末で、長くかかったフレームの次に音をまとめて作ってまた長くかかる、のくり返しを防ぐ）。
// 鳴らした数は、知らせを出したときの音の時計からの進みで見積もる（知らせがメインのスレッドに着くのが遅れても、残りを多く見積もらない）
function audioNeed(steps) {
  if (!audioReady || !actx || actx.state !== 'running') return 0;     // 止まっている間は作らない（たまるだけなので）
  // 確かめ用: zb.audioEst = 'arrival' で前の見積もり（知らせがメインのスレッドに着いた時刻から）、zb.audioBoost = false で＋1323 なし（前と比べる）
  const played = ackC + (zb.audioEst === 'arrival' ? Math.max(0, performance.now() - ackT) * RATE / 1000 : Math.max(0, actx.currentTime - ackCtx) * RATE);
  const buffered = sent - Math.min(sent, played);
  const need = Math.ceil(target - buffered);
  if (need <= 0) return 0;
  const low = zb.audioBoost !== false && buffered < target / 2; if (low) audioInfo.boosts++;
  return Math.min(need, zb.audioCap === false ? 8192 : 735 * Math.max(1, steps) + (low ? 1323 : 441), 8192);
}
// 音は利用者の操作の中でしか始められない（iPhone の Safari はタッチを離したとき）。「タップして はじめる」の中で作る
function startAudio() {
  const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
  try { actx = new AC({ sampleRate: RATE, latencyHint: 'interactive' }); } catch (e) { try { actx = new AC(); } catch (e2) { return; } }
  actx.resume().catch(() => {});
  // iPhone で無音のバッファを1つ鳴らすと、古い Safari でも音の出口が開く
  try { const b = actx.createBuffer(1, 1, actx.sampleRate), s = actx.createBufferSource(); s.buffer = b; s.connect(actx.destination); s.start(0); } catch (e) { }
  actx.onstatechange = () => { if (actx.state === 'running') { ackT = performance.now(); lastResume = ackT; } };
  const step = RATE / actx.sampleRate; audioInfo.rate = actx.sampleRate;
  analyser = actx.createAnalyser(); analyser.fftSize = 2048;
  const useSpn = () => {
    spnQueue = new PcmQueue(step); const spn = actx.createScriptProcessor(2048, 0, 1);
    spn.onaudioprocess = (e) => { spnQueue.fill(e.outputBuffer.getChannelData(0)); onAck(spnQueue.consumed, spnQueue.under, actx.currentTime); };
    spn.connect(actx.destination); spn.connect(analyser); audioInfo.kind = 'ScriptProcessor'; ackT = performance.now(); ackCtx = actx.currentTime; audioReady = true;
  };
  if (actx.audioWorklet && window.isSecureContext) {
    actx.audioWorklet.addModule('audio.js' + V).then(() => {
      node = new AudioWorkletNode(actx, 'zb-out', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1], processorOptions: { step } });
      node.port.onmessage = (e) => onAck(e.data.c, e.data.u, e.data.t);
      node.connect(actx.destination); node.connect(analyser); audioInfo.kind = 'AudioWorklet'; ackT = performance.now(); ackCtx = actx.currentTime; audioReady = true;
    }).catch(useSpn);
  } else useSpn();
}
// 戻ったとき・さわったとき: 止まった（iPhone の 'interrupted' も）音を続ける。さわった操作の中で呼ぶと、iPhone でも続けられる
function resumeAudio() {
  if (actx && actx.state !== 'running' && actx.state !== 'closed' && !document.hidden) { audioInfo.resumes++; actx.resume().then(() => { ackT = performance.now(); lastResume = ackT; }).catch(() => {}); }
}
function suspendAudio() { if (actx && actx.state === 'running') { audioInfo.suspends++; actx.suspend().catch(() => {}); } }
// 指・クリックを離したとき（利用者の操作に数えられる）: 止まった音を続け、待たせていた全画面を頼む
function gesture() { resumeAudio(); flushFull(); }
window.addEventListener('touchend', gesture, { passive: true });
window.addEventListener('pointerup', gesture);
// 検証用: 実際に出ている音の大きさ（AnalyserNode）
zb.setTarget = (v) => { target = v; };   // 検証用: ためておく量を決めた値に（速さの比べを同じ条件で始める）
zb.outRms = () => { if (!analyser) return -1; const a = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(a); let s = 0; for (const v of a) s += v * v; return Math.sqrt(s / a.length); };
zb.audioState = () => (actx ? actx.state : 'none');

// ------------------------------------------------------------------ 1/60秒の積み立て（clock.js。Windows の GameWindow.Run と同じ考え）
// 90/120Hz の画面では呼ばれる回数のうち一部だけ進む。遅れたら1回に5フレームまで追いつく。隠れたタブでは呼ばれない（止まる）
let last = 0, clock = makeClock(), resync = false;
function loop(now) {
  if (state !== 'run') return;
  requestAnimationFrame(loop);
  if (document.hidden) { resync = true; return; }              // 隠れている間は進めない（呼ばれないブラウザが多いが、呼ぶ所でも同じにする）
  if (resync) { resync = false; last = now; }                 // 隠れていたタブが戻った: 戻った所から数える
  const n = clock(now - last); last = now;
  lastLoop = now;
  if ((window.devicePixelRatio || 1) !== lastDpr) layout();   // 拡大率の違う画面へ窓を移した（resize が来ないことがある）
  if (++insetCheck >= 30) { insetCheck = 0; checkInsets(); }
  let r = 0;
  const need = audioNeed(n), t0 = performance.now();
  try { r = G.Frame(n, need); } catch (e) { fail(e); return; }
  const took = performance.now() - t0;
  if (n > 0) { const i = zb.nFrames & 0x7FFF; zb.frames[i] = took; zb.fNeed[i] = need; zb.fN[i] = n; zb.nFrames++; zb.steps = (zb.steps || 0) + n; if (zb.trackInput) zb.gameSeen.add(G.HeldNow()); }
  if (took > 30) { lastLong = performance.now(); if (zb.long.length < 200) zb.long.push([Math.round(t0), Math.round(took), JSON.parse(G.Stats()).scene]); }   // 検証用: 長くかかったフレーム（場面が替わるときなど）
  if (target > BASE && now - lastGrow > 10000 && !G.InMatch()) { target = Math.max(BASE, target - 441); lastGrow = now; audioInfo.shrinks++; }   // 戻すのは試合の外だけ
  if (r === 1) { state = 'quit'; pendingFull = false; deactivate(); }
}

// ------------------------------------------------------------------ はじめる
function start() {
  if (state !== 'ready' || !lockHeld) return;
  state = 'run'; startAudio(); pushGuard();
  if (G.WantsFull()) setFull(true);
  runSince = last = performance.now(); clock = makeClock();
  requestAnimationFrame(loop);
}
// 「タップして はじめる」と「はじめから」は、指・クリックを離したとき（iPhone はこのときでないと音を出せない）
function onTapEnd(e) {
  if (state === 'ready') { e.preventDefault(); start(); }
  else if (state === 'quit') { e.preventDefault(); location.reload(); }
}
window.addEventListener('pointerup', onTapEnd);
window.addEventListener('touchend', (e) => { if (state === 'ready' || state === 'quit') onTapEnd(e); }, { passive: false });

function showCover(text) { coverMsg.textContent = text; cover.hidden = false; }
function fail(e) {
  state = 'error'; console.error(e); deactivate();
  showCover('エラーが発生しました。ページを読み込み直してください。\n\n' + (e && e.message ? e.message : String(e)));
}
zb.stats = () => (G ? JSON.parse(G.Stats()) : null);
zb.frameDataUrl = () => off.toDataURL('image/png');   // 検証用: 256x240 の画面そのもの
zb.resetStats = () => { if (G) G.StatsReset(); zb.nFrames = 0; zb.steps = 0; };
// 検証用: 置き場所（ゲームの画面・操作盤のボタン）と、操作盤の出し入れ・安全な領域の上書き
zb.layout = () => ({ plan, padOn, pad: padOn ? pad.rects() : null, canvas: { w: canvas.width, h: canvas.height } });
zb.setPad = (on) => setPad(!!on);
zb.setInsets = (o) => { insetOverride = o; layout(); };
zb.padMask = () => padMask;
zb.match = () => (G ? JSON.parse(G.MatchInfo()) : null);   // 検証用: 試合の回・表裏・あなたの側・アウト・走者
zb.perfDemo = (seed, you, cpu) => G.PerfDemo(seed, you, cpu);   // 検証用: 決まった種のデモ試合（速さの比べ）
zb.sentMask = () => sentMask;

// ほかのタブ・ホーム画面のアプリで動いていれば始めない（Windows の二重起動の確かめと同じ。記録を上書きし合わないように。Web Locks の 'zubakan-run'）。
// 「ほかの タブで うごいています」のタブは、鍵が空くのを待ち（並んで待つ）、空いたら「タップして はじめる」になる（読み直さなくてよい。
// ホーム画面のアプリは読み直す所がない）。「タップして はじめる」のまま隠れたタブは鍵を放し（記録を書かないので放してよい）、見えたらまた取る
// （Android で「ホーム画面に追加」すると、もとのタブが隠れたまま残る）。遊んでいる（run）タブは鍵を持ったまま
const LOCK = 'zubakan-run', hasLocks = !!(navigator.locks && navigator.locks.request);
let lockHeld = !hasLocks, lockRelease = null, lockWaiting = false;
function requestLock(wait) {
  if (!hasLocks) return Promise.resolve(true);
  return new Promise((res) => {
    navigator.locks.request(LOCK, wait ? {} : { ifAvailable: true }, (lock) => {
      if (!lock) { res(false); return undefined; }
      lockHeld = true; res(true);
      return new Promise((r) => { lockRelease = () => { lockHeld = false; lockRelease = null; r(); }; });
    }).catch(() => { lockHeld = true; res(true); });
  });
}
function becomeReady() { G.DrawScreen(0); cover.hidden = true; state = 'ready'; if (document.hidden) readyHidden(); }
function becomeBusy() {
  state = 'busy'; cover.hidden = true; G.DrawScreen(1);
  if (lockWaiting) return;
  lockWaiting = true; zb.lockWaits = (zb.lockWaits || 0) + 1;
  requestLock(true).then(() => { lockWaiting = false; if (state === 'busy') becomeReady(); else if (state !== 'run' && lockRelease) lockRelease(); });
}
function readyHidden() { if (state === 'ready' && lockRelease) { lockRelease(); zb.lockGiven = (zb.lockGiven || 0) + 1; } }
function readyShown() {
  if (state !== 'ready' || lockHeld || lockWaiting) return;
  requestLock(false).then((ok) => { if (!ok && state === 'ready') becomeBusy(); });
}
zb.lock = () => ({ held: lockHeld, waiting: lockWaiting });

async function boot() {
  try {
    layout();
    const { dotnet } = await import('./_framework/dotnet.js' + V);
    const runtime = await dotnet
      .withModuleConfig({ onDownloadResourceProgress: (loaded, total) => { if (total > 0) coverMsg.textContent = 'よみこみちゅう… ' + Math.floor(loaded * 100 / total) + '%'; } })
      .create();
    runtime.setModuleImports('main.js', {
      present, audio,
      setFull: (on) => setFull(on),
      saveRead: () => { try { return localStorage.getItem(SAVE_KEY); } catch (e) { return null; } },
      saveWrite: (t) => { try { localStorage.setItem(SAVE_KEY, t); return true; } catch (e) { return false; } },
    });
    exports = await runtime.getAssemblyExports(runtime.getConfig().mainAssemblyName);
    G = exports.Zubakan.WebMain;
    await runtime.runMain();                     // WebMain.Main: 記録 → 素材 → 音 → タイトル（まだ進めない）
    if (!(await requestLock(false))) { becomeBusy(); return; }
    becomeReady();
  } catch (e) { fail(e); }
}
boot();
