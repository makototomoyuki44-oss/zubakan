// 必殺野球 ズバカン！ ブラウザ版のタッチの操作盤（docs/ブラウザ版設計.md 6章）。
// 十字キー（8方向。指を離さずに向きを変えられる）と Z・X・C・A・Esc・Enter のボタン。名前はゲームの文（「Z で 打つ」「Enter P」「X・Esc」など）と同じ。
// 押したボタンは、キーと同じく main.js が G.KeyDown/KeyUp でゲームへ渡す（ゲームから見るとキーと区別がない）。
// 場所と大きさは planLayout が決める（縦: ゲームの画面が上・操作盤が下、横: 画面が真ん中・十字キーが左・ボタンが右）。
// 操作盤はゲームの画面に重ならない。指の判定は座標で行う（見た目の要素は pointer-events: none）。

export const GW = 256, GH = 240;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// 縦横・大きさ・安全な領域（切り欠き）から、ゲームの画面と操作盤の場所を決める。単位は CSS の画素。
// ゲームの画面は Windows と同じく端末の画素で数えた整数倍（最近傍）。ただし操作盤を出しているとき、端末の画素が CSS の画素の2倍以上の
// 細かい画面で、整数倍が2倍以上なのに入る大きさの85%に届かないとき（例: iPhone SE の縦 375x667 は2倍で幅の68%）は、入るだけの大きさにする
// （最近傍なのでぼやけない。画素の幅が2と3の端末の画素で少し不ぞろいになるが、細かい画面では見分けにくい）。2倍に届かない大きさでは
// 整数倍でない拡大にしない（1と2の端末の画素の不ぞろいは目立つ）。padOn が偽なら操作盤なしで窓いっぱい。
// 縦の置き場所と横の置き場所の両方を作り、ゲームの画面が大きい方（同じなら十字キーが大きい方、それも同じなら窓の向きに合う方）を使う
// （正方形に近い窓・分割画面の上半分のような低い窓では、縦の置き場所の方がゲームの画面が大きくなることがある）
export const EDGE_P = 28;           // 縦: 十字キー（の箱）と Z の外の端を、左右の安全な端から離す幅（Android の端から引く「戻る」の所に親指を置かないため）
export function planLayout(vw, vh, dpr, ins, padOn) {
  const ax = ins.l, ay = ins.t, aw = Math.max(1, vw - ins.l - ins.r), ah = Math.max(1, vh - ins.t - ins.b);
  const scaleOf = (w, h) => {
    const f = Math.min(w * dpr / GW, h * dpr / GH);
    const s = Math.max(1, Math.floor(f + 1e-6));
    return { f, s };
  };
  const fit = (w, h) => {
    const { f, s } = scaleOf(w, h);
    return padOn && dpr >= 2 && s >= 2 && s < f * 0.85 ? Math.floor(f * GW) / GW : s;
  };
  const snap = (v) => Math.round(v * dpr) / dpr;
  const game = (s, x, y) => { const wd = Math.round(GW * s), hd = Math.round(GH * s); return { s, wd, hd, x: snap(x), y: snap(y), w: wd / dpr, h: hd / dpr }; };
  const size = (s) => ({ w: Math.round(GW * s) / dpr, h: Math.round(GH * s) / dpr });
  const view = { vw, vh, dpr, ins: { t: ins.t, r: ins.r, b: ins.b, l: ins.l } };
  if (!padOn) {
    const s = fit(aw, ah), { w, h } = size(s);
    return { mode: 'none', view, game: game(s, ax + (aw - w) / 2, ay + (ah - h) / 2) };
  }
  const portrait = () => {
    // ---- 縦: 画面を上に、その下を操作盤に。上の段に Esc・Enter、その下に十字キー（左）と Z・X・C・A（右）
    const minCtl = clamp(ah * 0.36, 210, 320);
    const s = fit(aw, ah - minCtl), { w } = size(s);
    const g = game(s, ax + (aw - w) / 2, ay);
    const top = g.y + g.h, bottom = ay + ah, ch = bottom - top;
    const ph = clamp(ch * 0.085, 34, 40), pw = Math.round(ph * 2.3), gap = clamp(ch * 0.03, 8, 16);
    const pillY = top + gap + ph / 2, cx = ax + aw / 2;
    const mainTop = top + gap * 2 + ph, mainH = bottom - gap - mainTop;
    // 十字キー（箱の幅 2R）とひし形（C の左の端から Z の右の端まで 1.98R）を、左右に EDGE_P、間に8px あけて並べられる大きさまで
    const R = clamp(Math.min(aw * 0.22, mainH * 0.42, (aw - EDGE_P * 2 - 8) / 3.98), 44, 100);
    const k = R;
    const cy = mainTop + mainH * 0.56;                // 親指が届きやすいよう、まん中より少し下
    return {
      mode: 'portrait', view, game: g,
      dpad: { cx: ax + Math.max(R + EDGE_P, aw * 0.25), cy, r: R },
      cluster: cluster(ax + aw - Math.max(1.04 * k + EDGE_P, aw * 0.25), cy, k),
      pills: { esc: { cx: cx - pw * 0.62, cy: pillY, w: pw, h: ph }, enter: { cx: cx + pw * 0.62, cy: pillY, w: pw, h: ph } },
    };
  };
  const landscape = () => {
    // ---- 横: 画面を真ん中に、左に十字キーと Esc、右に Z・X・C・A と Enter
    // 左右に残す幅はふつう幅の19%（150〜220px）。それでゲームの画面が2倍（端末の画素）に届かないときだけ、届くところまで（120px まで）せまくする
    let minSide = clamp(aw * 0.19, 150, 220);
    if (scaleOf(aw - minSide * 2, ah).s < 2) {
      const need = Math.ceil(2 * GW / dpr * 1000) / 1000, side = (aw - need) / 2;
      if (side >= 120 && side < minSide && scaleOf(aw - side * 2, ah).s >= 2) minSide = side;
    }
    const s = fit(aw - minSide * 2, ah), { w, h } = size(s);
    const g = game(s, ax + (aw - w) / 2, ay + (ah - h) / 2);
    const leftW = g.x - ax, rightX = g.x + g.w, rightW = ax + aw - rightX;
    const pw0 = Math.min(leftW, rightW);
    // 外の安全な端から離す幅（ふつう24px。左右がせまいときは8px まで）。ゲームの画面との間は8px
    const edge = clamp(pw0 - 112, 8, 24);
    const ph = clamp(ah * 0.095, 34, 40), pw = Math.min(Math.round(ph * 2.3), pw0 - 16), gap = clamp(ah * 0.03, 8, 14);
    const pillY = ay + gap + ph / 2;
    const mainTop = ay + gap * 2 + ph, mainH = ay + ah - gap - mainTop;
    const R = clamp(Math.min(pw0 * 0.40, mainH * 0.40, (leftW - edge - 8) / 2), 40, 100);
    const k = Math.min(R, (rightW - edge - 8) / 1.98);
    const cy = mainTop + mainH * 0.55;
    const dcx = Math.max(ax + leftW / 2, ax + edge + R);
    const ccx = Math.min(rightX + rightW / 2, ax + aw - edge - 1.04 * k);
    return {
      mode: 'landscape', view, game: g,
      dpad: { cx: dcx, cy, r: R },
      cluster: cluster(ccx, cy, k),
      pills: { esc: { cx: ax + leftW / 2, cy: pillY, w: pw, h: ph }, enter: { cx: rightX + rightW / 2, cy: pillY, w: pw, h: ph } },
    };
  };
  const tall = ah >= aw, a = tall ? portrait() : landscape(), b = tall ? landscape() : portrait();
  const better = b.game.s > a.game.s + 1e-9 || (Math.abs(b.game.s - a.game.s) <= 1e-9 && b.dpad.r > a.dpad.r + 0.5);
  return better ? b : a;
}
// Z・X・C・A をひし形に（Z が右で大きい・X が下・C が左・A が上。親指は Z と X の間に置く）
function cluster(cx, cy, k) {
  const d = 0.62 * k;
  return { cx, cy, k, z: { cx: cx + d, cy, r: 0.42 * k }, x: { cx, cy: cy + d, r: 0.34 * k }, c: { cx: cx - d, cy, r: 0.32 * k }, a: { cx, cy: cy - d, r: 0.32 * k } };
}

