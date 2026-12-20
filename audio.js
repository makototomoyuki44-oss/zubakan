// 必殺野球 ズバカン！ ブラウザ版の音の出口（docs/ブラウザ版設計.md）。
// ゲームの合成器（Sound.Render、44.1kHz・16bit・モノラル）が作った音を受け取って順に鳴らす。
// AudioWorklet（別スレッド）でも、使えないときの ScriptProcessor（main.js）でも、同じ PcmQueue を使う。
// 出力の周波数が 44.1kHz でないとき（iPhone の 48kHz など）は、となり合う2つの音の間を直線で補う。

export class PcmQueue {
  constructor(step) {
    this.q = []; this.cur = null; this.pos = 0;
    this.step = step;            // 出力1つぶんに進む入力の数（44100 / 出力の周波数）
    this.t = 0; this.a = 0; this.b = 0;
    this.consumed = 0;           // 使った入力の数（main.js が残りを見積もる）
    this.under = 0;              // 足りなくなった回数（受け取り始めてから）
    this.started = false;
  }
  push(pcm) { this.q.push(pcm); this.started = true; }
  pull() {
    while (this.cur === null || this.pos >= this.cur.length) {
      if (this.q.length === 0) { this.cur = null; return null; }
      this.cur = this.q.shift(); this.pos = 0;
    }
    this.consumed++;
    return this.cur[this.pos++] / 32768;
  }
  fill(out) {
    let under = false; const st = this.step;
    for (let i = 0; i < out.length; i++) {
      out[i] = this.a + (this.b - this.a) * this.t;
      this.t += st;
      while (this.t >= 1) {
        this.t -= 1; this.a = this.b;
        const s = this.pull();
        if (s === null) { under = true; this.b *= 0.99; } else this.b = s;   // 足りないときは音を急に切らずに小さくする
      }
    }
    if (under && this.started) this.under++;
  }
}

if (typeof AudioWorkletProcessor !== 'undefined') {
  class ZbOut extends AudioWorkletProcessor {
    constructor(options) {
      super();
      this.queue = new PcmQueue(options.processorOptions.step); this.n = 0;
      this.port.onmessage = (e) => { if (e.data && e.data.pcm) this.queue.push(e.data.pcm); };
    }
    process(inputs, outputs) {
      const out = outputs[0];
      this.queue.fill(out[0]);
      for (let c = 1; c < out.length; c++) out[c].set(out[0]);
      // 512ごとに、使った数・足りなくなった回と、そのときの音の時計（currentTime。この塊を鳴らし始める時刻）を知らせる
      if (++this.n >= 4) { this.n = 0; this.port.postMessage({ c: this.queue.consumed, u: this.queue.under, t: currentTime + out[0].length / sampleRate }); }
      return true;
    }
  }
  registerProcessor('zb-out', ZbOut);
}
