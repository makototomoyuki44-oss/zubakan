// 必殺野球 ズバカン！ ブラウザ版の時計（docs/ブラウザ版設計.md）。Windows の GameWindow.Run と同じ考えで、
// 画面の速さ（60/90/120/144Hz など）にかかわらずゲームを1秒60フレームで進める。
//  ・前の呼び出しからの時間 dt を積み立て、1/60秒たまるごとに1フレーム進める（1回に5フレームまで。dt は0.1秒まで）
//  ・60Hz の画面では、平均がほぼ1/60秒なら dt をちょうど1/60秒とみなす（呼ばれるたびに必ず1フレーム。ゆれで0や2にしない）
export const STEP = 1000 / 60;
export function makeClock() {
  let acc = 0, avg = STEP;
  return function steps(dt) {
    if (dt > 100) dt = 100; if (dt < 0) dt = 0;
    avg += (dt - avg) * 0.04;
    if (Math.abs(avg - STEP) < 0.6 && Math.abs(dt - STEP) < 4) dt = STEP;
    acc += dt;
    let n = 0; while (acc >= STEP - 0.6 && n < 5) { acc -= STEP; n++; }
    if (acc < 0) acc = 0;
    return n;
  };
}