// 十字キーの向き（画面の座標。下が +y）。真ん中の小さな円（半径の18%）は向きなし。
// 描いた十字の腕（幅は半径の54%＝中心線から27%）の上は、その腕の向きだけ（斜めにしない。腕の中心線から少しずれても上は上）。
// 腕と腕の間（十字の外）は角度で決め、斜めは約37度、上下左右は約53度ずつ（メニュー・守備の8方向）
export const ARM = 0.27;
export function dirOf(dx, dy, r, BTN) {
  const ax = Math.abs(dx), ay = Math.abs(dy);
  if (ax * ax + ay * ay < (r * 0.18) * (r * 0.18)) return 0;
  const inV = ax <= r * ARM, inH = ay <= r * ARM;   // 縦の腕・横の腕（両方＝真ん中の四角では大きい方）
  if (inV && (!inH || ay > ax)) return dy > 0 ? BTN.Down : BTN.Up;
  if (inH) return dx > 0 ? BTN.Right : BTN.Left;
  let m = 0;
  if (ax > ay * 0.5) m |= dx > 0 ? BTN.Right : BTN.Left;
  if (ay > ax * 0.5) m |= dy > 0 ? BTN.Down : BTN.Up;
  return m;
}

const SVG = '<svg viewBox="-100 -100 200 200" xmlns="http://www.w3.org/2000/svg">'
  + '<circle class="base" cx="0" cy="0" r="97"/>'
  + '<rect class="hub" x="-27" y="-27" width="54" height="54"/>'
  + '<path class="arm" data-d="1" d="M-27,-26 V-80 Q-27,-88 -19,-88 H19 Q27,-88 27,-80 V-26 Z"/><path class="tri" d="M0,-74 L-14,-50 H14 Z"/>'
  + '<path class="arm" data-d="2" d="M-27,26 V80 Q-27,88 -19,88 H19 Q27,88 27,80 V26 Z"/><path class="tri" d="M0,74 L-14,50 H14 Z"/>'
  + '<path class="arm" data-d="4" d="M-26,-27 H-80 Q-88,-27 -88,-19 V19 Q-88,27 -80,27 H-26 Z"/><path class="tri" d="M-74,0 L-50,-14 V14 Z"/>'
  + '<path class="arm" data-d="8" d="M26,-27 H80 Q88,-27 88,-19 V19 Q88,27 80,27 H26 Z"/><path class="tri" d="M74,0 L50,-14 V14 Z"/>'
  + '</svg>';

export function createPad(root, BTN) {
  const KEYS = [
    { id: 'z', b: BTN.Z, label: 'Z', cls: 'b-z' }, { id: 'x', b: BTN.X, label: 'X', cls: 'b-x' },
    { id: 'c', b: BTN.C, label: 'C', cls: 'b-c' }, { id: 'a', b: BTN.A, label: 'A', cls: 'b-a' },
    { id: 'esc', b: BTN.Esc, label: 'Esc', pill: true }, { id: 'enter', b: BTN.Start, label: 'Enter', pill: true },
  ];
  root.textContent = '';
  const dpadEl = document.createElement('div'); dpadEl.className = 'dpad'; dpadEl.innerHTML = SVG; root.appendChild(dpadEl);
  const arms = Array.from(dpadEl.querySelectorAll('.arm'));
  for (const k of KEYS) {
    const el = document.createElement('div'); el.className = 'btn ' + (k.pill ? 'pill' : k.cls); el.textContent = k.label; el.dataset.key = k.id;
    root.appendChild(el); k.el = el;
  }
  let plan = null, shown = 0;
  const ptrs = new Map();                 // 指（pointerId）→ { kind: 'dpad' | 'btn', m: ボタン }
  const geo = {};                         // ボタンの判定（CSS の画素）: id → { cx, cy, r } または { cx, cy, w, h }

  function apply(p) {
    plan = p;
    if (!p.dpad) return;
    const d = p.dpad;
    Object.assign(dpadEl.style, { left: (d.cx - d.r) + 'px', top: (d.cy - d.r) + 'px', width: (d.r * 2) + 'px', height: (d.r * 2) + 'px' });
    for (const k of KEYS) {
      const g = k.pill ? p.pills[k.id] : p.cluster[k.id];
      geo[k.id] = g;
      const w = k.pill ? g.w : g.r * 2, h = k.pill ? g.h : g.r * 2;
      Object.assign(k.el.style, { left: (g.cx - w / 2) + 'px', top: (g.cy - h / 2) + 'px', width: w + 'px', height: h + 'px',
        fontSize: Math.round(k.pill ? g.h * 0.46 : g.r * (k.id === 'z' ? 0.95 : 0.9)) + 'px' });
    }
  }
  const inGame = (x, y) => plan && x >= plan.game.x && x < plan.game.x + plan.game.w && y >= plan.game.y && y < plan.game.y + plan.game.h;
  // ボタンの判定は見た目より少し広く。いちばん近いボタン（重なれば中心に近い方）
  function btnAt(x, y) {
    let best = null, bd = Infinity;
    for (const k of KEYS) {
      const g = geo[k.id]; if (!g) continue;
      let d;
      if (k.pill) { const dx = Math.max(0, Math.abs(x - g.cx) - g.w / 2), dy = Math.max(0, Math.abs(y - g.cy) - g.h / 2); d = Math.hypot(dx, dy); if (d > 8) continue; d -= 1000; }
      else { d = Math.hypot(x - g.cx, y - g.cy); if (d > g.r * 1.3) continue; d /= g.r; }
      if (d < bd) { bd = d; best = k; }
    }
    return best;
  }
  function down(id, x, y) {
    if (!plan || !plan.dpad || inGame(x, y)) return false;
    const d = plan.dpad;
    if (Math.hypot(x - d.cx, y - d.cy) <= d.r * 1.25) { ptrs.set(id, { kind: 'dpad', m: dirOf(x - d.cx, y - d.cy, d.r, BTN) }); return true; }
    const k = btnAt(x, y); if (!k) return false;
    ptrs.set(id, { kind: 'btn', m: k.b }); return true;
  }
  // 指を動かした: 十字キーは中心からの向き（外へ出ても離すまで十字キー）、ボタンは指の下のボタン（となりへ滑らせてもよい。外れたら放す）
  function move(id, x, y) {
    const p = ptrs.get(id); if (!p) return false;
    let m;
    if (p.kind === 'dpad') m = dirOf(x - plan.dpad.cx, y - plan.dpad.cy, plan.dpad.r, BTN);
    else { const k = inGame(x, y) ? null : btnAt(x, y); m = k ? k.b : 0; }
    if (m === p.m) return false;
    p.m = m; return true;
  }
  function up(id) { return ptrs.delete(id); }
  function clear() { ptrs.clear(); render(0); }
  function mask() { let m = 0; for (const p of ptrs.values()) m |= p.m; return m; }
  function render(m) {
    if (m === shown) return; shown = m;
    for (const a of arms) a.classList.toggle('on', (m & Number(a.dataset.d)) !== 0);
    for (const k of KEYS) k.el.classList.toggle('on', (m & k.b) !== 0);
  }
  // 確かめ用: ボタンの場所（CSS の画素）
  function rects() {
    const out = {};
    if (plan && plan.dpad) out.dpad = { cx: plan.dpad.cx, cy: plan.dpad.cy, r: plan.dpad.r };
    for (const k of KEYS) { const g = geo[k.id]; if (g) out[k.id] = k.pill ? { cx: g.cx, cy: g.cy, w: g.w, h: g.h, label: k.el.textContent } : { cx: g.cx, cy: g.cy, r: g.r, label: k.el.textContent }; }
    return out;
  }
  return { apply, down, move, up, clear, mask, render, rects, count: () => ptrs.size };
}
